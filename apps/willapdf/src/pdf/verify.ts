/** Checks the digital signatures in a file. */
import {
  PDFArray,
  PDFDict,
  type PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFSignature,
  PDFString,
} from "@cantoo/pdf-lib";
import forge from "node-forge";
import { fromBinary, toBinary } from "./digitalId";
import { nameOf } from "./fonts";
import { hasForm } from "./forms";
import { digest, OID } from "./sign";

const { asn1 } = forge;
type Node = forge.asn1.Asn1;
const N = PDFName.of;

export type Verdict =
  /** The signed part is as it was. */
  | "intact"
  /** The signed part is as it was, and something was added to the file afterwards. */
  | "added"
  | "changed"
  /** A kind of signature that is not understood here. */
  | "unknown";
export interface SignatureReport {
  name: string;
  /** Who says that the name is right. The same as the name when nobody else does. */
  issuer: string;
  selfMade: boolean;
  time: number | null;
  reason: string;
  location: string;
  verdict: Verdict;
  detail: string;
}

const HASHES: Record<string, string> = {
  "2.16.840.1.101.3.4.2.1": "SHA-256",
  "2.16.840.1.101.3.4.2.2": "SHA-384",
  "2.16.840.1.101.3.4.2.3": "SHA-512",
  "1.3.14.3.2.26": "SHA-1",
};
const CURVES: Record<string, { name: string; bytes: number }> = {
  "1.2.840.10045.3.1.7": { name: "P-256", bytes: 32 },
  "1.3.132.0.34": { name: "P-384", bytes: 48 },
  "1.3.132.0.35": { name: "P-521", bytes: 66 },
};
const kids = (n: Node | undefined) => (Array.isArray(n?.value) ? (n.value as Node[]) : []);
const oidOf = (n: Node | undefined) =>
  n && typeof n.value === "string" ? asn1.derToOid(forge.util.createBuffer(n.value)) : "";
const isContext = (n: Node, tag: number) =>
  n.tagClass === asn1.Class.CONTEXT_SPECIFIC && Number(n.type) === tag;
const der = (n: Node) => fromBinary(asn1.toDer(n).getBytes());
const same = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

const parseTime = (s: string | undefined): number | null => {
  const m = /^(?:D:)?(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?(?:([+-Z])(\d\d)?'?(\d\d)?)?/.exec(
    s ?? "",
  );
  if (!m) return null;
  const shift = (Number(m[8] ?? 0) * 60 + Number(m[9] ?? 0)) * (m[7] === "-" ? -1 : 1);
  return (
    Date.UTC(+m[1], +(m[2] ?? 1) - 1, +(m[3] ?? 1), +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) -
    shift * 60_000
  );
};

/** Certificate fields that every kind of key has. The full reader of node-forge knows RSA only. */
const readCertificate = (n: Node) => {
  const body = kids(n)[0];
  const parts = kids(body).filter((x) => !isContext(x, 0));
  const [serial, , issuer, , subject, key] = parts;
  const name = (x: Node) => {
    const found = new Map<string, string>();
    for (const group of kids(x))
      for (const pair of kids(group)) {
        const [type, value] = kids(pair);
        let text = String(value?.value ?? "");
        if (Number(value?.type) === 30)
          text = text.replace(/[\s\S]{2}/g, (c) =>
            String.fromCharCode(c.charCodeAt(0) * 256 + c.charCodeAt(1)),
          );
        else
          try {
            text = forge.util.decodeUtf8(text);
          } catch {
            // Older certificates use one byte per letter, which is what the text already is.
          }
        found.set(oidOf(type), text);
      }
    return found.get("2.5.4.3") ?? found.get("2.5.4.10") ?? "Unknown";
  };
  return {
    serial: String(serial?.value),
    issuerDer: toBinary(der(issuer)),
    name: name(subject),
    issuer: name(issuer),
    selfMade: same(der(issuer), der(subject)),
    key,
  };
};

const checkKey = async (
  key: Node,
  hash: string,
  signerAlgorithm: Node,
  signature: string,
  data: Uint8Array<ArrayBuffer>,
) => {
  const [algorithm] = kids(key),
    type = oidOf(kids(algorithm)[0]);
  const spki = der(key);
  if (type === OID.rsa || type === "1.2.840.113549.1.1.10") {
    const pss = oidOf(kids(signerAlgorithm)[0]) === "1.2.840.113549.1.1.10";
    const name = pss ? "RSA-PSS" : "RSASSA-PKCS1-v1_5";
    let salt = Number.parseInt(hash.slice(4), 10) / 8 || 20;
    for (const p of kids(kids(signerAlgorithm)[1]))
      if (isContext(p, 2)) salt = String(kids(p)[0]?.value ?? "").charCodeAt(0) || salt;
    const k = await crypto.subtle.importKey("spki", spki, { name, hash }, false, ["verify"]);
    return crypto.subtle.verify({ name, saltLength: salt }, k, fromBinary(signature), data);
  }
  const curve = CURVES[oidOf(kids(algorithm)[1])];
  if (!curve) return null;
  const [r, s] = kids(asn1.fromDer(signature)).map((x) => fromBinary(String(x.value)));
  const raw = new Uint8Array(curve.bytes * 2);
  const put = (v: Uint8Array, end: number) => {
    const t = v.subarray(Math.max(0, v.length - curve.bytes));
    raw.set(t, end - t.length);
  };
  put(r, curve.bytes);
  put(s, curve.bytes * 2);
  const k = await crypto.subtle.importKey(
    "spki",
    spki,
    { name: "ECDSA", namedCurve: curve.name },
    false,
    ["verify"],
  );
  return crypto.subtle.verify({ name: "ECDSA", hash }, k, raw, data);
};

const checkCms = async (contents: Uint8Array, signed: Uint8Array<ArrayBuffer>) => {
  // The space reserved for the signature is filled up with zeros after it.
  const root = asn1.fromDer(forge.util.createBuffer(toBinary(contents)), {
    strict: false,
    parseAllBytes: false,
  } as unknown as boolean);
  if (oidOf(kids(root)[0]) !== OID.signedData) return null;
  const data = kids(kids(kids(root)[1])[0]);
  const certs = data
    .filter((n) => isContext(n, 0))
    .flatMap(kids)
    .flatMap((c) => {
      try {
        return [readCertificate(c)];
      } catch {
        return [];
      }
    });
  const [signer] = kids(data[data.length - 1]);
  const parts = kids(signer);
  const [issuer, serial] = kids(parts[1]);
  const hash = HASHES[oidOf(kids(parts[2])[0])];
  const hasAttributes = isContext(parts[3], 0);
  const cert =
    certs.find(
      (c) => c.serial === String(serial?.value) && c.issuerDer === toBinary(der(issuer)),
    ) ?? certs[0];
  if (!cert || !hash) return null;
  const algorithm = parts[hasAttributes ? 4 : 3],
    signature = String(parts[hasAttributes ? 5 : 4]?.value ?? "");
  let message = signed,
    time: number | null = null,
    digestOk = true;
  if (hasAttributes) {
    const attributes = kids(parts[3]);
    const value = (type: string) =>
      kids(kids(attributes.find((a) => oidOf(kids(a)[0]) === type))[1])[0];
    const expected = value(OID.messageDigest);
    digestOk = !!expected && same(fromBinary(String(expected.value)), await digest(hash, signed));
    const t = value(OID.signingTime);
    if (t)
      time = (
        Number(t.type) === 23
          ? asn1.utcTimeToDate(String(t.value))
          : asn1.generalizedTimeToDate(String(t.value))
      ).getTime();
    // Signed as a set, although it is stored with another tag.
    message = der(parts[3]);
    message[0] = 0x31;
  }
  const ok = await checkKey(cert.key, hash, algorithm, signature, message);
  return { cert, time, ok: ok === null ? null : ok && digestOk };
};

const textOf = (d: PDFDict, k: string) => {
  const v = d.lookup(N(k));
  return v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : "";
};

export const checkSignatures = async (
  pdf: PDFDocument,
  file: Uint8Array,
): Promise<SignatureReport[]> => {
  if (!hasForm(pdf)) return [];
  const out: SignatureReport[] = [];
  for (const f of pdf.getForm().getFields()) {
    if (!(f instanceof PDFSignature)) continue;
    const v = f.acroField.V();
    const d = pdf.context.lookup(v);
    if (!(d instanceof PDFDict)) continue;
    const report: SignatureReport = {
      name: textOf(d, "Name") || "Unknown",
      issuer: "",
      selfMade: false,
      time: parseTime(textOf(d, "M")),
      reason: textOf(d, "Reason"),
      location: textOf(d, "Location"),
      verdict: "unknown",
      detail: "WillaPDF cannot check this kind of signature.",
    };
    out.push(report);
    const range = d.lookup(N("ByteRange"));
    const n =
      range instanceof PDFArray
        ? Array.from({ length: range.size() }, (_, i) => {
            const x = range.lookup(i);
            return x instanceof PDFNumber ? x.asNumber() : -1;
          })
        : [];
    const [a, b, c, e] = n;
    const contents = d.lookup(N("Contents"));
    if (
      n.length !== 4 ||
      a !== 0 ||
      b < 0 ||
      c < b ||
      c + e > file.length ||
      !(contents instanceof PDFHexString || contents instanceof PDFString)
    ) {
      report.verdict = "changed";
      report.detail = "The signature does not say which part of the file it covers.";
      continue;
    }
    // The only part that may be left out is the signature itself.
    const gap = new TextDecoder("latin1").decode(file.subarray(b, c)).trim();
    const honest = /^<[0-9a-fA-F\s]*>$/.test(gap);
    const signed = new Uint8Array(b + e);
    signed.set(file.subarray(0, b));
    signed.set(file.subarray(c, c + e), b);
    try {
      if (!/pkcs7\.detached|CAdES\.detached/.test(nameOf(d.lookup(N("SubFilter"))) ?? "")) continue;
      const r = await checkCms(contents.asBytes(), signed);
      if (!r || r.ok === null) continue;
      report.name = r.cert.name;
      report.issuer = r.cert.issuer;
      report.selfMade = r.cert.selfMade;
      report.time = r.time ?? report.time;
      report.verdict = !r.ok || !honest ? "changed" : c + e < file.length ? "added" : "intact";
      report.detail = "";
    } catch {
      // Stays "unknown".
    }
  }
  return out;
};

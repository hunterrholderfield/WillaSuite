/** Signs a finished PDF with a digital ID. Any change afterwards can then be noticed. */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
} from "@cantoo/pdf-lib";
import forge from "node-forge";
import { boxRect } from "../model/geometry";
import type { Box } from "../model/types";
import { type DigitalId, fromBinary, toBinary } from "./digitalId";
import { ascii } from "./tokens";

const { asn1, pki } = forge;
const N = PDFName.of;
/** Room for the signature, in bytes. Certificates with a long chain need several thousand. */
const ROOM = 16384;
const MARK = 9999999999;

const seq = (...v: forge.asn1.Asn1[]) =>
  asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, v);
const set = (...v: forge.asn1.Asn1[]) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, v);
const oid = (id: string) =>
  asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(id).getBytes());
const octets = (s: string) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, s);
const integer = (n: number) =>
  asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, asn1.integerToDer(n).getBytes());
const nil = () => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.NULL, false, "");
const context = (n: number, v: forge.asn1.Asn1[]) =>
  asn1.create(asn1.Class.CONTEXT_SPECIFIC, n as unknown as forge.asn1.Type, true, v);

export const OID = {
  data: "1.2.840.113549.1.7.1",
  signedData: "1.2.840.113549.1.7.2",
  contentType: "1.2.840.113549.1.9.3",
  messageDigest: "1.2.840.113549.1.9.4",
  signingTime: "1.2.840.113549.1.9.5",
  signingCertificate2: "1.2.840.113549.1.9.16.2.47",
  sha256: "2.16.840.1.101.3.4.2.1",
  rsa: "1.2.840.113549.1.1.1",
};
export const digest = async (name: string, b: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await crypto.subtle.digest(name, b));

/** The signature itself, in the CMS format. */
export const makeCms = async (id: DigitalId, hash: Uint8Array): Promise<Uint8Array> => {
  const certs = id.certificates.map((c) => pki.certificateToAsn1(c));
  const mineDer = fromBinary(asn1.toDer(certs[0]).getBytes());
  const attribute = (type: string, value: forge.asn1.Asn1) => seq(oid(type), set(value));
  const attributes = [
    attribute(OID.contentType, oid(OID.data)),
    attribute(OID.messageDigest, octets(toBinary(hash))),
    attribute(
      OID.signingCertificate2,
      seq(seq(seq(octets(toBinary(await digest("SHA-256", mineDer)))))),
    ),
  ];
  // The standard wants the attributes of a set in the order of their bytes.
  attributes.sort((a, b) => (asn1.toDer(a).getBytes() < asn1.toDer(b).getBytes() ? -1 : 1));
  const md = forge.md.sha256.create();
  md.update(asn1.toDer(set(...attributes)).getBytes());
  const signature = id.key.sign(md);
  const sha = () => seq(oid(OID.sha256), nil());
  // Taken from the certificate as it is. Writing the name again could change how it is encoded.
  const body = (certs[0].value as forge.asn1.Asn1[])[0].value as forge.asn1.Asn1[];
  const issuer = seq(body[3], body[1]);
  const signer = seq(
    integer(1),
    issuer,
    sha(),
    context(0, attributes),
    seq(oid(OID.rsa), nil()),
    octets(signature),
  );
  const cms = seq(
    oid(OID.signedData),
    context(0, [seq(integer(1), set(sha()), seq(oid(OID.data)), context(0, certs), set(signer))]),
  );
  return fromBinary(asn1.toDer(cms).getBytes());
};

const find = (b: Uint8Array, what: string, from: number) => {
  const w = ascii(what);
  outer: for (let i = from; i <= b.length - w.length; i++) {
    for (let k = 0; k < w.length; k++) if (b[i + k] !== w[k]) continue outer;
    return i;
  }
  return -1;
};

export interface SignOptions {
  reason: string;
  location: string;
  /** Where the visible signature is, so that clicking it shows the details. Invisible without one. */
  place: { page: number; box: Box } | null;
}

/**
 * Adds a signature to the end of the file. The bytes before it stay untouched, so earlier
 * signatures go on being valid.
 */
export const signPdf = async (
  file: Uint8Array,
  id: DigitalId,
  o: SignOptions,
): Promise<Uint8Array<ArrayBuffer>> => {
  const pdf = await PDFDocument.load(file, { forIncrementalUpdate: true, updateMetadata: false });
  const { context: ctx } = pdf;
  const page = pdf.getPage(o.place?.page ?? 0);
  const value = ctx.obj({
    Type: "Sig",
    Filter: "Adobe.PPKLite",
    SubFilter: "ETSI.CAdES.detached",
    ByteRange: [0, MARK, MARK, MARK],
  });
  value.set(N("Contents"), PDFHexString.of("0".repeat(ROOM * 2)));
  value.set(N("M"), PDFString.fromDate(new Date()));
  value.set(N("Name"), PDFHexString.fromText(id.name));
  if (o.reason) value.set(N("Reason"), PDFHexString.fromText(o.reason));
  if (o.location) value.set(N("Location"), PDFHexString.fromText(o.location));

  const old = pdf.catalog.lookup(N("AcroForm"));
  const form = old instanceof PDFDict ? old : ctx.obj({});
  const fields = form.lookup(N("Fields"));
  const list = fields instanceof PDFArray ? fields : PDFArray.withContext(ctx);
  const names = new Set<string>();
  for (let i = 0; i < list.size(); i++) {
    const t = list.lookup(i);
    const n = t instanceof PDFDict ? t.lookup(N("T")) : undefined;
    if (n instanceof PDFString || n instanceof PDFHexString) names.add(n.decodeText());
  }
  let n = 1;
  while (names.has(`Signature${n}`)) n++;

  const r = o.place && boxRect(o.place.box);
  const widget = ctx.obj({
    Type: "Annot",
    Subtype: "Widget",
    FT: "Sig",
    F: 132,
    Rect: r ? [r.x, r.y, r.x + r.w, r.y + r.h] : [0, 0, 0, 0],
    P: page.ref,
    V: ctx.register(value),
  });
  widget.set(N("T"), PDFString.of(`Signature${n}`));
  // The drawn signature is already on the page, so the field has an empty picture.
  const blank = ctx.stream("", {
    Type: "XObject",
    Subtype: "Form",
    BBox: [0, 0, r?.w ?? 0, r?.h ?? 0],
  });
  widget.set(N("AP"), ctx.obj({ N: ctx.register(blank) }));
  const ref = ctx.register(widget);

  // New arrays and dictionaries instead of changed ones, so that the update surely has them.
  const nextFields = PDFArray.withContext(ctx);
  for (let i = 0; i < list.size(); i++) nextFields.push(list.get(i));
  nextFields.push(ref);
  const nextForm = form.clone();
  nextForm.set(N("Fields"), nextFields);
  nextForm.set(N("SigFlags"), PDFNumber.of(3));
  pdf.catalog.set(N("AcroForm"), ctx.register(nextForm));
  const annots = page.node.Annots(),
    nextAnnots = PDFArray.withContext(ctx);
  if (annots) for (let i = 0; i < annots.size(); i++) nextAnnots.push(annots.get(i));
  nextAnnots.push(ref);
  page.node.set(N("Annots"), nextAnnots);

  const out = new Uint8Array(await pdf.commit({ useObjectStreams: false }));
  for (let i = 0; i < file.length; i += 997)
    if (out[i] !== file[i]) throw new Error("The file could not be signed without changing it.");

  const range = find(out, "/ByteRange [", file.length);
  const hex = find(out, `<${"0".repeat(64)}`, file.length);
  if (range < 0 || hex < 0) throw new Error("The signature has no place in the file.");
  const close = find(out, "]", range);
  const a = hex,
    b = hex + ROOM * 2 + 2;
  const text = `/ByteRange [0 ${a} ${b} ${out.length - b}]`;
  const room = close + 1 - range;
  if (text.length > room) throw new Error("The signature does not fit.");
  out.set(ascii(text.padEnd(room)), range);
  const signed = new Uint8Array(a + out.length - b);
  signed.set(out.subarray(0, a));
  signed.set(out.subarray(b), a);
  const cms = await makeCms(id, await digest("SHA-256", signed));
  if (cms.length > ROOM) throw new Error("The certificates of this ID are too large.");
  out.set(ascii([...cms].map((x) => x.toString(16).padStart(2, "0")).join("")), a + 1);
  return out;
};

/** Digital IDs: a private key with a certificate that names its owner, kept in a password-protected .p12 file. */
import forge from "node-forge";

const { asn1, pki, pkcs12, util } = forge;
export interface DigitalId {
  name: string;
  email: string;
  organization: string;
  issuer: string;
  validTo: number;
  certificates: forge.pki.Certificate[];
  key: forge.pki.rsa.PrivateKey;
}
export const toBinary = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
};
export const fromBinary = (s: string): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};
const decodeText = (s: unknown) => {
  if (typeof s !== "string") return "";
  // Names come as raw UTF-8 bytes or as text, depending on how they were written.
  try {
    return util.decodeUtf8(s);
  } catch {
    return s;
  }
};
const part = (of: { getField(n: string): { value?: unknown } | null }, name: string) =>
  decodeText(of.getField(name)?.value);
export const certificateName = (c: forge.pki.Certificate) =>
  part(c.subject, "CN") || part(c.subject, "O") || "Unknown";
export const issuerName = (c: forge.pki.Certificate) =>
  part(c.issuer, "CN") || part(c.issuer, "O") || "Unknown";

/** Makes an ID that its owner vouches for. Takes a second, because the key is made here and now. */
export const createId = async (
  who: { name: string; email: string; organization: string },
  password: string,
): Promise<Uint8Array> => {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 3072,
      publicExponent: Uint8Array.of(1, 0, 1),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const read = async (format: "pkcs8" | "spki", key: CryptoKey) =>
    asn1.fromDer(toBinary(new Uint8Array(await crypto.subtle.exportKey(format, key))));
  const key = pki.privateKeyFromAsn1(
    await read("pkcs8", pair.privateKey),
  ) as forge.pki.rsa.PrivateKey;
  const cert = pki.createCertificate();
  cert.publicKey = pki.publicKeyFromAsn1(await read("spki", pair.publicKey)) as forge.pki.PublicKey;
  const serial = crypto.getRandomValues(new Uint8Array(16));
  serial[0] = (serial[0] & 0x7f) | 0x40;
  cert.serialNumber = util.bytesToHex(toBinary(serial));
  cert.validity.notBefore = new Date(Date.now() - 60_000);
  cert.validity.notAfter = new Date(Date.now() + 5 * 365.25 * 864e5);
  const utf8 = (name: string, value: string) => ({
    name,
    value,
    valueTagClass: asn1.Type.UTF8 as unknown as forge.asn1.Class,
  });
  const names = [
    utf8("commonName", who.name),
    ...(who.organization ? [utf8("organizationName", who.organization)] : []),
    ...(who.email ? [{ name: "emailAddress", value: who.email }] : []),
  ];
  cert.setSubject(names);
  cert.setIssuer(names);
  cert.setExtensions([
    { name: "basicConstraints", cA: false },
    { name: "keyUsage", critical: true, digitalSignature: true, nonRepudiation: true },
    { name: "subjectKeyIdentifier" },
  ]);
  cert.sign(key, forge.md.sha256.create());
  const p12 = pkcs12.toPkcs12Asn1(key, [cert], password, {
    algorithm: "aes256",
    count: 100_000,
    friendlyName: who.name,
  });
  return fromBinary(asn1.toDer(p12).getBytes());
};

export class WrongPassword extends Error {}

export const openId = (p12: Uint8Array, password: string): DigitalId => {
  let box: forge.pkcs12.Pkcs12Pfx;
  try {
    box = pkcs12.pkcs12FromAsn1(asn1.fromDer(toBinary(p12)), password);
  } catch (e) {
    if (/password|MAC/i.test(String(e)))
      throw new WrongPassword("That password does not open this ID.");
    throw new Error("That file is not a digital ID that WillaPDF can read.");
  }
  const bags = (oid: string) => box.getBags({ bagType: oid })[oid] ?? [];
  const key = [...bags(pki.oids.pkcs8ShroudedKeyBag), ...bags(pki.oids.keyBag)].find((b) => b.key)
    ?.key as forge.pki.rsa.PrivateKey | undefined;
  if (!key?.n) throw new Error("This ID has no RSA key. WillaPDF can sign with RSA keys only.");
  const certs = bags(pki.oids.certBag).flatMap((b) => (b.cert ? [b.cert] : []));
  const mine = certs.find((c) => (c.publicKey as forge.pki.rsa.PublicKey).n?.equals(key.n));
  if (!mine) throw new Error("This ID has no certificate that fits its key.");
  return {
    name: certificateName(mine),
    email: part(mine.subject, "E"),
    organization: part(mine.subject, "O"),
    issuer: issuerName(mine),
    validTo: mine.validity.notAfter.getTime(),
    certificates: [mine, ...certs.filter((c) => c !== mine)],
    key,
  };
};

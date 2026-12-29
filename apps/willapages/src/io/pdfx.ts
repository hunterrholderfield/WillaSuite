/** What a print shop's software looks for in a PDF/X-4 file (ISO 15930-7), and the screen's color profile. */
import { type PDFContext, PDFHexString, type PDFRef, PDFString } from "pdf-lib";
import type { Profile } from "../color/icc";
import { conditionOf } from "../color/profiles";
import type { Doc } from "../model/types";
import { deflate, utf8 } from "./pdfStreams";

/* ---------- the profile of the screen ---------- */

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const xyz = (...v: number[]) =>
  new Uint8Array([...ascii("XYZ "), 0, 0, 0, 0, ...v.flatMap((n) => u32(Math.round(n * 65536)))]);

/** The sRGB tone curve, light for a value of 0 to 1. */
export const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** sRGB as an ICC profile of version 2, which every viewer reads. For color, or for gray alone. */
export const screenProfile = (channels: 1 | 3): Uint8Array => {
  const name = channels === 3 ? "sRGB" : "sRGB gray";
  const points = 1024;
  const curve = new Uint8Array(12 + points * 2);
  curve.set([...ascii("curv"), 0, 0, 0, 0, ...u32(points)]);
  for (let i = 0; i < points; i++) {
    const v = Math.round(toLinear(i / (points - 1)) * 65535);
    curve.set([v >> 8, v & 255], 12 + i * 2);
  }
  const desc = new Uint8Array(12 + name.length + 1 + 78);
  desc.set([...ascii("desc"), 0, 0, 0, 0, ...u32(name.length + 1), ...ascii(name)]);
  // The primaries are adapted to the white of ICC profiles, D50.
  const tags: [string, Uint8Array][] = [
    ["desc", desc],
    ["cprt", new Uint8Array([...ascii("text"), 0, 0, 0, 0, ...ascii("CC0"), 0])],
    ["wtpt", xyz(0.9642, 1, 0.82491)],
    ...(channels === 3
      ? ([
          ["rXYZ", xyz(0.43607, 0.22249, 0.01392)],
          ["gXYZ", xyz(0.38515, 0.71687, 0.09708)],
          ["bXYZ", xyz(0.14307, 0.06061, 0.7141)],
          ["rTRC", curve],
          ["gTRC", curve],
          ["bTRC", curve],
        ] as [string, Uint8Array][])
      : ([["kTRC", curve]] as [string, Uint8Array][])),
  ];
  const at = new Map<Uint8Array, number>();
  let end = 132 + tags.length * 12;
  for (const [, data] of tags)
    if (!at.has(data)) {
      at.set(data, end);
      end += (data.length + 3) & ~3;
    }
  const out = new Uint8Array(end);
  out.set(u32(end));
  out.set([2, 0x10, 0, 0], 8);
  out.set(ascii(`mntr${channels === 3 ? "RGB " : "GRAY"}XYZ `), 12);
  out.set([0x07, 0xea, 0, 1, 0, 1], 24);
  out.set(ascii("acsp"), 36);
  out.set(xyz(0.9642, 1, 0.82491).subarray(8), 68);
  out.set(u32(tags.length), 128);
  tags.forEach(([tag, data], i) => {
    const from = at.get(data) as number;
    out.set([...ascii(tag), ...u32(from), ...u32(data.length)], 132 + i * 12);
    out.set(data, from);
  });
  return out;
};

export const iccSpace = async (
  ctx: PDFContext,
  profile: Uint8Array,
  channels: number,
): Promise<PDFRef> => {
  const device = { 1: "DeviceGray", 3: "DeviceRGB", 4: "DeviceCMYK" }[channels] as string;
  const stream = ctx.register(await deflate(ctx, profile, { N: channels, Alternate: device }));
  return ctx.register(ctx.obj(["ICCBased", stream]));
};

/* ---------- how the file will be printed ---------- */

/** Plain letters stay readable in the file. */
const words = (s: string) =>
  /^[\w .,:/+-]*$/.test(s) ? PDFString.of(s) : PDFHexString.fromText(s);

/** Says which inks and paper the colors are made for, and carries the profile of them. */
export const outputIntent = async (
  ctx: PDFContext,
  doc: Doc,
  profile: Profile,
): Promise<PDFRef> => {
  const { identifier, info, registry } = conditionOf(doc) ?? {
    identifier: profile.name,
    info: profile.name,
    registry: "",
  };
  return ctx.register(
    ctx.obj({
      Type: "OutputIntent",
      S: "GTS_PDFX",
      OutputConditionIdentifier: words(identifier),
      OutputCondition: words(info),
      Info: words(info),
      ...(registry ? { RegistryName: PDFString.of(registry) } : {}),
      DestOutputProfile: ctx.register(await deflate(ctx, profile.bytes, { N: 4 })),
    }),
  );
};

/* ---------- what the file says about itself ---------- */

const xml = (s: string) =>
  s
    // Characters that XML does not allow at all.
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);
const NAMESPACES = {
  dc: "http://purl.org/dc/elements/1.1/",
  xmp: "http://ns.adobe.com/xap/1.0/",
  xmpMM: "http://ns.adobe.com/xap/1.0/mm/",
  pdf: "http://ns.adobe.com/pdf/1.3/",
  pdfxid: "http://www.npes.org/pdfx/ns/id/",
};
const uuid = (b: Uint8Array) =>
  [...b]
    .map((v, i) => `${[4, 6, 8, 10].includes(i) ? "-" : ""}${v.toString(16).padStart(2, "0")}`)
    .join("");

/** The same facts twice, for old readers and for new ones. They must agree. */
export const describe = (ctx: PDFContext, title: string, x4: boolean): PDFRef => {
  const now = `${new Date().toISOString().slice(0, 19)}Z`;
  const moment = PDFString.of(`D:${now.replace(/[-:T]/g, "")}`);
  ctx.trailerInfo.Info = ctx.register(
    ctx.obj({
      Title: PDFHexString.fromText(title),
      Creator: PDFString.of("WillaPages"),
      Producer: PDFString.of("WillaPages"),
      CreationDate: moment,
      ModDate: moment,
      Trapped: "False",
      ...(x4 ? { GTS_PDFXVersion: PDFString.of("PDF/X-4") } : {}),
    }),
  );
  const id = crypto.getRandomValues(new Uint8Array(16));
  // Marks it as a random UUID.
  id[6] = (id[6] & 15) | 64;
  id[8] = (id[8] & 63) | 128;
  const hex = PDFHexString.of(uuid(id).replace(/-/g, "").toUpperCase());
  ctx.trailerInfo.ID = ctx.obj([hex, hex]);
  const facts = {
    "xmp:CreatorTool": "WillaPages",
    "xmp:CreateDate": now,
    "xmp:ModifyDate": now,
    "xmp:MetadataDate": now,
    "xmpMM:DocumentID": `uuid:${uuid(id)}`,
    "xmpMM:InstanceID": `uuid:${uuid(id)}`,
    "xmpMM:VersionID": "1",
    "xmpMM:RenditionClass": "default",
    "pdf:Producer": "WillaPages",
    "pdf:Trapped": "False",
    ...(x4 ? { "pdfxid:GTS_PDFXVersion": "PDF/X-4" } : {}),
  };
  const spaces = Object.entries(NAMESPACES).map(([k, v]) => ` xmlns:${k}="${v}"`);
  const tags = Object.entries(facts).map(([k, v]) => `<${k}>${v}</${k}>`);
  return ctx.register(
    ctx.stream(
      utf8(`<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about=""${spaces.join("")}>
<dc:format>application/pdf</dc:format>
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xml(title)}</rdf:li></rdf:Alt></dc:title>
${tags.join("\n")}
</rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`),
      { Type: "Metadata", Subtype: "XML" },
    ),
  );
};

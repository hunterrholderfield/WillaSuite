import type { PDFContext, PDFRawStream } from "pdf-lib";

type Entries = Parameters<PDFContext["stream"]>[1];

/** A compressed stream. Uses the browser's own compressor, which does not hold up the window. */
export const deflate = async (
  ctx: PDFContext,
  bytes: Uint8Array,
  dict: NonNullable<Entries>,
): Promise<PDFRawStream> => {
  if (typeof CompressionStream === "undefined") return ctx.flateStream(bytes, dict);
  const { readable, writable } = new CompressionStream("deflate");
  const writer = writable.getWriter();
  const written = writer.write(bytes as Uint8Array<ArrayBuffer>).then(() => writer.close());
  const [out] = await Promise.all([new Response(readable).arrayBuffer(), written]);
  return ctx.stream(new Uint8Array(out), { ...dict, Filter: "FlateDecode" });
};

/** A number as PDF writes it: short, and never with an exponent. */
export const f = (n: number): string => {
  const s = (Math.abs(n) < 5e-5 ? 0 : n).toFixed(4);
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
};

export const utf8 = (text: string) => new Uint8Array(new TextEncoder().encode(text));

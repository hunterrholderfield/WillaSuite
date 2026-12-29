import { loadProfile } from "../color/profiles";
import type { Doc, Id } from "../model/types";
import { paintPage, whenImagesReady } from "../render/paint";
import { ensureFonts } from "../text/fonts";

const crc = (bytes: Uint8Array) => {
  let c = -1;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
};
/** Notes the resolution in a PNG, so that other programs place it at its real size. */
export const withDpi = (png: Uint8Array, dpi: number): Uint8Array<ArrayBuffer> => {
  const chunk = new Uint8Array(21),
    view = new DataView(chunk.buffer),
    perMeter = Math.round(dpi / 0.0254);
  view.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // pHYs
  view.setUint32(8, perMeter);
  view.setUint32(12, perMeter);
  chunk[16] = 1;
  view.setUint32(17, crc(chunk.subarray(4, 17)));
  // Goes right after the header chunk, which always has the same length.
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, 33));
  out.set(chunk, 33);
  out.set(png.subarray(33), 33 + chunk.length);
  return out;
};

const MAX_SIDE = 16384,
  MAX_AREA = 2 ** 28;

/** A picture of one page, cut at the page edge. */
export const exportPng = async (
  doc: Doc,
  page: Id,
  dpi: number,
  transparent = false,
): Promise<Blob> => {
  const scale = dpi / 72,
    w = Math.max(1, Math.round(doc.setup.w * scale)),
    h = Math.max(1, Math.round(doc.setup.h * scale));
  if (w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_AREA)
    throw new Error("That picture would be too large. Choose a lower resolution.");
  await Promise.all([ensureFonts(doc), whenImagesReady(doc), loadProfile(doc)]);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("There is not enough memory for a picture this large.");
  ctx.scale(w / doc.setup.w, h / doc.setup.h);
  paintPage(ctx, doc, page, { scale, preview: true, transparent });
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  canvas.width = 0;
  if (!blob) throw new Error("There is not enough memory for a picture this large.");
  return new Blob([withDpi(new Uint8Array(await blob.arrayBuffer()), dpi)], { type: "image/png" });
};

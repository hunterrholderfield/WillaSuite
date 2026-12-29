import type { PDFContext, PDFRef } from "pdf-lib";
import type { Asset } from "../model/types";
import { deflate } from "./pdfStreams";

/* ---------- JPEG ---------- */

export interface Jpeg {
  w: number;
  h: number;
  /** 1 gray, 3 color, 4 CMYK */
  channels: number;
  /** CMYK saved upside down, as Photoshop does. */
  inverted: boolean;
  /** 1 is upright. */
  orientation: number;
  icc: Uint8Array | null;
}

const ascii = (b: Uint8Array, at: number, n: number) =>
  String.fromCharCode(...b.subarray(at, at + n));

const orientationOf = (b: Uint8Array, at: number, end: number): number => {
  const v = new DataView(b.buffer, b.byteOffset + at, end - at);
  if (v.byteLength < 14) return 1;
  const little = v.getUint16(0) === 0x4949;
  const dir = v.getUint32(4, little);
  if (dir + 2 > v.byteLength) return 1;
  const n = v.getUint16(dir, little);
  for (let i = 0; i < n; i++) {
    const e = dir + 2 + i * 12;
    if (e + 12 > v.byteLength) break;
    if (v.getUint16(e, little) === 0x112) return v.getUint16(e + 8, little);
  }
  return 1;
};

/** Reads the headers of a JPEG. Null if it is not one that can be put in a PDF as it is. */
export const readJpeg = (b: Uint8Array): Jpeg | null => {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let at = 2,
    adobe = false,
    orientation = 1;
  const icc: Uint8Array[] = [];
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    const mark = b[at + 1];
    if (mark === 0xff) {
      at++;
      continue;
    }
    const size = (b[at + 2] << 8) | b[at + 3],
      from = at + 4,
      end = at + 2 + size;
    if (size < 2 || end > b.length) return null;
    if (mark === 0xe1 && ascii(b, from, 4) === "Exif")
      orientation = orientationOf(b, from + 6, end);
    if (mark === 0xe2 && ascii(b, from, 11) === "ICC_PROFILE")
      icc[b[from + 12]] = b.slice(from + 14, end);
    if (mark === 0xee && ascii(b, from, 5) === "Adobe") adobe = true;
    // Frame headers, without the tables that share their range.
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) {
      // Only baseline, extended and progressive with 8 bits are allowed in a PDF.
      if (mark > 0xc2 || b[from] !== 8) return null;
      const parts = icc.filter(Boolean);
      const profile = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let put = 0;
      for (const p of parts) {
        profile.set(p, put);
        put += p.length;
      }
      const channels = b[from + 5];
      const space = { 1: "GRAY", 3: "RGB ", 4: "CMYK" }[channels];
      const good =
        profile.length > 128 && ascii(profile, 36, 4) === "acsp" && ascii(profile, 16, 4) === space;
      return space
        ? {
            h: (b[from + 1] << 8) | b[from + 2],
            w: (b[from + 3] << 8) | b[from + 4],
            channels,
            inverted: adobe && channels === 4,
            orientation,
            icc: good ? profile : null,
          }
        : null;
    }
    if (mark === 0xda) return null;
    at = end;
  }
  return null;
};

export const dataBytes = (url: string): Uint8Array<ArrayBuffer> => {
  const comma = url.indexOf(",");
  const body = url.slice(comma + 1);
  if (!/;base64$/i.test(url.slice(0, comma)))
    return new TextEncoder().encode(decodeURIComponent(body));
  const bin = atob(body.replace(/\s/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/* ---------- everything else goes through a canvas ---------- */

const MAX_SIDE = 12000,
  MAX_AREA = 80e6;

const decode = (asset: Asset): Promise<HTMLImageElement> =>
  new Promise((done, fail) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => fail(new Error(`The picture “${asset.name}” could not be read.`));
    img.src = asset.data;
  });

const draw = (img: HTMLImageElement, w: number, h: number) => {
  // Browsers drop detail when one step shrinks a picture a lot, so halve it until it is close.
  let from: CanvasImageSource = img,
    fw = img.naturalWidth || w,
    fh = img.naturalHeight || h;
  const paint = (tw: number, th: number) => {
    const canvas = document.createElement("canvas");
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext("2d", { willReadFrequently: tw === w });
    if (!ctx) throw new Error("There is not enough memory for the pictures in this document.");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(from, 0, 0, tw, th);
    return { canvas, ctx };
  };
  while (fw > w * 2 && fh > h * 2) {
    fw = Math.ceil(fw / 2);
    fh = Math.ceil(fh / 2);
    from = paint(fw, fh).canvas;
  }
  return paint(w, h);
};

export interface PdfImageOptions {
  color: "cmyk" | "rgb";
  dpi: number | null;
}

const embedJpeg = async (ctx: PDFContext, bytes: Uint8Array, jpeg: Jpeg): Promise<PDFRef> => {
  const device = { 1: "DeviceGray", 3: "DeviceRGB", 4: "DeviceCMYK" }[jpeg.channels] as string;
  const space = jpeg.icc
    ? [
        "ICCBased",
        ctx.register(await deflate(ctx, jpeg.icc, { N: jpeg.channels, Alternate: device })),
      ]
    : device;
  return ctx.register(
    ctx.stream(bytes, {
      Type: "XObject",
      Subtype: "Image",
      Width: jpeg.w,
      Height: jpeg.h,
      ColorSpace: space,
      BitsPerComponent: 8,
      Filter: "DCTDecode",
      ...(jpeg.inverted ? { Decode: [1, 0, 1, 0, 1, 0, 1, 0] } : {}),
    }),
  );
};

/**
 * Puts a picture in the PDF once, sharp enough for the largest place it is used.
 * `scale` is that place's points per pixel.
 */
export const embedAsset = async (
  ctx: PDFContext,
  asset: Asset,
  scale: number,
  opts: PdfImageOptions,
): Promise<PDFRef> => {
  const vector = asset.mime === "image/svg+xml";
  const ppi = 72 / scale;
  let k = 1;
  if (vector) k = (opts.dpi ?? 300) / ppi;
  // A little over the limit is not worth the loss from drawing the picture again.
  else if (opts.dpi && ppi > opts.dpi * 1.15) k = opts.dpi / ppi;
  const bytes = asset.mime === "image/jpeg" ? dataBytes(asset.data) : null;
  const jpeg = bytes && readJpeg(bytes);
  if (
    bytes &&
    jpeg &&
    k === 1 &&
    jpeg.orientation === 1 &&
    (jpeg.channels !== 4 || opts.color === "cmyk")
  )
    return embedJpeg(ctx, bytes, jpeg);

  k = Math.min(k, MAX_SIDE / Math.max(asset.w, asset.h), Math.sqrt(MAX_AREA / (asset.w * asset.h)));
  const w = Math.max(1, Math.round(asset.w * k)),
    h = Math.max(1, Math.round(asset.h * k));
  const { canvas, ctx: c2d } = draw(await decode(asset), w, h);
  const { data } = c2d.getImageData(0, 0, w, h);
  let clear = false;
  for (let i = 3; i < data.length; i += 4)
    if (data[i] !== 255) {
      clear = true;
      break;
    }
  if (!clear && (asset.mime === "image/jpeg" || asset.mime === "image/webp")) {
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.92));
    const made = blob && new Uint8Array(await blob.arrayBuffer());
    const head = made && readJpeg(made);
    if (made && head) return embedJpeg(ctx, made, head);
  }
  // Drawings share flat colors with the page around them, so they are turned into inks the same way
  // as swatches. Photos stay RGB, which printers convert better than a formula can.
  const inks = vector && opts.color === "cmyk";
  const size = inks ? 4 : 3;
  const color = new Uint8Array(w * h * size),
    alpha = clear ? new Uint8Array(w * h) : null;
  for (let i = 0, j = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2];
    if (alpha) alpha[p] = data[i + 3];
    if (inks) {
      const max = Math.max(r, g, b);
      if (max) {
        color[j] = ((max - r) * 255) / max;
        color[j + 1] = ((max - g) * 255) / max;
        color[j + 2] = ((max - b) * 255) / max;
      }
      color[j + 3] = 255 - max;
    } else {
      color[j] = r;
      color[j + 1] = g;
      color[j + 2] = b;
    }
    j += size;
  }
  canvas.width = 0;
  const mask = alpha && (await embedMask(ctx, alpha, w, h));
  return ctx.register(
    await deflate(ctx, color, {
      Type: "XObject",
      Subtype: "Image",
      Width: w,
      Height: h,
      ColorSpace: inks ? "DeviceCMYK" : "DeviceRGB",
      BitsPerComponent: 8,
      ...(mask ? { SMask: mask } : {}),
    }),
  );
};

/** One byte of opacity for each pixel. */
export const embedMask = async (ctx: PDFContext, alpha: Uint8Array, w: number, h: number) =>
  ctx.register(
    await deflate(ctx, alpha, {
      Type: "XObject",
      Subtype: "Image",
      Width: w,
      Height: h,
      ColorSpace: "DeviceGray",
      BitsPerComponent: 8,
    }),
  );

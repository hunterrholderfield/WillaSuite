import type { PDFContext, PDFRef } from "pdf-lib";
import { encodeCmykJpeg } from "../color/cmykJpeg";
import { drawingInks, drawingSource } from "../color/drawing";
import { bleed } from "../color/flats";
import { convertPixels, type Profile } from "../color/icc";
import { convertPhoto } from "../color/photo";
import type { Asset, Doc } from "../model/types";
import { deflate } from "./pdfStreams";
import { iccSpace, screenProfile, toLinear } from "./pdfx";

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

/** Reads the headers of a JPEG. Null if it is not a whole file of a kind that a PDF can hold. */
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
      // Readers show the missing part of a file that was cut off in their own ways.
      let whole = false;
      for (let i = b.length - 1; i > end && !whole; i--) whole = b[i] === 0xd9 && b[i - 1] === 0xff;
      const channels = b[from + 5];
      const space = { 1: "GRAY", 3: "RGB ", 4: "CMYK" }[channels];
      const good =
        profile.length > 128 && ascii(profile, 36, 4) === "acsp" && ascii(profile, 16, 4) === space;
      return space && whole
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

const decode = (source: string, name: string): Promise<HTMLImageElement> =>
  new Promise((done, fail) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => fail(new Error(`The picture “${name}” could not be read.`));
    img.src = source;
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
    const next = paint(fw, fh).canvas;
    if (from instanceof HTMLCanvasElement) from.width = 0;
    from = next;
  }
  return paint(w, h);
};

export interface PdfImageOptions {
  doc: Doc;
  /** Turns everything into inks. Null keeps the colors of the screen. */
  profile: Profile | null;
  dpi: number | null;
}

const QUALITY = 92;

/** A JPEG without its notes: a print shop's check trips over color profiles inside of pictures. */
export const bareJpeg = (b: Uint8Array): Uint8Array => {
  const keep: Uint8Array[] = [b.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= b.length && b[at] === 0xff) {
    const mark = b[at + 1];
    if (mark === 0xff) {
      at++;
      continue;
    }
    if (mark === 0xda) break;
    const end = at + 2 + ((b[at + 2] << 8) | b[at + 3]);
    // The Adobe note says how the inks are stored, so it stays.
    if (!((mark >= 0xe1 && mark <= 0xef && mark !== 0xee) || mark === 0xfe))
      keep.push(b.subarray(at, end));
    at = end;
  }
  keep.push(b.subarray(at));
  const out = new Uint8Array(keep.reduce((n, p) => n + p.length, 0));
  let put = 0;
  for (const p of keep) {
    out.set(p, put);
    put += p.length;
  }
  return out;
};

const embedJpeg = async (
  ctx: PDFContext,
  bytes: Uint8Array,
  jpeg: Jpeg,
  extra: { SMask?: PDFRef } = {},
): Promise<PDFRef> => {
  // Inks are always meant for the printing the file is made for. Gray would otherwise be shown
  // lighter or darker by each viewer.
  const icc =
    jpeg.channels === 4 ? null : (jpeg.icc ?? (jpeg.channels === 1 ? screenProfile(1) : null));
  return ctx.register(
    ctx.stream(jpeg.channels === 4 ? bareJpeg(bytes) : bytes, {
      Type: "XObject",
      Subtype: "Image",
      Width: jpeg.w,
      Height: jpeg.h,
      ColorSpace: icc
        ? await iccSpace(ctx, icc, jpeg.channels)
        : jpeg.channels === 4
          ? "DeviceCMYK"
          : "DeviceRGB",
      BitsPerComponent: 8,
      Filter: "DCTDecode",
      ...(jpeg.inverted ? { Decode: [1, 0, 1, 0, 1, 0, 1, 0] } : {}),
      ...extra,
    }),
  );
};

/** The black ink for each gray of the screen, 0 to 255, so that it looks as light in print. */
export const grayInks = (profile: Profile): Uint8Array => {
  const light = (l: number) => (l > 8 ? ((l + 16) / 116) ** 3 : l / 903.3);
  const inks = Array.from({ length: 256 }, (_, i) =>
    light(profile.toLab([0, 0, 0, i / 255] as Parameters<Profile["toLab"]>[0])[0]),
  );
  const [white, black] = [inks[0], inks[255]];
  let k = 255;
  return Uint8Array.from({ length: 256 }, (_, gray) => {
    const want = black + (white - black) * toLinear(gray / 255);
    while (k > 0 && inks[k] < want) k--;
    return k < 255 && inks[k] - want > want - inks[k + 1] ? k + 1 : k;
  });
};

/** Whether a picture has so few colors that it is a drawing or a logo, which JPEG would smear. */
const isFlat = (data: Uint8ClampedArray) => {
  const seen = new Set<number>(),
    step = Math.max(1, Math.floor(data.length / 4 / 50000)) * 4;
  for (let i = 0; i < data.length; i += step) {
    if (data[i + 3]) seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    if (seen.size > 1000) return false;
  }
  return true;
};
type Made = { jpeg: Uint8Array } | { inks: Uint8Array };
/** A black and white photo stays one, so that a book with one ink does not need four. */
const grayPhoto = (profile: Profile, data: Uint8ClampedArray, w: number, h: number): Made => {
  const table = grayInks(profile),
    inks = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 4) inks[i + 3] = table[data[i]];
  return { jpeg: encodeCmykJpeg(inks, w, h, QUALITY) };
};

/**
 * Puts a picture in the PDF once, sharp enough for the largest place it is used.
 * `scale` is that place's points per pixel.
 */
export const embedAsset = async (
  ctx: PDFContext,
  asset: Asset,
  scale: number,
  { doc, profile, dpi }: PdfImageOptions,
): Promise<PDFRef> => {
  const vector = asset.mime === "image/svg+xml";
  const ppi = 72 / scale;
  let k = 1;
  if (vector) k = (dpi ?? 300) / ppi;
  // A little over the limit is not worth the loss from drawing the picture again.
  else if (dpi && ppi > dpi * 1.15) k = dpi / ppi;
  let bytes: Uint8Array | null = null;
  try {
    if (asset.mime === "image/jpeg") bytes = dataBytes(asset.data);
  } catch {
    // Decoding it below fails too, and says which picture it is.
  }
  const jpeg = bytes && readJpeg(bytes);
  if (bytes && jpeg && k === 1 && jpeg.orientation === 1 && (jpeg.channels === 4) === !!profile)
    return embedJpeg(ctx, bytes, jpeg);

  k = Math.min(k, MAX_SIDE / Math.max(asset.w, asset.h), Math.sqrt(MAX_AREA / (asset.w * asset.h)));
  const w = Math.max(1, Math.round(asset.w * k)),
    h = Math.max(1, Math.round(asset.h * k));
  const source = vector && !profile ? drawingSource(doc, asset) : asset.data;
  const { canvas, ctx: c2d } = draw(await decode(source, asset.name), w, h);
  const { data } = c2d.getImageData(0, 0, w, h);
  let clear = false;
  for (let i = 3; i < data.length; i += 4)
    if (data[i] !== 255) {
      clear = true;
      break;
    }
  const photo = asset.mime === "image/jpeg" || asset.mime === "image/webp";
  if (!profile && !clear && photo) {
    const blob = await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, "image/jpeg", QUALITY / 100),
    );
    const made = blob && new Uint8Array(await blob.arrayBuffer());
    const head = made && readJpeg(made);
    if (made && head) return embedJpeg(ctx, made, head);
  }
  // Photos are large, so the memory is given back before the next step needs more.
  canvas.width = 0;
  let mask: PDFRef | undefined;
  if (clear) {
    const alpha = new Uint8Array(w * h);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
    mask = await embedMask(ctx, alpha, w, h);
    // Viewers and JPEG would mix the black of see-through pixels into the edges. `drawingInks` does
    // this by itself.
    if (!(vector && profile)) bleed(data, new Uint8Array(data.buffer), w, h);
  }
  const extra = mask ? { SMask: mask } : {};
  let color: Uint8Array;
  if (profile) {
    let made: Made;
    if (vector) made = { inks: await drawingInks(doc, profile, data, w, h, asset) };
    else if (!photo && isFlat(data)) made = { inks: convertPixels(profile, data) };
    else if (jpeg?.channels === 1) made = grayPhoto(profile, data, w, h);
    else {
      made = await convertPhoto(profile, data, w, h, QUALITY);
    }
    if ("jpeg" in made) {
      const head = readJpeg(made.jpeg);
      if (!head) throw new Error(`The picture “${asset.name}” could not be converted for print.`);
      return embedJpeg(ctx, made.jpeg, head, extra);
    }
    color = made.inks;
  } else {
    color = new Uint8Array(w * h * 3);
    for (let i = 0, j = 0; i < data.length; i += 4) {
      color[j++] = data[i];
      color[j++] = data[i + 1];
      color[j++] = data[i + 2];
    }
  }
  return ctx.register(
    await deflate(ctx, color, {
      Type: "XObject",
      Subtype: "Image",
      Width: w,
      Height: h,
      ColorSpace: profile ? "DeviceCMYK" : "DeviceRGB",
      BitsPerComponent: 8,
      ...extra,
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

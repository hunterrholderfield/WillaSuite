import { type Canvas, createCanvas, ctxOf, sizeProblem, toBlob } from "../engine/canvas";

/** Web views cannot be counted on for TIFF, so it has its own reader. Only the first page is used. */
async function decodeTiff(blob: Blob): Promise<Canvas> {
  const { default: UTIF } = await import("utif2");
  const bytes = await blob.arrayBuffer();
  try {
    const page = UTIF.decode(bytes)[0];
    UTIF.decodeImage(bytes, page);
    const problem = sizeProblem(page.width, page.height);
    if (problem) throw new Error(problem);
    const c = createCanvas(page.width, page.height);
    ctxOf(c).putImageData(
      new ImageData(new Uint8ClampedArray(UTIF.toRGBA8(page)), page.width, page.height),
      0,
      0,
    );
    return c;
  } catch (e) {
    throw new Error(
      "This TIFF file could not be read. It may be damaged or use an unusual kind of compression.",
      { cause: e },
    );
  }
}

/** Decodes any picture the system web view understands, and TIFF. Camera rotation is applied. */
export async function decodeImage(blob: Blob): Promise<Canvas> {
  if (blob.type === "image/tiff") return decodeTiff(blob);
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      throw new Error(
        "This image could not be read. It may be damaged or in a format this computer does not support.",
      );
    }
    // An SVG without a size reports 0 in some web views.
    const w = img.naturalWidth || 1024,
      h = img.naturalHeight || 1024,
      problem = sizeProblem(w, h);
    if (problem) throw new Error(problem);
    const c = createCanvas(w, h);
    ctxOf(c).drawImage(img, 0, 0, w, h);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  avif: "image/avif",
  ico: "image/x-icon",
  tif: "image/tiff",
  tiff: "image/tiff",
};
export const IMAGE_EXTENSIONS = Object.keys(MIME);
export const mimeOf = (ext: string): string => MIME[ext] ?? "";

export type ExportFormat = "png" | "jpeg" | "webp" | "psd";

/** Web views that cannot write WebP silently return a PNG, so check what came back. */
export async function encodeImage(
  c: Canvas,
  format: "png" | "jpeg" | "webp",
  quality: number,
): Promise<Blob> {
  const type = `image/${format}`,
    blob = await toBlob(c, type, quality);
  if (blob.type !== type)
    throw new Error(
      `This computer cannot write ${format.toUpperCase()} files. Choose PNG or JPEG.`,
    );
  return blob;
}

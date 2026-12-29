import type { Psd, BlendMode as PsdBlend, Layer as PsdLayer } from "ag-psd";
import { type Canvas, createCanvas, ctxOf, getPixels, sizeProblem } from "../engine/canvas";
import { luma } from "../engine/color";
import { flatten } from "../engine/compositor";
import { intersect, isEmpty, roundOut } from "../engine/geometry";
import { bake, bakeMask } from "../engine/raster";
import { type BlendMode, type DocState, type Layer, layerBase, type Mask } from "../engine/types";

const TO_PSD: Partial<Record<BlendMode, PsdBlend>> = {
  "color-burn": "color burn",
  "color-dodge": "color dodge",
  add: "linear dodge",
  "soft-light": "soft light",
  "hard-light": "hard light",
};
const FROM_PSD: Record<string, BlendMode> = Object.fromEntries(
  Object.entries(TO_PSD).map(([a, b]) => [b, a as BlendMode]),
);
const SAME = new Set<string>([
  "normal",
  "multiply",
  "darken",
  "screen",
  "lighten",
  "overlay",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
]);

/** PSD masks store gray where white shows. Ours store alpha where opaque hides. */
function maskFromPsd(m: NonNullable<PsdLayer["mask"]>, w: number, h: number): Mask | null {
  if (!m.canvas) return null;
  const hideOutside = (m.defaultColor ?? 0) < 128,
    src = getPixels(m.canvas),
    d = src.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i + 3] = 255 - luma(d[i], d[i + 1], d[i + 2]);
    d[i] = d[i + 1] = d[i + 2] = 0;
  }
  const canvas = createCanvas(w, h),
    c = ctxOf(canvas);
  if (hideOutside) c.fillRect(0, 0, w, h);
  c.putImageData(src, m.left ?? 0, m.top ?? 0);
  return { canvas, matrix: [1, 0, 0, 1, 0, 0], enabled: !m.disabled, hideOutside };
}

export interface PsdImport {
  state: DocState;
  notes: string[];
}

export async function importPsd(bytes: Uint8Array): Promise<PsdImport> {
  const { readPsd } = await import("ag-psd");
  let psd: Psd;
  try {
    psd = readPsd(bytes, { skipThumbnail: true, skipLinkedFilesData: true });
  } catch (e) {
    throw new Error(
      `This PSD file could not be read. ${e instanceof Error ? e.message : ""}`.trim(),
      { cause: e },
    );
  }
  const problem = sizeProblem(psd.width, psd.height);
  if (problem) throw new Error(problem);
  const layers: Layer[] = [];
  let groups = 0,
    skipped = 0,
    flattenedText = 0;
  const walk = (list: PsdLayer[], opacity: number, visible: boolean) => {
    for (const l of list) {
      const o = opacity * (l.opacity ?? 1),
        v = visible && !l.hidden;
      if (l.children) {
        groups++;
        walk(l.children, o, v);
        continue;
      }
      if (!l.canvas) {
        skipped++;
        continue;
      }
      if (l.text) flattenedText++;
      const b = String(l.blendMode ?? "normal");
      layers.push({
        ...layerBase(l.name || `Layer ${layers.length + 1}`),
        kind: "raster",
        canvas: l.canvas as Canvas,
        matrix: [1, 0, 0, 1, l.left ?? 0, l.top ?? 0],
        opacity: o,
        visible: v,
        clipped: !!l.clipping,
        lockAlpha: !!l.transparencyProtected,
        blend: SAME.has(b) ? (b as BlendMode) : (FROM_PSD[b] ?? "normal"),
        mask: l.mask ? maskFromPsd(l.mask, psd.width, psd.height) : null,
      });
    }
  };
  walk(psd.children ?? [], 1, true);
  const notes: string[] = [];
  if (!layers.length) {
    if (!psd.canvas) throw new Error("This PSD file has no picture that WillaShop can show.");
    layers.push({
      ...layerBase("Background"),
      kind: "raster",
      canvas: psd.canvas as Canvas,
      matrix: [1, 0, 0, 1, 0, 0],
    });
  } else {
    if (skipped)
      notes.push(
        `${skipped} adjustment or empty ${skipped === 1 ? "layer was" : "layers were"} left out`,
      );
    if (flattenedText) notes.push("text became pixels");
    if (groups) notes.push("groups were opened up");
  }
  return {
    state: {
      width: psd.width,
      height: psd.height,
      layers,
      activeId: layers[layers.length - 1].id,
      selection: null,
    },
    notes,
  };
}

export async function exportPsd(d: DocState): Promise<Uint8Array<ArrayBuffer>> {
  const { writePsd } = await import("ag-psd");
  const page = { x: 0, y: 0, w: d.width, h: d.height },
    children: PsdLayer[] = [];
  // Adjustments have no exact PSD twin, so they are baked in: everything below becomes one picture.
  let last = -1;
  d.layers.forEach((l, i) => {
    if (l.kind === "adjustment" && l.visible) last = i;
  });
  while (last >= 0 && d.layers[last + 1]?.clipped) last++;
  if (last >= 0)
    children.push({
      name: "Merged with adjustments",
      canvas: flatten({ ...d, layers: d.layers.slice(0, last + 1) }),
      left: 0,
      top: 0,
    });
  for (const l of d.layers.slice(last + 1)) {
    if (l.kind === "adjustment") continue;
    const styled = Object.keys(l.style).length > 0;
    let canvas: Canvas,
      x = 0,
      y = 0;
    if (styled)
      canvas = flatten({
        ...d,
        layers: [{ ...l, visible: true, opacity: 1, blend: "normal", clipped: false }],
      });
    else {
      const b = bake(l),
        full = { x: b.matrix[4], y: b.matrix[5], w: b.canvas.width, h: b.canvas.height },
        r = roundOut(intersect(full, page));
      if (isEmpty(r)) canvas = createCanvas(1, 1);
      else {
        canvas = createCanvas(r.w, r.h);
        ctxOf(canvas).drawImage(b.canvas, full.x - r.x, full.y - r.y);
        x = r.x;
        y = r.y;
      }
    }
    const out: PsdLayer = {
      name: l.name,
      canvas,
      left: x,
      top: y,
      opacity: l.opacity,
      hidden: !l.visible,
      clipping: l.clipped,
      blendMode: TO_PSD[l.blend] ?? (l.blend as PsdBlend),
    };
    if (l.mask && !styled) {
      const m = bakeMask(l.mask, d.width, d.height),
        gray = createCanvas(d.width, d.height),
        c = ctxOf(gray);
      c.fillStyle = "#fff";
      c.fillRect(0, 0, d.width, d.height);
      c.drawImage(m.canvas, 0, 0);
      out.mask = {
        left: 0,
        top: 0,
        canvas: gray,
        defaultColor: m.hideOutside ? 0 : 255,
        disabled: !m.enabled,
      };
    }
    children.push(out);
  }
  return new Uint8Array(
    writePsd({ width: d.width, height: d.height, children, canvas: flatten(d) }),
  );
}

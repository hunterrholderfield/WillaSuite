import type { Psd, BlendMode as PsdBlend, Layer as PsdLayer } from "ag-psd";
import { type Canvas, createCanvas, ctxOf, getPixels, sizeProblem } from "../engine/canvas";
import { luma } from "../engine/color";
import { flatten } from "../engine/compositor";
import { intersect, isEmpty, roundOut } from "../engine/geometry";
import { bake, bakeMask } from "../engine/raster";
import { isIsolated, type Node, solo, toList, toTree } from "../engine/tree";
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
  let pictures = 0,
    skipped = 0,
    flattenedText = 0;
  const walk = (list: PsdLayer[], parent: string | null) => {
    for (const l of list) {
      if (!l.children && !l.canvas) {
        skipped++;
        continue;
      }
      const b = String(l.blendMode ?? "normal");
      const base = {
        ...layerBase(l.name || `${l.children ? "Group" : "Layer"} ${layers.length + 1}`),
        parent,
        opacity: l.opacity ?? 1,
        visible: !l.hidden,
        clipped: !!l.clipping,
        blend: SAME.has(b) ? (b as BlendMode) : (FROM_PSD[b] ?? "normal"),
        mask: l.mask ? maskFromPsd(l.mask, psd.width, psd.height) : null,
      };
      if (l.children) {
        walk(l.children, base.id);
        layers.push({ ...base, kind: "group", through: b === "pass through" });
        continue;
      }
      pictures++;
      if (l.text) flattenedText++;
      layers.push({
        ...base,
        kind: "raster",
        canvas: l.canvas as Canvas,
        matrix: [1, 0, 0, 1, l.left ?? 0, l.top ?? 0],
        lockAlpha: !!l.transparencyProtected,
      });
    }
  };
  walk(psd.children ?? [], null);
  const notes: string[] = [];
  if (!pictures) {
    // The flattened picture goes below any groups, which have nothing in them to show.
    if (!psd.canvas) throw new Error("This PSD file has no picture that WillaShop can show.");
    layers.unshift({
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

/** A layer along with the clipped layers that follow it. */
interface Run {
  base: Node;
  riders: Node[];
}
/** Splits layers the way the compositor does. Nothing can be clipped to an adjustment. */
function toRuns(nodes: readonly Node[]): Run[] {
  const runs: Run[] = [];
  for (const node of nodes) {
    const run = runs[runs.length - 1];
    if (node.layer.clipped && run && run.base.layer.kind !== "adjustment") run.riders.push(node);
    else runs.push({ base: node, riders: [] });
  }
  return runs;
}

const isDrawn = ({ layer }: Node) => layer.visible && layer.opacity > 0;

/** Whether an adjustment in here changes what is below. */
function reachesDown({ base, riders }: Run): boolean {
  const { layer, children } = base;
  if (!isDrawn(base)) return false;
  if (layer.kind === "adjustment") return true;
  if (layer.kind !== "group" || isIsolated(layer, riders.some(isDrawn))) return false;
  return toRuns(children).some(reachesDown);
}

function maskToPsd(mask: Mask, w: number, h: number): PsdLayer["mask"] {
  const m = bakeMask(mask, w, h),
    canvas = createCanvas(w, h),
    c = ctxOf(canvas);
  c.fillStyle = "#fff";
  c.fillRect(0, 0, w, h);
  c.drawImage(m.canvas, 0, 0);
  return { left: 0, top: 0, canvas, defaultColor: m.hideOutside ? 0 : 255, disabled: !m.enabled };
}

export async function exportPsd(d: DocState): Promise<Uint8Array<ArrayBuffer>> {
  const { writePsd } = await import("ag-psd");
  const page = { x: 0, y: 0, w: d.width, h: d.height };
  const picture = (layers: readonly Layer[]) => ({
    canvas: flatten({ ...d, layers }),
    left: 0,
    top: 0,
  });
  const settings = (l: Layer, clipping: boolean, carriesClipped = false): PsdLayer => {
    const through = l.kind === "group" && l.through,
      blend = through ? "normal" : l.blend;
    return {
      name: l.name,
      opacity: l.opacity,
      hidden: !l.visible,
      clipping,
      blendMode:
        through && !isIsolated(l, carriesClipped)
          ? "pass through"
          : (TO_PSD[blend] ?? (blend as PsdBlend)),
    };
  };
  /** `shown` is false inside anything hidden, where adjustments are dropped instead of baked in. */
  const content = ({ layer: l, children }: Node, shown: boolean): PsdLayer => {
    if (l.kind === "adjustment") return {};
    if (Object.keys(l.style).length) return picture(solo(d.layers, l));
    const mask = l.mask ? { mask: maskToPsd(l.mask, d.width, d.height) } : {};
    if (l.kind === "group") return { ...mask, opened: true, children: write(children, shown) };
    const b = bake(l),
      full = { x: b.matrix[4], y: b.matrix[5], w: b.canvas.width, h: b.canvas.height },
      r = roundOut(intersect(full, page));
    if (isEmpty(r)) return { ...mask, canvas: createCanvas(1, 1), left: 0, top: 0 };
    const canvas = createCanvas(r.w, r.h);
    ctxOf(canvas).drawImage(b.canvas, full.x - r.x, full.y - r.y);
    return { ...mask, canvas, left: r.x, top: r.y };
  };
  // Adjustments have no exact PSD twin, so each is baked in with everything it changes.
  const write = (nodes: readonly Node[], shown: boolean): PsdLayer[] => {
    const runs = toRuns(nodes),
      last = shown ? runs.findLastIndex(reachesDown) : -1,
      out: PsdLayer[] = [];
    if (last >= 0) {
      const merged = runs.slice(0, last + 1).flatMap((r) => [r.base, ...r.riders]);
      out.push({ name: "Merged with adjustments", ...picture(toList(merged)) });
    }
    for (const { base, riders } of runs.slice(last + 1)) {
      const { layer } = base,
        on = shown && isDrawn(base);
      if (layer.kind === "adjustment") continue;
      const own = settings(layer, false, riders.some(isDrawn));
      // A clipped adjustment only changes the layer it is clipped to.
      if (on && riders.some((r) => r.layer.kind === "adjustment" && isDrawn(r))) {
        out.push({ ...own, ...picture([...solo(d.layers, layer), ...toList(riders)]) });
        continue;
      }
      out.push({ ...own, ...content(base, on) });
      for (const r of riders)
        if (r.layer.kind !== "adjustment")
          out.push({ ...settings(r.layer, true), ...content(r, on && isDrawn(r)) });
    }
    return out;
  };
  return new Uint8Array(
    writePsd({
      width: d.width,
      height: d.height,
      children: write(toTree(d.layers), true),
      canvas: flatten(d),
    }),
  );
}

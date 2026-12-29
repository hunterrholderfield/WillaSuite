import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { ADJUSTMENTS, type AdjustmentType, type Params } from "../engine/adjustments";
import { type Canvas, createCanvas, ctxOf, sizeProblem, toBlob } from "../engine/canvas";
import { flatten } from "../engine/compositor";
import type { Matrix } from "../engine/geometry";
import { toList, toTree } from "../engine/tree";
import {
  BLEND_MODES,
  type BlendMode,
  type DocState,
  type Layer,
  type LayerStyle,
  layerBase,
  type ShapeProps,
  type TextProps,
} from "../engine/types";
import { decodeImage } from "./image";

/*
 * A .willashop file is a zip archive:
 *   project.json      size, layer list and settings
 *   preview.png       flattened picture for file browsers
 *   layers/<n>.png    pixels of layer n
 *   masks/<n>.png     mask of layer n, alpha is how much is hidden
 * A layer in a group stores the group's place in the layer list as `parent`.
 */
const FORMAT = "willashop-project";
const VERSION = 2;
/** Older versions of the app can still open files without groups. */
const VERSION_WITHOUT_GROUPS = 1;

const png = async (c: Canvas) => new Uint8Array(await (await toBlob(c)).arrayBuffer());

export async function encodeProject(d: DocState): Promise<Uint8Array<ArrayBuffer>> {
  const files: Record<string, Uint8Array> = {},
    places = new Map(d.layers.map((l, i) => [l.id, i]));
  const layers = await Promise.all(
    d.layers.map(async (l, i) => {
      const { mask, ...rest } = l;
      const out: Record<string, unknown> = {
        ...rest,
        parent: (l.parent && places.get(l.parent)) ?? null,
      };
      delete out.canvas;
      if (l.kind === "raster") files[`layers/${i}.png`] = await png(l.canvas);
      if (mask) {
        files[`masks/${i}.png`] = await png(mask.canvas);
        out.mask = { matrix: mask.matrix, enabled: mask.enabled, hideOutside: mask.hideOutside };
      }
      return out;
    }),
  );
  files["preview.png"] = await png(flatten(d, Math.min(1, 512 / Math.max(d.width, d.height))));
  const info = {
    format: FORMAT,
    version: d.layers.some((l) => l.kind === "group") ? VERSION : VERSION_WITHOUT_GROUPS,
    width: d.width,
    height: d.height,
    active: d.layers.findIndex((l) => l.id === d.activeId),
    layers,
  };
  // PNG data is already compressed, so the archive only stores it.
  return zipSync(
    { "project.json": [strToU8(JSON.stringify(info)), { level: 6 }], ...files },
    { level: 0 },
  ) as Uint8Array<ArrayBuffer>;
}

// Files can be damaged or hand-made, so every value is checked before use.
type Json = Record<string, unknown>;
const obj = (v: unknown): Json =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {};
const num = (v: unknown, fallback: number, lo = -1e6, hi = 1e6) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
const str = (v: unknown, fallback: string) =>
  typeof v === "string" ? v.slice(0, 20_000) : fallback;
const oneOf = <T extends string>(v: unknown, all: readonly T[], fallback: T): T =>
  all.includes(v as T) ? (v as T) : fallback;
const color = (v: unknown, fallback: string) =>
  typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
const matrix = (v: unknown): Matrix =>
  Array.isArray(v) && v.length === 6 && v.every((n) => typeof n === "number" && Number.isFinite(n))
    ? (v as unknown as Matrix)
    : [1, 0, 0, 1, 0, 0];

export function readParams(type: AdjustmentType, raw: unknown): Params {
  const src = obj(raw),
    out: Params = {};
  for (const [k, d] of Object.entries(ADJUSTMENTS[type].defaults)) {
    const v = src[k];
    if (typeof d === "number") out[k] = num(v, d);
    else if (typeof d === "boolean") out[k] = typeof v === "boolean" ? v : d;
    else if (typeof d === "string") out[k] = color(v, d);
    else {
      const pts = Array.isArray(v)
        ? v.filter(
            (p) =>
              Array.isArray(p) &&
              p.length === 2 &&
              p.every((n) => typeof n === "number" && n >= 0 && n <= 1),
          )
        : [];
      out[k] = pts.length ? pts.slice(0, 64) : d;
    }
  }
  return out;
}

function readStyle(raw: unknown): LayerStyle {
  const s = obj(raw),
    out: LayerStyle = {},
    unit = (v: unknown) => num(v, 1, 0, 1);
  if (s.shadow) {
    const x = obj(s.shadow);
    out.shadow = {
      color: color(x.color, "#000000"),
      opacity: unit(x.opacity),
      angle: num(x.angle, 45),
      distance: num(x.distance, 0, 0, 2000),
      blur: num(x.blur, 0, 0, 2000),
    };
  }
  if (s.glow) {
    const x = obj(s.glow);
    out.glow = {
      color: color(x.color, "#ffffff"),
      opacity: unit(x.opacity),
      blur: num(x.blur, 0, 0, 2000),
    };
  }
  if (s.outline) {
    const x = obj(s.outline);
    out.outline = {
      color: color(x.color, "#000000"),
      opacity: unit(x.opacity),
      width: num(x.width, 0, 0, 500),
    };
  }
  if (s.overlay) {
    const x = obj(s.overlay);
    out.overlay = { color: color(x.color, "#000000"), opacity: unit(x.opacity) };
  }
  return out;
}
function readText(raw: unknown): TextProps {
  const t = obj(raw);
  return {
    text: str(t.text, ""),
    font: str(t.font, "Sans serif").slice(0, 100),
    size: num(t.size, 72, 1, 5000),
    color: color(t.color, "#000000"),
    bold: t.bold === true,
    italic: t.italic === true,
    align: oneOf(t.align, ["left", "center", "right"], "left"),
    lineHeight: num(t.lineHeight, 1.2, 0.1, 10),
    spacing: num(t.spacing, 0, -500, 500),
  };
}
function readShape(raw: unknown): ShapeProps {
  const s = obj(raw);
  return {
    shape: oneOf(s.shape, ["rect", "ellipse", "polygon", "star", "line"], "rect"),
    w: num(s.w, 100),
    h: num(s.h, 100),
    fill: s.fill === null ? null : color(s.fill, "#000000"),
    stroke: s.stroke === null ? null : color(s.stroke, "#000000"),
    strokeWidth: num(s.strokeWidth, 0, 0, 2000),
    radius: num(s.radius, 0, 0, 1e5),
    sides: num(s.sides, 5, 3, 100),
  };
}

export async function decodeProject(bytes: Uint8Array): Promise<DocState> {
  let files: Record<string, Uint8Array>, info: Json;
  try {
    files = unzipSync(bytes);
    info = obj(JSON.parse(strFromU8(files["project.json"])));
  } catch {
    throw new Error("This project file is damaged or is not a WillaShop project.");
  }
  if (info.format !== FORMAT) throw new Error("This is not a WillaShop project.");
  if (num(info.version, 0) > VERSION)
    throw new Error(
      "This project was made with a newer version of WillaShop. Update the app to open it.",
    );
  const width = Math.round(num(info.width, 0)),
    height = Math.round(num(info.height, 0)),
    problem = sizeProblem(width, height);
  if (problem) throw new Error(problem);
  const picture = async (name: string): Promise<Canvas> => {
    if (!files[name]) throw new Error("This project file is missing some of its images.");
    return decodeImage(new Blob([files[name] as Uint8Array<ArrayBuffer>], { type: "image/png" }));
  };
  const raw = Array.isArray(info.layers) ? info.layers.map(obj) : [];
  const read = await Promise.all(
    raw.map(async (l, i): Promise<Layer> => {
      const m = obj(l.mask);
      const base = {
        ...layerBase(str(l.name, `Layer ${i + 1}`)),
        visible: l.visible !== false,
        opacity: num(l.opacity, 1, 0, 1),
        blend: oneOf<BlendMode>(
          l.blend,
          BLEND_MODES.map((b) => b[0]),
          "normal",
        ),
        locked: l.locked === true,
        lockAlpha: l.lockAlpha === true,
        clipped: l.clipped === true,
        style: readStyle(l.style),
        mask: l.mask
          ? {
              canvas: await picture(`masks/${i}.png`),
              matrix: matrix(m.matrix),
              enabled: m.enabled !== false,
              hideOutside: m.hideOutside === true,
            }
          : null,
      };
      if (l.kind === "text")
        return { ...base, kind: "text", text: readText(l.text), matrix: matrix(l.matrix) };
      if (l.kind === "shape")
        return { ...base, kind: "shape", shape: readShape(l.shape), matrix: matrix(l.matrix) };
      if (l.kind === "adjustment") {
        const adjustment = oneOf(
          l.adjustment,
          Object.keys(ADJUSTMENTS) as AdjustmentType[],
          "light",
        );
        return {
          ...base,
          kind: "adjustment",
          adjustment,
          params: readParams(adjustment, l.params),
        };
      }
      if (l.kind === "group") return { ...base, kind: "group", through: l.through === true };
      return {
        ...base,
        kind: "raster",
        canvas: await picture(`layers/${i}.png`),
        matrix: matrix(l.matrix),
      };
    }),
  );
  const active = read[num(info.active, 0)] ?? read[read.length - 1];
  // A group always comes after its contents, which also rules out loops.
  const parentOf = (place: unknown, i: number) => {
    const up = typeof place === "number" && place > i ? read[place] : undefined;
    return up?.kind === "group" ? up.id : null;
  };
  const layers = toList(toTree(read.map((l, i) => ({ ...l, parent: parentOf(raw[i].parent, i) }))));
  if (!layers.length) {
    const canvas = createCanvas(width, height);
    ctxOf(canvas);
    layers.push({ ...layerBase("Layer 1"), kind: "raster", canvas, matrix: [1, 0, 0, 1, 0, 0] });
  }
  return {
    width,
    height,
    layers,
    activeId: (active ?? layers[0]).id,
    selection: null,
  };
}

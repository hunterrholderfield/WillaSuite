/**
 * Colors in SVG drawings. A flat color that is the plain RGB of a CMYK swatch stands for that
 * swatch: it looks like it on screen and prints with its inks.
 */
import type { Asset, Doc } from "../model/types";
import type { Flat } from "./flats";
import type { Profile } from "./icc";
import { drawingSwatches, hex, inksOf, screenRgb } from "./manage";
import { convertDrawing } from "./photo";

type Rgb = [number, number, number];

/* ---------- finding colors in the source ---------- */

let pen: OffscreenCanvasRenderingContext2D | null | undefined;
/** Colors by name, or in one of the newer ways to write them. The browser knows them all. */
const lookUp = (s: string): string | null => {
  if (/^(none|inherit|currentcolor|transparent)$/i.test(s)) return null;
  if (/^black$/i.test(s)) return "#000000";
  if (/^white$/i.test(s)) return "#ffffff";
  pen ??=
    typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(1, 1).getContext("2d");
  if (!pen) return null;
  pen.fillStyle = "#010203";
  pen.fillStyle = s;
  const found = pen.fillStyle;
  return found === "#010203" ? null : found;
};
/** The color, and what has to follow it to keep its transparency. */
const readColor = (s: string): { rgb: Rgb; alpha: string } | null => {
  let digits = /^#([0-9a-f]+)$/i.exec(s)?.[1];
  if (digits) {
    if (digits.length < 5) digits = digits.replace(/./g, "$&$&");
    if (digits.length !== 6 && digits.length !== 8) return null;
    const n = Number.parseInt(digits.slice(0, 6), 16);
    return { rgb: [n >> 16, (n >> 8) & 255, n & 255], alpha: digits.slice(6) };
  }
  const parts = /^rgba?\(([^)]*)\)$/i.exec(s)?.[1].match(/[\d.]+%?/g);
  if (parts) {
    if (parts.length < 3) return null;
    const value = (v: string, whole: number) =>
      Math.round(
        Math.min(
          255,
          v.endsWith("%")
            ? (Number.parseFloat(v) * 255) / 100
            : (Number.parseFloat(v) * 255) / whole,
        ),
      );
    const alpha = parts[3] ? value(parts[3], 1) : 255;
    return {
      rgb: parts.slice(0, 3).map((v) => value(v, 255)) as Rgb,
      alpha: alpha < 255 ? alpha.toString(16).padStart(2, "0") : "",
    };
  }
  const found = lookUp(s);
  return found ? readColor(found) : null;
};

const PROPERTY = "fill|stroke|stop-color|flood-color|lighting-color|color",
  COLOR = String.raw`#[0-9a-f]{3,8}|[a-z]{3,20}(?:\([^()]*\))?`;
// Only inside tags and style sheets, so that text, names and links that look like colors stay.
const PLACES =
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|(<style\b[^>]*>)([\s\S]*?)(?=<\/style)|<[a-z](?:"[^"]*"|'[^']*'|[^>"'])*>/gi,
  // A whole attribute at a time, so that nothing inside the text of another one is found.
  ATTRIBUTE = /(\s)([\w:.-]+)(\s*=\s*)("[^"]*"|'[^']*')/g,
  IS_PROPERTY = new RegExp(`^(?:${PROPERTY})$`, "i"),
  RULE = new RegExp(
    String.raw`(?<![\w-])((?:${PROPERTY}|--[\w-]+)\s*:\s*)(${COLOR})(?=\s*(?:[;}!]|$))`,
    "gi",
  );

/** Puts each color through `change`. The source stays as it is where that gives null. */
const mapColors = (svg: string, change: (rgb: Rgb) => Rgb | null): string => {
  const color = (s: string) => {
    const c = readColor(s.trim()),
      to = c && change(c.rgb);
    return to ? hex(to) + c.alpha : s;
  };
  const rules = (css: string) => css.replace(RULE, (_, start, value) => start + color(value));
  return svg.replace(PLACES, (all, open?: string, css?: string) => {
    if (open) return open + rules(css ?? "");
    if (all.startsWith("<!")) return all;
    return all.replace(ATTRIBUTE, (same, space, name, equals, quoted) => {
      const value = quoted.slice(1, -1);
      if (IS_PROPERTY.test(name))
        return space + name + equals + quoted[0] + color(value) + quoted[0];
      if (name === "style") return space + name + equals + quoted[0] + rules(value) + quoted[0];
      return same;
    });
  });
};

const sourceOf = ({ data }: Asset): string => {
  const comma = data.indexOf(","),
    body = data.slice(comma + 1);
  if (!/;base64$/i.test(data.slice(0, comma))) return decodeURIComponent(body);
  const bytes = Uint8Array.from(atob(body.replace(/\s/g, "")), (c) => c.charCodeAt(0));
  const start = String.fromCharCode(...bytes.subarray(0, 200)),
    label = /^<\?xml[^>]*encoding\s*=\s*["']([\w-]+)/.exec(start)?.[1];
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
};

/* ---------- on screen ---------- */

/** The source of a drawing in the colors it has on screen, or as printed with `proof`. */
export const recolorSvg = (doc: Doc, svg: string, proof = false): string => {
  const swatches = drawingSwatches(doc);
  const change = (rgb: Rgb): Rgb | null => {
    const swatch = swatches.get(hex(rgb));
    if (!swatch && !proof) return null;
    const [r, g, b] = rgb;
    const to = screenRgb(doc, swatch?.color ?? { space: "rgb", r, g, b }, 100, { proof });
    return to.every((v, i) => v === rgb[i]) ? null : to;
  };
  let out = mapColors(svg, change);
  // Shapes without a fill are black, which nothing in the source says.
  const black = change([0, 0, 0]);
  if (black)
    out = out.replace(/<svg\b(?:"[^"]*"|'[^']*'|[^>"'])*>/i, (tag) => {
      const add = ["fill", "color"]
        .filter((name) => !new RegExp(`\\s${name}\\s*=`, "i").test(tag))
        .map((name) => ` ${name}="${hex(black)}"`);
      return tag.replace(/^<svg/i, (start) => start + add.join(""));
    });
  return out;
};
/** The same as a data: URL. Use this wherever a drawing is shown or exported in RGB. */
export const drawingSource = (doc: Doc, asset: Asset, proof = false): string => {
  let svg: string;
  try {
    svg = sourceOf(asset);
  } catch {
    return asset.data;
  }
  const out = recolorSvg(doc, svg, proof);
  return out === svg
    ? asset.data
    : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(out.replace(/^(<\?xml[^>]*?)\s+encoding\s*=\s*["'][^"']*["']/, "$1"))}`;
};

/* ---------- in print ---------- */

/** The colors a drawing is made with and their inks. */
const flatsOf = (doc: Doc, profile: Profile, svg: string): Flat[] => {
  const swatches = drawingSwatches(doc),
    found = new Map<string, Flat>();
  const add = (rgb: Rgb) => {
    const key = hex(rgb);
    if (found.has(key)) return null;
    const swatch = swatches.get(key),
      [r, g, b] = rgb;
    found.set(key, {
      rgb,
      inks: inksOf(doc, swatch?.color ?? { space: "rgb", r, g, b }, 100, profile).map(
        (v) => (v * 255) / 100,
      ),
      own: !!swatch || key === "#000000",
    });
    return null;
  };
  add([0, 0, 0]);
  mapColors(svg, add);
  return [...found.values()];
};
/**
 * Inks for a drawing, four bytes a pixel, 255 for full ink. `rgba` is `asset` drawn as it is, not
 * the recolored one from `drawingSource`. It is only read. Transparent pixels get the inks of the
 * closest visible ones, so that no fringe shows when the PDF is scaled.
 */
export const drawingInks = async (
  doc: Doc,
  profile: Profile,
  rgba: Uint8ClampedArray<ArrayBuffer>,
  w: number,
  h: number,
  asset: Asset,
): Promise<Uint8Array<ArrayBuffer>> => {
  let svg = "";
  try {
    svg = sourceOf(asset);
  } catch {
    // Without its source every color goes through the profile.
  }
  return convertDrawing(profile, {
    kind: "drawing",
    rgba,
    w,
    h,
    flats: flatsOf(doc, profile, svg),
    mixed: !svg || /<(?:[\w-]+:)?(?:image|feImage|foreignObject)\b/i.test(svg),
  });
};

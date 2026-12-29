/** Text as glyphs of a font file, for the PDF export. */
import { invoke } from "@tauri-apps/api/core";
import { create, type Font } from "fontkit";
import { fontStack, layoutText } from "../model/geometry";
import type { TextNode } from "../model/types";
import { isDesktop } from "./files";
import { canEmbed, type Face, tablesOf } from "./pdfFonts";

export interface PlacedGlyph {
  id: number;
  /** Left end of the baseline, in the text's own space with y going down. */
  x: number;
  y: number;
  /** What it stands for, for copying text out of the PDF. Empty for later glyphs of a cluster. */
  text: string;
}
export interface SetText {
  face: Face;
  size: number;
  lines: PlacedGlyph[][];
}

export interface FontFile {
  bytes: Uint8Array;
  /** Picks one font out of a collection file. */
  postscript: string;
  /** What the font itself is, which can differ from what was asked. */
  weight: number;
  italic: boolean;
}
/** How installed fonts are read. Tests replace this to read from disk. */
export const fontFiles = {
  read: async (family: string, weight: number, italic: boolean): Promise<FontFile | null> => {
    if (!isDesktop) return null;
    const found = await invoke<(Omit<FontFile, "bytes"> & { id: number }) | null>("find_font", {
      family,
      weight,
      italic,
    });
    if (!found) return null;
    const bytes = await invoke<ArrayBuffer>("read_font", { id: found.id });
    return { ...found, bytes: new Uint8Array(bytes) };
  },
};

/* ---------- faces ---------- */

/** From this weight on, browsers thicken a font that is lighter. */
const BOLD = 600;

/** The cut of a variable font that was asked for, or null when it can't be known. */
const vary = (font: Font, weight: number, italic: boolean, isItalic: boolean) => {
  const { wght, ital, slnt, opsz } = font.variationAxes;
  // These outlines follow the size on the screen, which changes with the zoom.
  if (opsz && opsz.min < opsz.max) return null;
  const settings: Record<string, number> = {};
  if (wght) settings.wght = Math.min(wght.max, Math.max(wght.min, weight));
  if (italic && !isItalic) {
    if (ital?.max === 1) settings.ital = 1;
    else if (slnt && slnt.min < 0) settings.slnt = Math.max(slnt.min, -14);
  }
  return settings;
};

const load = async (family: string, weight: number, italic: boolean): Promise<Face | null> => {
  const file = await fontFiles.read(family, weight, italic);
  if (!file) return null;
  // Only a collection needs the name. In a single font, fontkit takes it for a variation.
  const many = new TextDecoder().decode(file.bytes.subarray(0, 4)) === "ttcf";
  let font = create(file.bytes, many ? file.postscript : undefined) as Font | null;
  if (!font?.unitsPerEm) return null;
  const tables = tablesOf(font);
  // Glyphs with colors of their own are more than outlines.
  if (["sbix", "COLR", "CBDT", "SVG "].some((t) => t in tables)) return null;

  const settings = vary(font, weight, italic, file.italic);
  if (!settings) return null;
  const has = {
    weight: settings.wght ?? file.weight,
    italic: file.italic || "ital" in settings || "slnt" in settings,
  };
  if ((weight >= BOLD && has.weight < BOLD) || (italic && !has.italic)) return null;

  const axes = font.variationAxes;
  const varied = Object.entries(settings).some(([tag, v]) => v !== axes[tag]?.default);
  const name = font.postscriptName ?? file.postscript;
  // A subset always gets the outlines of the default cut, so others can't be embedded.
  const embed = !varied && canEmbed(font);
  if (varied) font = font.getVariation(settings);
  const face: Face = {
    id: [family, name, ...(varied ? Object.entries(settings).flat() : [])].join("/"),
    family,
    ...has,
    font,
    unitsPerEm: font.unitsPerEm,
    embed,
  };
  return isOnCanvas(face, weight, italic) ? face : null;
};

const faces = new Map<string, Promise<Face | null>>();
const faceFor = (family: string, weight: number, italic: boolean) => {
  const key = `${family}/${weight}/${italic}`;
  let face = faces.get(key);
  if (!face) {
    face = load(family, weight, italic).catch(() => null);
    faces.set(key, face);
    // A font that is missing now may be there at the next export.
    void face.then((f) => f ?? faces.delete(key));
  }
  return face;
};

/* ---------- shaping ---------- */

interface Glyph {
  id: number;
  /** In ems, from the start of the line, with y going up. */
  x: number;
  y: number;
  text: string;
}

// Scripts where a letter looks the same wherever it stands, so fontkit and browsers agree.
const PLAIN =
  /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Armenian}\p{Script=Georgian}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Common}]*$/u;
// Accents that have no joined form, invisible characters, Hangul in parts, and emoji, which
// browsers take from another font.
const HARD =
  /[\p{M}\p{C}\p{Zl}\p{Zp}\p{Emoji_Presentation}\u1100-\u11ff\ua960-\ua97f\ud7b0-\ud7ff]/u;
const SCRIPTS = ["Latin", "Greek", "Cyrillic", "Armenian", "Georgian", "Hangul"].map(
  (s) => new RegExp(`\\p{Script=${s}}`, "u"),
);
const NEUTRAL = /\p{Script=Common}/u;

/** Browsers shape each script on its own, so there is no kerning from one to the next. */
const splitScripts = (text: string): string[] => {
  const runs: string[] = [];
  let last: number | null = null;
  for (const c of text) {
    const script: number | null = NEUTRAL.test(c) ? last : SCRIPTS.findIndex((s) => s.test(c));
    if (runs.length && (last === null || script === last)) runs[runs.length - 1] += c;
    else runs.push(c);
    last = script;
  }
  return runs;
};

/** The glyphs of a line and its width in ems, or null when the font can't show all of it. */
const shape = (face: Face, text: string, tracking: number) => {
  const { font, unitsPerEm: em } = face;
  for (const c of text) if (!font.hasGlyphForCodePoint(c.codePointAt(0)!)) return null;
  const out: Glyph[] = [];
  let x = 0;
  for (const run of splitScripts(text)) {
    // Browsers leave these out when letters are spaced.
    const off = { liga: false, clig: false, calt: false };
    const { glyphs, positions } = font.layout(run, tracking ? off : undefined);
    let at = 0;
    for (const [i, g] of glyphs.entries()) {
      if (!g.id) return null;
      const part = String.fromCodePoint(...g.codePoints);
      // Anything else means that fontkit moved or changed characters.
      if (!run.startsWith(part, at)) return null;
      at += part.length;
      const p = positions[i];
      // Spacing goes after a cluster, so not between its glyphs.
      if (!part && tracking) return null;
      out.push({ id: g.id, x: x + p.xOffset / em, y: p.yOffset / em, text: part });
      x += p.xAdvance / em + tracking;
    }
    if (at !== run.length) return null;
  }
  return { glyphs: out, w: x };
};

/* ---------- comparing with the canvas ---------- */

let ctx: CanvasRenderingContext2D | null | undefined;
const context = () => {
  if (ctx === undefined)
    ctx = /jsdom/i.test(navigator.userAgent)
      ? null
      : document.createElement("canvas").getContext("2d");
  return ctx;
};

/** Whether the canvas gives the text the same width, so that it uses the same font. */
const agrees = (face: Face, text: string, font: string, size: number) => {
  const c = context();
  if (!c || !text) return true;
  c.font = font;
  const want = c.measureText(text).width,
    have = shape(face, text, 0);
  return !!have && Math.abs(have.w * size - want) <= want * 0.01;
};
const cssFont = (family: string, weight: number, italic: boolean, size: number) =>
  `${italic ? "italic " : ""}${weight} ${size}px ${fontStack(family)}`;

/** A short text can have the same width in two fonts, so this compares characters one by one. */
const isOnCanvas = (face: Face, weight: number, italic: boolean) =>
  [..."HamburgefonstivWMIQ0148&.-"]
    .filter((c) => face.font.hasGlyphForCodePoint(c.codePointAt(0)!))
    .every((c) => agrees(face, c, cssFont(face.family, weight, italic, 1000), 1000));

/* ---------- setting ---------- */

/** What the SVG export writes for a line. Accents join their letter, as in browsers. */
const clean = (line: string) =>
  line
    .replace(/[\t\r]/g, " ")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point.
    .replace(/[\u0000-\u001f]/g, "")
    .normalize("NFC");

/** Null when the text can't be set just as it looks on the canvas. */
export const setText = async (n: TextNode): Promise<SetText | null> => {
  const { lines, baseline, step } = layoutText(n),
    texts = lines.map(clean);
  if (texts.some((t) => !PLAIN.test(t) || HARD.test(t))) return null;
  const face = await faceFor(n.font, n.weight, n.italic);
  if (!face) return null;
  try {
    const out: PlacedGlyph[][] = [];
    for (const [i, text] of texts.entries()) {
      if (!agrees(face, text, cssFont(n.font, n.weight, n.italic, n.size), n.size)) return null;
      const line = shape(face, text, n.tracking / n.size);
      if (!line) return null;
      // The width counts the space after the last letter too.
      const start = { left: 0, center: -line.w / 2, right: -line.w }[n.align];
      out.push(
        line.glyphs.map((g) => ({
          id: g.id,
          x: (start + g.x) * n.size,
          y: baseline + i * step - g.y * n.size,
          text: g.text,
        })),
      );
    }
    return { face, size: n.size, lines: out };
  } catch {
    // A damaged table in the font must not stop the export.
    return null;
  }
};

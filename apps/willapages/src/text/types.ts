import type { Id, Paint, Rect } from "../model/types";

/** One font file that is loaded. */
export interface Face {
  /** Same for the same file, so it can key a cache. */
  id: string;
  family: string;
  weight: number;
  italic: boolean;
  /** Parsed by fontkit. Glyph outlines and subsetting come from here. */
  font: FontkitFont;
  unitsPerEm: number;
}
/** The parts of a fontkit font that WillaPages uses. */
export interface FontkitFont {
  postscriptName: string;
  familyName: string;
  unitsPerEm: number;
  ascent: number;
  descent: number;
  capHeight: number;
  xHeight: number;
  italicAngle: number;
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
  hasGlyphForCodePoint(code: number): boolean;
  layout(
    text: string,
    features?: Record<string, boolean>,
  ): { glyphs: FontkitGlyph[]; positions: FontkitPosition[] };
  getGlyph(id: number): FontkitGlyph;
  createSubset(): { includeGlyph(glyph: number): number; encode(): Uint8Array };
}
export interface FontkitGlyph {
  id: number;
  advanceWidth: number;
  codePoints: number[];
  /** `toSVG()` gives path data in font units, y up. */
  path: { toSVG(): string };
}
export interface FontkitPosition {
  xAdvance: number;
  yAdvance: number;
  xOffset: number;
  yOffset: number;
}

export interface PlacedGlyph {
  /** Glyph id in the face. */
  id: number;
  /** Left end of the baseline, in the coordinates of the item before turning. */
  x: number;
  y: number;
  /** What it stands for, for copying text out of a PDF. Empty for the later glyphs of a cluster. */
  text: string;
}
/** Glyphs in a row that share a font, size and color. */
export interface GlyphRun {
  face: Face;
  size: number;
  paint: Paint;
  glyphs: PlacedGlyph[];
}
/** Underlines, strikethroughs and paragraph rules. */
export interface TextRule extends Rect {
  paint: Paint;
}
export interface LinkArea extends Rect {
  url: string;
}
export interface Line {
  /** Range in the story. `end` does not count the paragraph end or a space that hangs at the end. */
  start: number;
  end: number;
  /** Where the next line starts. */
  next: number;
  para: number;
  /** Baseline, in item coordinates. */
  y: number;
  /** Extent of the caret and of the selection highlight. */
  top: number;
  bottom: number;
  /** Caret positions: `xs[i]` is the left of the character at `start + i`, and the last is the end. */
  xs: number[];
  runs: GlyphRun[];
  /** Index of the column in the frame. */
  column: number;
  /** Left end and width of the space the line was given, whether it fills it or not. */
  x: number;
  w: number;
}
export interface FrameLayout {
  /** The container key: an item id, or "<table>/<row>/<column>". */
  key: string;
  lines: Line[];
  rules: TextRule[];
  links: LinkArea[];
  /** Height the text takes, including insets. */
  height: number;
  /** The columns, without the insets around them. */
  columns: Rect[];
}
export interface StoryLayout {
  story: Id;
  frames: FrameLayout[];
  /** Where text that does not fit begins, or null when everything fits. */
  overset: number | null;
  /** Families that were asked for but are not available, shown in another font. */
  missing: string[];
}

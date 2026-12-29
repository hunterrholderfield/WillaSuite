/** Measures a paragraph: which glyphs its words need, and where its lines may end. */

import { paraText } from "../model/story";
import { charProps, leadingOf, paraProps } from "../model/style";
import type { CharProps, Doc, Para, ParaProps } from "../model/types";
import { CH } from "../model/types";
import { FALLBACK, faceFor, faceWith, hasFamily, textRev, wantLanguage } from "./fonts";
import { divide } from "./hyphenate";
import { hasGlyph, metrics, shape } from "./shape";
import type { Face } from "./types";

/** How a run of text looks, with everything worked out. */
export interface Look {
  c: CharProps;
  face: Face;
  size: number;
  /** Points above the baseline. */
  shift: number;
  /** Points added after each character. */
  track: number;
  ligatures: boolean;
  leading: number;
  asc: number;
  desc: number;
}
/** Neighbouring characters of one kind. Only `ink` and `label` have glyphs. */
export interface Piece {
  kind: "ink" | "label" | "space" | "fixed" | "none" | "tab" | "stop";
  s: number;
  e: number;
  look: Look;
  face: Face;
  size: number;
  /** What is drawn, which differs from the story for capitals and page numbers. */
  text: string;
  /** Points, before any justification. */
  w: number;
}
/** A place where a line may end. */
export interface Break {
  /** The line shows characters up to here. */
  end: number;
  /** Without spaces that hang over the end of a paragraph. */
  trim: number;
  next: number;
  /** Width of the hyphen that is added, or 0. */
  hyphen: number;
  penalty: number;
}
export interface Prep {
  n: number;
  text: string;
  props: ParaProps;
  looks: Look[];
  lookAt: Uint16Array;
  pieces: Piece[];
  /** Totals of all characters before a place: width, and how far spaces may grow and shrink. */
  w: Float64Array;
  grow: Float64Array;
  shrink: Float64Array;
  breaks: Break[];
  /** Places of characters that force a new line, column or frame. */
  stops: number[];
  tabs: boolean;
  /** Has page numbers, so the result depends on the page. */
  paged: boolean;
  /** Finished work, see breaks.ts and compose.ts. */
  fits: Map<string, unknown>;
  composed: Map<string, unknown>;
}

const SPACES: Record<string, number> = {
  "\u2000": 0.5,
  "\u2001": 1,
  "\u2002": 0.5,
  "\u2003": 1,
  "\u2004": 1 / 3,
  "\u2005": 0.25,
  "\u2006": 1 / 6,
  "\u2007": 0.5,
  "\u2008": 0.25,
  "\u2009": 0.2,
  "\u200A": 0.1,
  "\u202F": 0.2,
  "\u205F": 0.22,
  "\u3000": 1,
};
/** Characters without a width or a glyph, such as soft hyphens, joiners and control codes. */
const invisible = (c: number) =>
  c < 0x20 ||
  c === 0x7f ||
  c === 0xad ||
  (c >= 0x200b && c <= 0x200f) ||
  (c >= 0x2060 && c <= 0x2064) ||
  (c >= 0xfe00 && c <= 0xfe0f) ||
  c === 0xfeff;
const LETTERS = /[\p{L}\p{M}]+/gu;
const CJK = /[\u2E80-\u2FFF\u3041-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
const SMALL = 0.78;
const MINI = 0.6;

const upper = (face: Face, ch: string) => {
  if (ch === "ß") return hasGlyph(face, 0x1e9e) ? "ẞ" : ch;
  const up = ch.toUpperCase();
  return up.length === ch.length ? up : ch;
};

const lookOf = (c: CharProps): Look | null => {
  const face = faceFor(c.family, c.weight, c.italic);
  if (!face) return null;
  const size = Math.max(0.1, c.size || 0.1),
    m = metrics(face);
  const mini = c.position !== "normal";
  const drawn = mini ? size * MINI : size;
  return {
    c,
    face,
    size: drawn,
    shift:
      c.shift + (c.position === "super" ? size * 0.34 : c.position === "sub" ? -size * 0.14 : 0),
    track: (c.tracking / 1000) * drawn,
    ligatures: c.ligatures && Math.abs(c.tracking) < 1,
    leading: Math.max(0.1, leadingOf(c) || 0.1),
    asc: m.asc * size,
    desc: m.desc * size,
  };
};

const measure = (doc: Doc, p: Para, page: string, pages: string): Prep | null => {
  const props = paraProps(doc, p),
    text = paraText(p),
    n = text.length;
  const looks: Look[] = [];
  const lookAt = new Uint16Array(n + 1);
  let at = 0;
  for (const run of p.runs) {
    const look = lookOf(charProps(doc, p, run));
    if (!look) return null;
    looks.push(look);
    lookAt.fill(looks.length - 1, at, at + run.text.length);
    at += run.text.length;
  }
  lookAt[n] = n ? lookAt[n - 1] : 0;

  const pieces: Piece[] = [];
  const stops: number[] = [];
  let paged = false,
    tabs = false;
  for (let i = 0; i < n; ) {
    const code = text.codePointAt(i) as number,
      ch = String.fromCodePoint(code),
      len = ch.length,
      look = looks[lookAt[i]];
    let kind: Piece["kind"] = "ink",
      face = look.face,
      size = look.size,
      show = ch;
    if (ch === " " || ch === "\u00A0") kind = "space";
    else if (ch === "\t") {
      kind = "tab";
      tabs = true;
    } else if (ch === CH.line || ch === CH.column || ch === CH.frame) {
      kind = "stop";
      stops.push(i);
    } else if (ch === CH.pageNumber || ch === CH.pageCount) {
      kind = "label";
      paged = true;
      show = ch === CH.pageNumber ? page : pages;
      if (look.c.caps !== "none") show = show.toUpperCase();
    } else if (ch in SPACES) kind = "fixed";
    else if (invisible(code)) kind = "none";
    else {
      if (look.c.caps !== "none") {
        const up = upper(face, ch);
        if (up !== ch) {
          show = up;
          if (look.c.caps === "small") size *= SMALL;
        }
      }
      if (!hasGlyph(face, show.codePointAt(0) as number))
        face = faceWith(show.codePointAt(0) as number, face) ?? face;
    }
    const last = pieces[pieces.length - 1];
    if (
      last &&
      last.e === i &&
      last.kind === kind &&
      last.face === face &&
      last.size === size &&
      (last.look === look ||
        // A change of color alone must not disturb kerning.
        (last.look.shift === look.shift &&
          last.look.track === look.track &&
          last.look.ligatures === look.ligatures)) &&
      (kind === "ink" || (kind === "none" && last.look === look))
    ) {
      last.e += len;
      last.text += show;
    } else pieces.push({ kind, s: i, e: i + len, look, face, size, text: show, w: 0 });
    i += len;
  }

  const w = new Float64Array(n + 1),
    grow = new Float64Array(n + 1),
    shrink = new Float64Array(n + 1);
  for (const q of pieces) {
    const { s, e, size, look } = q;
    const n0 = w[s];
    let more = 0;
    if (q.kind === "ink") {
      const { xs } = shape(q.face, q.text, look.ligatures);
      for (let i = s; i < e; i++) w[i + 1] = n0 + xs[i + 1 - s] * size + (i + 1 - s) * look.track;
    } else {
      if (q.kind === "label")
        more = shape(q.face, q.text, false).w * size + q.text.length * look.track;
      if (q.kind === "space") more = shape(q.face, " ", false).w * size + look.track;
      if (q.kind === "fixed")
        more =
          (q.text === "\u2007" ? shape(q.face, "0", false).w : SPACES[q.text]) * size + look.track;
      for (let i = s; i < e; i++) w[i + 1] = n0 + more;
    }
    const gap = q.kind === "space" ? Math.max(more, size * 0.1) : 0;
    for (let i = s; i < e; i++) {
      grow[i + 1] = grow[i] + gap * 0.6;
      shrink[i + 1] = shrink[i] + gap * 0.25;
    }
    q.w = w[e] - n0;
  }

  return {
    n,
    text,
    props,
    looks,
    lookAt,
    pieces,
    w,
    grow,
    shrink,
    breaks: findBreaks(text, props, looks, lookAt, doc.setup.language),
    stops,
    tabs,
    paged,
    fits: new Map(),
    composed: new Map(),
  };
};

const FORCED = `${CH.line}${CH.column}${CH.frame}`;
const findBreaks = (
  text: string,
  props: ParaProps,
  looks: Look[],
  lookAt: Uint16Array,
  language: string,
): Break[] => {
  const out: Break[] = [];
  const add = (end: number, next: number, penalty: number, hyphen = 0) =>
    out.push({ end, trim: end, next, hyphen, penalty });
  const hyphenAt = (i: number) => {
    const k = looks[lookAt[i]];
    return shape(k.face, "-", false).w * k.size + k.track;
  };
  const n = text.length;
  const word = (s: number, e: number) => {
    const t = text.slice(s, e);
    const first = out.length;
    const address = /:\/\/|@|^www\./.test(t);
    for (let i = s; i < e; i++) {
      const ch = text[i];
      if (ch === "\u00AD" && i > s && i + 1 < e) add(i + 1, i + 1, 40, hyphenAt(i));
      else if (ch === "\u200B") add(i + 1, i + 1, 0);
      else if (i > s && i + 1 < e) {
        const next = text[i + 1];
        if ((ch === "-" || ch === "\u2010") && !/[\d\s\-.,;:!?)\]]/.test(next))
          add(i + 1, i + 1, 30);
        else if ((ch === "\u2013" || ch === "\u2014") && !/[.,;:!?)\]\u201D\u2019]/.test(next))
          add(i + 1, i + 1, 20);
        else if (ch === "/" && next !== "/" && text[i - 1] !== "/")
          add(i + 1, i + 1, address ? 10 : 80);
        else if (address && /[.?&=_@]/.test(ch)) add(i + 1, i + 1, 40);
        else if (ch in SPACES && ch !== "\u202F" && ch !== "\u2007") add(i + 1, i + 1, 5);
      }
      if (i > s && CJK.test(ch) && !/[、。，．」』）]/.test(ch)) add(i, i, 0);
    }
    if (props.hyphenate && !address && e - s >= 5 && !t.includes("\u00AD"))
      for (const m of t.matchAll(LETTERS)) {
        // An abbreviation or code such as "B2B" or "HTML" is not divided.
        if (m[0].length < 5 || (m[0].length < 7 && m[0] === m[0].toUpperCase())) continue;
        for (const cut of divide(m[0], language)) {
          const at = s + m.index + cut;
          add(at, at, 50, hyphenAt(at));
        }
      }
    if (out.length > first + 1) {
      const part = out.splice(first).sort((a, b) => a.end - b.end);
      for (const b of part)
        if (out[out.length - 1]?.end !== b.end || out.length === first) out.push(b);
    }
  };
  let i = 0;
  while (i < n) {
    const ch = text[i];
    if (ch === " ") {
      let j = i;
      while (j < n && text[j] === " ") j++;
      if (j < n && i > 0 && !FORCED.includes(text[j]) && !FORCED.includes(text[i - 1]))
        add(i, j, 0);
      i = j;
    } else if (ch === "\t") {
      if (i > 0 && i + 1 < n && text[i - 1] !== "\t") add(i, i + 1, 0);
      i++;
    } else if (FORCED.includes(ch)) i++;
    else {
      let j = i;
      while (j < n && text[j] !== " " && text[j] !== "\t" && !FORCED.includes(text[j])) j++;
      word(i, j);
      i = j;
    }
  }
  return out;
};

interface Stored {
  styles: unknown;
  chars: unknown;
  language: string;
  rev: number;
  byPage: Map<string, Prep>;
}
const store = new WeakMap<Para, Stored>();
/** Null only before any font is loaded. */
export const prepare = (doc: Doc, p: Para, page: string, pages: string): Prep | null => {
  let s = store.get(p);
  if (
    !s ||
    s.styles !== doc.paraStyles ||
    s.chars !== doc.charStyles ||
    s.language !== doc.setup.language ||
    s.rev !== textRev()
  ) {
    s = {
      styles: doc.paraStyles,
      chars: doc.charStyles,
      language: doc.setup.language,
      rev: textRev(),
      byPage: new Map(),
    };
    store.set(p, s);
  }
  // A paragraph without page numbers is stored once, under an empty label.
  const hit = s.byPage.get("") ?? s.byPage.get(`${page}/${pages}`);
  if (hit) return hit;
  wantLanguage(doc.setup.language);
  const made = measure(doc, p, page, pages);
  if (!made) return null;
  if (s.byPage.size > 60) s.byPage.clear();
  s.byPage.set(made.paged ? `${page}/${pages}` : "", made);
  return made;
};

/** The look a bullet or number takes: that of the first character, without its decoration. */
export const markerLook = (p: Prep): Look => {
  const { c } = p.looks[p.lookAt[0]];
  return lookOf({ ...c, position: "normal", shift: 0, caps: "none" }) ?? p.looks[0];
};
export const missingOf = (p: Prep): string[] =>
  p.looks.filter((l) => l.c.family !== FALLBACK && !hasFamily(l.c.family)).map((l) => l.c.family);

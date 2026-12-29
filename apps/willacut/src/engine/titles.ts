import type { CaptionStyle, Sequence, TitleSpec } from "../core/types";

/** Changes when a web font arrives, because text drawn before that used a stand-in. */
let fontsLoaded = 0;
if (typeof document !== "undefined")
  document.fonts?.addEventListener("loadingdone", () => fontsLoaded++);

/** Identifies how a title looks right now. */
export const titleKey = (spec: TitleSpec) => `${fontsLoaded}${JSON.stringify(spec)}`;

const letters = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const split = (text: string) => Array.from(letters.segment(text), (s) => s.segment);

const context2d = (canvas: HTMLCanvasElement) => canvas.getContext("2d");
let ruler: CanvasRenderingContext2D | null = null;

export const fontOf = (spec: TitleSpec) =>
  `${spec.italic ? "italic " : ""}${spec.weight} ${spec.size}px "${spec.font}", sans-serif`;

interface Line {
  text: string;
  width: number;
}

interface Layout {
  lines: Line[];
  /** Of the text block and its box, without shadow or stroke. */
  width: number;
  height: number;
  /** From the top of a line to its baseline. */
  baseline: number;
}

const layouts = new Map<string, Layout>();

/**
 * Letter spacing is laid out here, letter by letter, because WebKit's canvas has no letterSpacing.
 * Measuring everything up to a letter keeps the font's own kerning.
 */
function lineWidth(ctx: CanvasRenderingContext2D, text: string, spacing: number): number {
  const width = ctx.measureText(text).width;
  return spacing && text ? width + spacing * (split(text).length - 1) : width;
}

export function layoutTitle(spec: TitleSpec): Layout {
  const key = titleKey(spec);
  const known = layouts.get(key);
  if (known) return known;
  ruler ??= context2d(document.createElement("canvas"));
  const texts = spec.text.split(/\r?\n/);
  let lines: Line[];
  let ascent = spec.size * 0.8;
  let descent = spec.size * 0.2;
  if (ruler) {
    ruler.font = fontOf(spec);
    const ctx = ruler;
    lines = texts.map((text) => ({ text, width: lineWidth(ctx, text, spec.letterSpacing) }));
    const m = ruler.measureText("x");
    ascent = m.fontBoundingBoxAscent || ascent;
    descent = m.fontBoundingBoxDescent || descent;
  } else lines = texts.map((text) => ({ text, width: text.length * spec.size * 0.5 }));
  const line = spec.size * spec.lineHeight;
  const around = spec.box ? spec.boxPadding * 2 : 0;
  const layout = {
    lines,
    // An empty title still needs something to grab.
    width: Math.max(spec.size / 2, ...lines.map((l) => l.width)) + around,
    height: line * lines.length + around,
    baseline: (line + ascent - descent) / 2,
  };
  if (layouts.size > 300) layouts.clear();
  layouts.set(key, layout);
  return layout;
}

/** Letters shown by the `type` motion are counted across lines. */
export const letterCount = (spec: TitleSpec) => split(spec.text.replace(/\r?\n/g, "")).length;

/**
 * Draws a title. `density` is canvas px per sequence px. Returns the drawn area in sequence px,
 * where 0, 0 is the middle of the title. It is larger than the title to hold shadow and stroke.
 */
export function drawTitle(
  canvas: HTMLCanvasElement,
  spec: TitleSpec,
  density: number,
  maxSize: number,
  visible = Number.POSITIVE_INFINITY,
): [x: number, y: number, width: number, height: number] {
  const { lines, width, height, baseline } = layoutTitle(spec);
  // Italic and brush letters reach outside their own box.
  const margin = Math.ceil(spec.size * (spec.shadow ? 0.5 : 0.35) + spec.strokeWidth);
  const w = width + margin * 2;
  const h = height + margin * 2;
  const d = Math.min(density, maxSize / w, maxSize / h);
  canvas.width = Math.max(1, Math.ceil(w * d));
  canvas.height = Math.max(1, Math.ceil(h * d));
  const ctx = context2d(canvas);
  if (!ctx) return [0, 0, 1, 1];
  const around = spec.box ? spec.boxPadding : 0;

  const box = () => {
    ctx.fillStyle = spec.boxColor;
    ctx.beginPath();
    ctx.roundRect(margin, margin, width, height, Math.min(spec.boxRadius, width / 2, height / 2));
    ctx.fill();
  };
  const text = () => {
    ctx.font = fontOf(spec);
    ctx.lineJoin = "round";
    ctx.lineWidth = spec.strokeWidth * 2;
    ctx.strokeStyle = spec.strokeColor;
    ctx.fillStyle = spec.color;
    const free = width - around * 2;
    const pieces: [string, number, number][] = [];
    let left = visible;
    lines.forEach((line, i) => {
      if (left <= 0) return;
      const gap = free - line.width;
      const x =
        margin + around + (spec.align === "left" ? 0 : spec.align === "right" ? gap : gap / 2);
      const y = margin + around + i * spec.size * spec.lineHeight + baseline;
      if (!spec.letterSpacing && left === Number.POSITIVE_INFINITY) {
        pieces.push([line.text, x, y]);
        return;
      }
      const parts = split(line.text);
      const shown = parts.slice(0, left);
      left -= parts.length;
      if (!spec.letterSpacing) pieces.push([shown.join(""), x, y]);
      else {
        let before = "";
        shown.forEach((letter, n) => {
          const end = ctx.measureText(before + letter).width;
          const start = end - ctx.measureText(letter).width;
          pieces.push([letter, x + start + n * spec.letterSpacing, y]);
          before += letter;
        });
      }
    });
    if (spec.strokeWidth > 0) for (const p of pieces) ctx.strokeText(...p);
    for (const p of pieces) ctx.fillText(...p);
  };

  ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  if (spec.shadow) {
    // Drawn outside the canvas, so that only the shadow lands on it. Shadow sizes ignore the
    // transform.
    ctx.save();
    ctx.translate(-w * 2, 0);
    ctx.shadowColor = "#00000099";
    ctx.shadowOffsetX = canvas.width * 2;
    ctx.shadowOffsetY = spec.size * 0.05 * d;
    ctx.shadowBlur = spec.size * 0.16 * d;
    (spec.box ? box : text)();
    ctx.restore();
  }
  if (spec.box) box();
  text();
  return [-w / 2, -h / 2, w, h];
}

/** How a title arrives or leaves at one moment. */
export interface Motion {
  x: number;
  y: number;
  scale: number;
  opacity: number;
  letters: number;
}

const REST: Motion = { x: 0, y: 0, scale: 1, opacity: 1, letters: Number.POSITIVE_INFINITY };

/** `t` and `length` in seconds. */
export function titleMotion(spec: TitleSpec, t: number, length: number): Motion {
  if (spec.motion === "none") return REST;
  const span = Math.min(0.5, length / 3);
  if (spec.motion === "type") {
    const count = letterCount(spec);
    const typing = Math.min(length * 0.5, Math.max(0.5, count * 0.045));
    return {
      ...REST,
      letters: t >= typing ? REST.letters : Math.ceil((t / typing) * count),
      opacity: Math.min(1, Math.max(0, (length - t) / (span / 2))),
    };
  }
  const arrived = Math.min(1, Math.max(0, t / span));
  const left = Math.min(1, Math.max(0, (length - t) / span));
  const k = Math.min(arrived, left);
  if (k >= 1) return REST;
  const leaving = left < arrived;
  const away = (1 - k) ** 3;
  const at = { ...REST, opacity: 1 - (1 - k) ** 2 };
  if (spec.motion === "rise") at.y = (leaving ? -1 : 1) * away * spec.size * 0.6;
  else if (spec.motion === "slide") at.x = (leaving ? 1 : -1) * away * spec.size * 2;
  else if (spec.motion === "pop") {
    // Goes a little past full size and settles.
    const back = k - 1;
    at.scale = 0.6 + 0.4 * (1 + 2.7 * back ** 3 + 1.7 * back ** 2);
    at.opacity = Math.min(1, k * 2.5);
  }
  return at;
}

/** Captions are titles with a box, wrapped to the picture. */
export function captionTitle(text: string, style: CaptionStyle, width: number): TitleSpec {
  const spec: TitleSpec = {
    text,
    font: style.font,
    weight: 600,
    italic: false,
    size: style.size,
    lineHeight: 1.25,
    letterSpacing: 0,
    align: "center",
    color: style.color,
    strokeColor: "#000000",
    strokeWidth: 0,
    shadow: false,
    box: true,
    boxColor: style.background,
    boxPadding: style.size * 0.22,
    boxRadius: style.size * 0.14,
    motion: "none",
  };
  const most = width * 0.86 - spec.boxPadding * 2;
  const wide = (line: string) => layoutTitle({ ...spec, box: false, text: line }).width > most;
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    if (!wide(paragraph)) {
      lines.push(paragraph);
      continue;
    }
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && wide(next)) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return { ...spec, text: lines.join("\n") };
}

/** Web fonts load on first use, so call this before drawing titles that must be right. */
export async function loadFonts(seq: Sequence): Promise<void> {
  if (!document.fonts) return;
  const wanted = new Map<string, string>();
  const want = (spec: TitleSpec) => {
    const font = fontOf({ ...spec, size: 40 });
    wanted.set(font, (wanted.get(font) ?? "") + spec.text);
  };
  for (const track of seq.video) for (const clip of track.clips) if (clip.title) want(clip.title);
  const captions = seq.captions.map((c) => c.text).join("");
  if (captions) want(captionTitle(captions.slice(0, 1), seq.captionStyle, seq.width));
  const jobs = [...wanted]
    .map(([font, text]) => [font, text + captions] as const)
    .filter(([font, text]) => !document.fonts.check(font, text))
    .map(([font, text]) => document.fonts.load(font, text));
  // A missing font falls back to a system one, which is no reason to stop an export.
  await Promise.allSettled(jobs);
  if (jobs.length) fontsLoaded++;
}

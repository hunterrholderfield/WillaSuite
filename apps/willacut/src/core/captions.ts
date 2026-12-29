import { uid } from "./factory";
import { toFrames, toSeconds } from "./time";
import type { Caption, Rate } from "./types";

export type CaptionFormat = "srt" | "vtt";

const TIME = String.raw`(?:(\d+)\s*:\s*)?(\d{1,2})\s*:\s*(\d{1,2})(?:\s*[,.:]\s*(\d{1,3}))?`;
/** Some programs write "->" or a longer arrow, and put positions after the times. */
const TIMING = new RegExp(String.raw`^\s*${TIME}\s*-+>\s*${TIME}`);

const seconds = (h?: string, m?: string, s?: string, ms?: string) =>
  Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number((ms ?? "0").padEnd(3, "0")) / 1000;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  nbsp: " ",
  quot: '"',
  lrm: "",
  rlm: "",
};

/** Removes markup such as <i>, <v Name>, <00:01.000> and {\an8}. A lone "<" is kept. */
const plain = (line: string) =>
  line
    .replace(/<\/?[a-z\d][^<>]*>/gi, "")
    .replace(/\{\\[^}]*\}/g, "")
    .replace(/&(\w+);/g, (all, name: string) => ENTITIES[name.toLowerCase()] ?? all)
    .trim();

/** Reads SRT or WebVTT, whichever it is. Broken cues are skipped. Throws when nothing is left. */
export function parseCaptions(text: string, rate: Rate): Caption[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  const starts = lines.flatMap((line, i) => (TIMING.test(line) ? [i] : []));
  const cues: Caption[] = [];
  starts.forEach((at, n) => {
    const m = TIMING.exec(lines[at])!;
    const start = Math.max(0, Math.round(toFrames(rate, seconds(m[1], m[2], m[3], m[4]))));
    const end = Math.round(toFrames(rate, seconds(m[5], m[6], m[7], m[8])));
    const more = n + 1 < starts.length;
    let body = lines.slice(at + 1, more ? starts[n + 1] : undefined);
    // The number or name of the next cue belongs to it. Some files have no blank line before it.
    if (more && body.length) {
      const id = body[body.length - 1].trim();
      const blankBefore = body.length > 1 && !body[body.length - 2].trim();
      if (/^\d+$/.test(id) || (id && blankBefore)) body = body.slice(0, -1);
    }
    // Comments and style blocks can sit between cues.
    const other = body.findIndex(
      (l, i) => i > 0 && !body[i - 1].trim() && /^(NOTE|STYLE|REGION)\b/.test(l),
    );
    if (other >= 0) body = body.slice(0, other);
    const words = body.map(plain).filter(Boolean).join("\n");
    if (words && end >= start)
      cues.push({ id: uid(), start, end: Math.max(end, start + 1), text: words });
  });
  if (!cues.length)
    throw new Error("No captions were found in this file. Choose an SRT or VTT file.");
  return untangle(cues);
}

/** Sorts captions, joins those that start together, and ends each one when the next starts. */
export function untangle(cues: Caption[]): Caption[] {
  const out: Caption[] = [];
  for (const cue of [...cues].sort((a, b) => a.start - b.start)) {
    const before = out[out.length - 1];
    if (before?.start === cue.start) {
      if (before.text !== cue.text) before.text += `\n${cue.text}`;
      before.end = Math.max(before.end, cue.end);
      continue;
    }
    if (before) before.end = Math.min(before.end, cue.start);
    out.push({ ...cue });
  }
  return out;
}

function stamp(rate: Rate, frame: number, mark: "," | ".") {
  const ms = Math.round(toSeconds(rate, frame) * 1000);
  const pad = (n: number, size = 2) => String(n).padStart(size, "0");
  const s = Math.floor(ms / 1000);
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}${mark}${pad(ms % 1000, 3)}`;
}

/** A blank line would end the cue early. */
const tidy = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");

export function writeCaptions(captions: Caption[], rate: Rate, format: CaptionFormat): string {
  const vtt = format === "vtt";
  const mark = vtt ? "." : ",";
  const cues = [...captions]
    .sort((a, b) => a.start - b.start)
    .map((c) => ({ ...c, text: tidy(c.text) }))
    .filter((c) => c.text)
    .map((c, i) => {
      // SRT has no way to escape these, and players show them as they are.
      const text = vtt
        ? c.text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        : c.text;
      const times = `${stamp(rate, c.start, mark)} --> ${stamp(rate, c.end, mark)}`;
      return `${i + 1}\n${times}\n${text}\n`;
    });
  return (vtt ? "WEBVTT\n\n" : "") + cues.join("\n");
}

/**
 * Cuts a caption in two. `caret` is a place in the text, `frame` a time. Whichever is missing is
 * worked out from the other, on the assumption that words are spoken evenly. Null when too short.
 */
export function splitCaption(
  c: Caption,
  at: { frame?: number; caret?: number },
): [Caption, Caption] | null {
  const length = c.end - c.start;
  if (length < 2) return null;
  const inside = at.frame !== undefined && at.frame > c.start && at.frame < c.end;
  let caret = at.caret !== undefined && at.caret > 0 && at.caret < c.text.length ? at.caret : null;
  let frame = inside ? at.frame! : null;
  if (caret !== null) frame = c.start + Math.round((length * caret) / c.text.length);
  else {
    frame ??= c.start + Math.round(length / 2);
    const want = ((frame - c.start) / length) * c.text.length;
    const gaps = [...c.text.matchAll(/\s+/g)].map((m) => m.index).filter((i) => i > 0);
    caret = gaps.length
      ? gaps.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a))
      : c.text.length;
  }
  frame = Math.min(c.end - 1, Math.max(c.start + 1, frame ?? c.start));
  return [
    { ...c, end: frame, text: c.text.slice(0, caret).trim() },
    { ...c, id: uid(), start: frame, text: c.text.slice(caret).trim() },
  ];
}

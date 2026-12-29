/** Changes to text. A place in a story is one number, see `Story`. All functions return new objects. */
import type { CharProps, Id, Para, ParaProps, Run, Story } from "./types";

export const paraLength = (p: Para) => p.runs.reduce((n, r) => n + r.text.length, 0);
export const storyLength = (s: Story) =>
  s.paras.reduce((n, p) => n + paraLength(p), 0) + s.paras.length - 1;
export const paraText = (p: Para) => p.runs.map((r) => r.text).join("");
/** Paragraphs are separated by \n. */
export const storyText = (s: Story) => s.paras.map(paraText).join("\n");

/** Which paragraph a place is in, and how far into it. */
export const locate = (s: Story, at: number): { p: number; o: number } => {
  let left = Math.max(0, at);
  for (let p = 0; p < s.paras.length; p++) {
    const n = paraLength(s.paras[p]);
    if (left <= n) return { p, o: left };
    left -= n + 1;
  }
  const p = s.paras.length - 1;
  return { p, o: paraLength(s.paras[p]) };
};
export const paraStart = (s: Story, p: number) => {
  let at = 0;
  for (let i = 0; i < p; i++) at += paraLength(s.paras[i]) + 1;
  return at;
};

const same = (a: Run, b: Run) =>
  a.style === b.style && JSON.stringify(a.over) === JSON.stringify(b.over);
/** Joins runs that look the same and drops empty ones. */
const tidy = (runs: Run[]): Run[] => {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const last = out[out.length - 1];
    if (last && same(last, r)) out[out.length - 1] = { ...last, text: last.text + r.text };
    else out.push(r);
  }
  return out.length ? out : [{ ...(runs[0] ?? { style: null, over: {} }), text: "" }];
};
const cutRuns = (runs: Run[], from: number, to: number): Run[] => {
  const out: Run[] = [];
  let at = 0;
  for (const r of runs) {
    const a = Math.max(from - at, 0),
      b = Math.min(to - at, r.text.length);
    if (a < b) out.push({ ...r, text: r.text.slice(a, b) });
    at += r.text.length;
  }
  return out;
};
/** The run whose look new text at a place takes on: the one before it. */
export const runAt = (s: Story, at: number): Run => {
  const { p, o } = locate(s, at);
  let left = o;
  for (const r of s.paras[p].runs) {
    if (left <= r.text.length) return r;
    left -= r.text.length;
  }
  return s.paras[p].runs[s.paras[p].runs.length - 1];
};

/** The paragraphs between two places, cut at both ends. */
export const slice = (s: Story, from: number, to: number): Para[] => {
  const a = locate(s, from),
    b = locate(s, to);
  return s.paras.slice(a.p, b.p + 1).map((q, i) => {
    const start = i === 0 ? a.o : 0,
      end = i === b.p - a.p ? b.o : paraLength(q);
    const cut = cutRuns(q.runs, start, end);
    return { ...q, runs: cut.length ? cut : [{ ...q.runs[0], text: "" }] };
  });
};

/** Puts paragraphs in place of a range. The first and last join the text around them. */
export const replace = (s: Story, from: number, to: number, paras: Para[]): Story => {
  const a = locate(s, from),
    b = locate(s, to);
  const first = s.paras[a.p],
    last = s.paras[b.p];
  const head = cutRuns(first.runs, 0, a.o),
    tail = cutRuns(last.runs, b.o, paraLength(last));
  let made: Para[];
  if (paras.length <= 1) {
    const keep = [...head, ...(paras[0]?.runs ?? []), ...tail];
    made = [{ ...first, runs: tidy(keep.length ? keep : [{ ...runAt(s, from), text: "" }]) }];
  } else {
    const end = paras[paras.length - 1];
    made = [
      { ...(a.o === 0 ? paras[0] : first), runs: tidy([...head, ...paras[0].runs]) },
      ...paras.slice(1, -1),
      { ...(tail.length ? last : end), runs: tidy([...end.runs, ...tail]) },
    ];
  }
  return { ...s, paras: [...s.paras.slice(0, a.p), ...made, ...s.paras.slice(b.p + 1)] };
};

/** Types plain text over a range. \n starts a paragraph. `look` changes how the new text looks. */
export const typeText = (
  s: Story,
  from: number,
  to: number,
  text: string,
  look?: Partial<Run>,
): Story => {
  const { style, over } = { ...runAt(s, from < to ? from + 1 : from), ...look };
  const p = s.paras[locate(s, from).p];
  const paras = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((t): Para => ({ style: p.style, over: p.over, runs: [{ text: t, style, over }] }));
  return replace(s, from, to, paras);
};

const mapParas = (s: Story, from: number, to: number, fn: (p: Para, i: number) => Para): Story => {
  const a = locate(s, from).p,
    b = locate(s, to).p;
  return { ...s, paras: s.paras.map((p, i) => (i >= a && i <= b ? fn(p, i) : p)) };
};
const mapRuns = (s: Story, from: number, to: number, fn: (r: Run) => Run): Story => {
  const a = locate(s, from),
    b = locate(s, to);
  return mapParas(s, from, to, (p, i) => {
    const len = paraLength(p),
      x = i === a.p ? a.o : 0,
      y = i === b.p ? b.o : len;
    if (!len) return { ...p, runs: [fn(p.runs[0])] };
    if (x >= y) return p;
    return {
      ...p,
      runs: tidy([
        ...cutRuns(p.runs, 0, x),
        ...cutRuns(p.runs, x, y).map(fn),
        ...cutRuns(p.runs, y, len),
      ]),
    };
  });
};
export const setChar = (s: Story, from: number, to: number, props: Partial<CharProps>) =>
  mapRuns(s, from, to, (r) => ({ ...r, over: { ...r.over, ...props } }));
/** Applying a style clears the overrides, so that the text looks like the style says. */
export const setCharStyle = (s: Story, from: number, to: number, style: Id | null) =>
  mapRuns(s, from, to, (r) => ({ ...r, style, over: {} }));
export const setPara = (s: Story, from: number, to: number, props: Partial<ParaProps>) =>
  mapParas(s, from, to, (p) => ({ ...p, over: { ...p.over, ...props } }));
export const setParaStyle = (s: Story, from: number, to: number, style: Id) =>
  mapParas(s, from, to, (p) => ({
    style,
    over: {},
    runs: tidy(p.runs.map((r) => ({ ...r, over: {} }))),
  }));
export const clearOverrides = (s: Story, from: number, to: number) =>
  mapParas(
    mapRuns(s, from, to, (r) => ({ ...r, over: {} })),
    from,
    to,
    (p) => ({ ...p, over: {} }),
  );

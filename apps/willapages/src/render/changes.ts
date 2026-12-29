import { storiesOf } from "../model/doc";
import { union } from "../model/geometry";
import type { Doc, Id, Rect } from "../model/types";
import { layoutStory } from "../text/layout";
import type { FrameLayout, Line } from "../text/types";
import { type Drawn, drawList, paintedBounds } from "./outline";

/** Letters can reach a little outside their line and their frame. */
const PAD = 6;
const sameLine = (a: Line | undefined, b: Line | undefined) =>
  a === b ||
  (!!a &&
    !!b &&
    a.y === b.y &&
    a.runs.length === b.runs.length &&
    a.runs.every((r, i) => {
      const q = b.runs[i];
      return (
        r.face === q.face &&
        r.size === q.size &&
        r.paint.swatch === q.paint.swatch &&
        r.paint.tint === q.paint.tint &&
        r.glyphs.length === q.glyphs.length &&
        r.glyphs.every((g, j) => g.id === q.glyphs[j].id && g.x === q.glyphs[j].x)
      );
    }));
/** The height that differs between two layouts of a frame, or null when they look the same. */
const changedLines = (a?: FrameLayout, b?: FrameLayout): [number, number] | null => {
  let top = Number.POSITIVE_INFINITY,
    bottom = Number.NEGATIVE_INFINITY;
  const add = (l?: { top: number; bottom: number }) => {
    if (!l) return;
    const h = l.bottom - l.top;
    top = Math.min(top, l.top - h);
    bottom = Math.max(bottom, l.bottom + h);
  };
  for (let i = 0; i < Math.max(a?.lines.length ?? 0, b?.lines.length ?? 0); i++)
    if (!sameLine(a?.lines[i], b?.lines[i])) {
      add(a?.lines[i]);
      add(b?.lines[i]);
    }
  if (JSON.stringify(a?.rules) !== JSON.stringify(b?.rules))
    for (const r of [...(a?.rules ?? []), ...(b?.rules ?? [])])
      add({ top: r.y, bottom: r.y + r.h + 1 });
  return top < bottom ? [top, bottom] : null;
};

/**
 * The part of a page that looks different in another state of the document, so that typing and
 * dragging do not repaint all of it. Null when too much has changed to tell. It only compares
 * documents: a profile that has loaded or the proof view change the whole page.
 */
export const changedArea = (was: Doc, now: Doc, surface: Id): Rect | null => {
  if (
    was.swatches !== now.swatches ||
    was.setup !== now.setup ||
    was.customProfile !== now.customProfile
  )
    return null;
  const key = (d: Drawn) => `${d.surface} ${d.item.id}`;
  const before = new Map(drawList(was, surface).map((d) => [key(d), d])),
    after = new Map(drawList(now, surface).map((d) => [key(d), d]));
  const order = (a: Map<string, Drawn>, b: Map<string, Drawn>) =>
    [...a.keys()].filter((k) => b.has(k)).join();
  if (order(before, after) !== order(after, before)) return null;
  const out: Rect[] = [];
  const whole = (d?: Drawn) => {
    if (!d) return;
    const r = paintedBounds(d.item);
    out.push({ x: r.x + d.x, y: r.y + d.y, w: r.w, h: r.h });
  };
  for (const k of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(k),
      b = after.get(k);
    if (!a || !b || a.item !== b.item || a.x !== b.x) {
      whole(a);
      whole(b);
      continue;
    }
    const { item } = b;
    if (item.type === "image" && item.asset && was.assets[item.asset] !== now.assets[item.asset])
      whole(b);
    for (const story of storiesOf(item)) {
      const on = b.base ? b.surface : undefined;
      const p = layoutStory(was, story, on),
        q = layoutStory(now, story, on);
      if (p === q) continue;
      const mine = (f: FrameLayout) => f.key === item.id || f.key.startsWith(`${item.id}/`);
      const lines = changedLines(p.frames.find(mine), q.frames.find(mine));
      if (!lines) continue;
      if (item.rot || item.shadow) whole(b);
      else {
        const [top, bottom] = lines;
        out.push({ x: item.x + b.x, y: item.y + b.y + top, w: item.w, h: bottom - top });
      }
    }
  }
  const r = union(out);
  return r
    ? { x: r.x - PAD, y: r.y - PAD, w: r.w + PAD * 2, h: r.h + PAD * 2 }
    : { x: 0, y: 0, w: 0, h: 0 };
};

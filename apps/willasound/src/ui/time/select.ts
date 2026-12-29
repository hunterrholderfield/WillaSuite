/** Moving the cursor and selecting time, with the pointer or the keyboard. */
import type { KeyboardEvent, PointerEvent } from "react";
import { clamp } from "../../model/types";
import { get, type Range, set } from "../../state/store";
import { seek } from "../../state/transport";
import { nearest, snapTo, snapToGrid } from "./snap";
import { cursorOf, lengthOf, pan, reveal, selectionOf, type Where, zoomOf } from "./zoom";

export const setSelection = (where: Where, range: Range) =>
  set(where === "wave" ? { waveSel: range } : { mixSel: range });

/** The end of the selection that stays put when it is extended. */
let anchor = 0;
const anchorOf = (where: Where) => {
  const { from, to } = selectionOf(where);
  if (from === to) return cursorOf(where);
  return anchor === to ? to : from;
};

/** Snaps in the open sound: to its ends and the cursor, and to beats when those are shown. */
const snapWave = (at: number, per: number): number => {
  const s = get();
  if (!s.snap) return at;
  return (
    nearest(at, [0, lengthOf("wave"), s.waveCursor], per) ??
    (s.timeFormat === "beats" ? snapToGrid(s.project, at, per) : at)
  );
};
/** The position at a CSS px of the axis, snapped unless `free`. */
export const positionAt = (where: Where, x: number, free = false): number => {
  const { from, per } = zoomOf(where),
    raw = Math.max(0, from + x * per);
  if (where === "mix") return free ? Math.round(raw) : snapTo(get().project, raw, per, []);
  return Math.round(clamp(free ? raw : snapWave(raw, per), 0, lengthOf("wave")));
};

const EDGE = 6;
/** Which edge of the selection is under `x`, if any. */
export const edgeAt = (where: Where, x: number): "from" | "to" | null => {
  const { from, per } = zoomOf(where),
    sel = selectionOf(where);
  if (sel.from === sel.to) return null;
  const a = Math.abs((sel.from - from) / per - x),
    b = Math.abs((sel.to - from) / per - x);
  if (Math.min(a, b) > EDGE) return null;
  return a < b ? "from" : "to";
};

/**
 * Starts selecting from a pointer press. A click moves the cursor, a drag selects, and with Shift or on
 * an edge of the selection it changes that. Alt ignores snapping. Dragging past the side scrolls.
 */
export const dragSelection = (
  where: Where,
  e: PointerEvent<HTMLElement>,
  on: { move?: (e: globalThis.PointerEvent) => void; end?: (dragged: boolean) => void } = {},
) => {
  const el = e.currentTarget,
    left = () => el.getBoundingClientRect().left,
    startX = e.clientX - left(),
    edge = edgeAt(where, startX),
    sel = selectionOf(where),
    extending = e.shiftKey || !!edge;
  let x = startX,
    free = e.altKey,
    dragged = false,
    frame = 0;
  const update = () => {
    const at = positionAt(where, clamp(x, 0, get().axisWidth), free);
    setSelection(where, { from: Math.min(anchor, at), to: Math.max(anchor, at) });
  };
  const scroll = () => {
    const out = x < 0 ? x : Math.max(0, x - get().axisWidth);
    if (out) {
      pan(where, clamp(out / 4, -40, 40));
      update();
    }
    frame = requestAnimationFrame(scroll);
  };
  if (edge) anchor = edge === "from" ? sel.to : sel.from;
  else if (e.shiftKey) {
    // Extends from whichever end is farther away.
    const at = positionAt(where, x, free);
    anchor =
      sel.from === sel.to
        ? cursorOf(where)
        : Math.abs(at - sel.from) < Math.abs(at - sel.to)
          ? sel.to
          : sel.from;
    update();
  } else {
    anchor = positionAt(where, x, free);
    // The cursor must not hold on to clicks right next to it.
    if (anchor === cursorOf(where)) anchor = positionAt(where, x, true);
  }

  const move = (m: globalThis.PointerEvent) => {
    x = m.clientX - left();
    free = m.altKey;
    if (!dragged && Math.abs(x - startX) < 3) return;
    if (!dragged) frame = requestAnimationFrame(scroll);
    dragged = true;
    update();
    on.move?.(m);
  };
  const end = () => {
    cancelAnimationFrame(frame);
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", end);
    el.removeEventListener("pointercancel", end);
    if (!dragged && !extending) {
      setSelection(where, { from: anchor, to: anchor });
      seek(anchor);
    } else if (get().transport === "stopped") seek(selectionOf(where).from);
    on.end?.(dragged);
  };
  el.setPointerCapture(e.pointerId);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
};

/**
 * Left and right move the cursor by one pixel, ten with Ctrl or Cmd; Home and End go to the ends. With
 * Shift they change the selection. Returns whether the key was used.
 */
export const arrowKeys = (where: Where, e: KeyboardEvent): boolean => {
  const { per } = zoomOf(where),
    step = Math.max(1, Math.round(per)) * (e.ctrlKey || e.metaKey ? 10 : 1),
    length = lengthOf(where),
    sel = selectionOf(where),
    fixed = anchorOf(where),
    now = e.shiftKey ? (fixed === sel.from ? sel.to : sel.from) : cursorOf(where),
    from = e.shiftKey && sel.from === sel.to ? fixed : now;
  let to: number;
  if (e.key === "ArrowLeft") to = from - step;
  else if (e.key === "ArrowRight") to = from + step;
  else if (e.key === "Home") to = 0;
  else if (e.key === "End") to = length;
  else return false;
  e.preventDefault();
  to = where === "wave" ? clamp(to, 0, length) : Math.max(0, to);
  if (e.shiftKey) {
    anchor = fixed;
    setSelection(where, { from: Math.min(fixed, to), to: Math.max(fixed, to) });
    if (get().transport === "stopped") seek(Math.min(fixed, to));
  } else {
    setSelection(where, { from: to, to });
    seek(to);
  }
  reveal(where, to);
  return true;
};

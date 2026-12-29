/** Which part of the time axis is on screen, for both views. */
import { type RefObject, useEffect } from "react";
import { clamp, projectLength, soundById } from "../../model/types";
import { get, type Range, type State, set, type Zoom } from "../../state/store";

/** The wave view shows one sound, the mix views show the session. */
export type Where = "wave" | "mix";

export const zoomOf = (where: Where, s: State = get()): Zoom =>
  where === "wave" ? s.waveZoom : s.mixZoom;
export const selectionOf = (where: Where, s: State = get()): Range =>
  where === "wave" ? s.waveSel : s.mixSel;
export const cursorOf = (where: Where, s: State = get()): number =>
  where === "wave" ? s.waveCursor : s.mixCursor;
/** The length of the open sound, or the end of the last clip. */
export const lengthOf = (where: Where, s: State = get()): number =>
  where === "wave" ? (soundById(s.project, s.open)?.length ?? 0) : projectLength(s.project);

/** At most this many CSS px for one sample. */
const CLOSEST = 1 / 40;
/** Space after the end of the session, so there is always room to put something. */
const ROOM = 0.6;

/** Changes the visible part, kept within what there is to see. */
export const setZoom = (where: Where, zoom: Zoom) => {
  const s = get(),
    width = Math.max(1, s.axisWidth),
    length = lengthOf(where, s),
    // An empty session still has a few minutes to look at.
    span = where === "wave" ? Math.max(1, length) : Math.max(length, s.project.rate * 300),
    farthest = Math.max(CLOSEST, (span / width) * (where === "wave" ? 1 : 1 + ROOM)),
    per = clamp(zoom.per, CLOSEST, farthest),
    end = where === "wave" ? span - width * per : span - width * per * (1 - ROOM),
    from = clamp(zoom.from, 0, Math.max(0, end)),
    old = zoomOf(where, s);
  if (from === old.from && per === old.per) return;
  set(where === "wave" ? { waveZoom: { from, per } } : { mixZoom: { from, per } });
};
/** Zooms by a factor (2 shows half as much time) and keeps the time at `x` CSS px in place. */
export const zoomAt = (where: Where, factor: number, x: number = get().axisWidth / 2) => {
  const { from, per } = zoomOf(where),
    length = lengthOf(where),
    next = Math.max(CLOSEST, per / factor),
    limited = where === "wave" ? Math.min(next, length / Math.max(1, get().axisWidth)) : next;
  setZoom(where, { from: from + x * (per - Math.max(CLOSEST, limited)), per: next });
};
export const zoomToRange = (where: Where, from: number, to: number) => {
  // A little air on both sides, so the edges can be grabbed.
  const per = (to - from) / Math.max(1, get().axisWidth * 0.94);
  if (to > from) setZoom(where, { from: from - get().axisWidth * 0.03 * per, per });
};
export const zoomToFit = (where: Where) => {
  const length = lengthOf(where),
    width = Math.max(1, get().axisWidth);
  if (where === "wave") setZoom(where, { from: 0, per: length / width });
  else setZoom(where, { from: 0, per: (length || get().project.rate * 60) / (width * 0.94) });
};
export const pan = (where: Where, px: number) => {
  const { from, per } = zoomOf(where);
  setZoom(where, { from: from + px * per, per });
};
/** Scrolls just enough to show a position. */
export const reveal = (where: Where, at: number) => {
  const { from, per } = zoomOf(where),
    x = (at - from) / per,
    width = get().axisWidth;
  if (x < 0) pan(where, x - width * 0.1);
  else if (x > width) pan(where, x - width * 0.9);
};

/**
 * Ctrl or Cmd with the wheel, or a pinch, zooms at the pointer. Shift or a sideways wheel pans. The
 * plain wheel zooms in the wave view and is left alone in the mix, where it scrolls the tracks.
 */
export const useAxisWheel = (ref: RefObject<HTMLElement | null>, where: Where) => {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? get().axisWidth : 1,
        dx = e.deltaX * unit,
        dy = e.deltaY * unit,
        zooming = e.ctrlKey || e.metaKey;
      if (!zooming && (e.shiftKey || Math.abs(dx) > Math.abs(dy))) {
        e.preventDefault();
        pan(where, Math.abs(dx) > Math.abs(dy) ? dx : dy);
      } else if (zooming || where === "wave") {
        e.preventDefault();
        // A pinch arrives as ctrl with small steps, a mouse wheel as steps of about 100.
        const speed = zooming && Math.abs(dy) < 40 ? 0.012 : 0.0022;
        zoomAt(
          where,
          Math.exp(-clamp(dy, -240, 240) * speed),
          e.clientX - el.getBoundingClientRect().left,
        );
      }
    };
    // React's own wheel handlers are passive, which rules out preventDefault.
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [ref, where]);
};

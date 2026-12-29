/** Runs one drag at a time, from pointer down to pointer up. */
import type { Pt } from "../model/types";
import { beginGesture, cancelGesture, endGesture, get, set } from "../state/store";
import { setLive, toWorld } from "./live";

export interface PointerInfo {
  /** On the pasteboard. */
  p: Pt;
  /** On screen, from the top left of the work area. */
  s: Pt;
  shift: boolean;
  alt: boolean;
  mod: boolean;
  clicks: number;
}
export interface Drag {
  move(e: PointerInfo): void;
  up?(e: PointerInfo, moved: boolean): void;
  /** Changes the document, so that Escape puts it back and the whole drag is one undo step. */
  edits?: boolean;
  /** Stays put at the edge of the window instead of scrolling. */
  still?: boolean;
  cursor?: string;
}
type Mods = Pick<PointerEvent, "shiftKey" | "altKey" | "ctrlKey" | "metaKey">;

let host: HTMLElement | null = null;
let current: { drag: Drag; stop: () => void } | null = null;
export const setHost = (el: HTMLElement | null) => {
  host = el;
};
/** Without the ring that shows where the Tab key went. */
export const focusHost = () => {
  if (!host || document.activeElement === host) return;
  host.dataset.quiet = "";
  host.focus({ preventScroll: true });
};
export const isDragging = () => !!current;

export const infoOf = (at: { clientX: number; clientY: number }, m: Mods, clicks = 1) => {
  const r = host?.getBoundingClientRect() ?? { left: 0, top: 0 };
  const s = { x: at.clientX - r.left, y: at.clientY - r.top };
  return {
    s,
    p: toWorld(s),
    shift: m.shiftKey,
    alt: m.altKey,
    mod: m.ctrlKey || m.metaKey,
    clicks,
  } satisfies PointerInfo;
};

const clean = () => setLive({ snapLines: [], marquee: null, readout: null });
/** Escape: puts everything back as it was before the drag. */
export const cancelDrag = (): boolean => {
  if (!current) return false;
  const { drag, stop } = current;
  stop();
  if (drag.edits) cancelGesture();
  clean();
  return true;
};

export const startDrag = (e: PointerEvent, drag: Drag, onEnd?: () => void) => {
  if (!host || current) return;
  const el = host,
    id = e.pointerId;
  let moved = false,
    at = { clientX: e.clientX, clientY: e.clientY },
    mods: Mods = e,
    timer = 0;
  const run = () => {
    if (!moved) {
      moved = true;
      if (drag.edits) beginGesture();
    }
    // Undo during a drag has already put the document back.
    if (drag.edits && !get().gesture) {
      stop();
      clean();
      return;
    }
    const info = infoOf(at, mods);
    setLive({ pointer: info.s });
    drag.move(info);
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    at = { clientX: ev.clientX, clientY: ev.clientY };
    mods = ev;
    if (moved || Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) >= 3) run();
  };
  const keys = (ev: KeyboardEvent) => {
    if (!["Shift", "Alt", "Control", "Meta"].includes(ev.key)) return;
    mods = ev;
    if (ev.key === "Alt") ev.preventDefault();
    if (moved) run();
  };
  /** Scrolls while the pointer is held at the edge of the window. */
  const scroll = () => {
    if (!moved || drag.still) return;
    const { viewport: v, view, rulers } = get(),
      { s } = infoOf(at, mods),
      low = rulers ? 26 : 8;
    const over = (n: number, max: number) => (n < low ? low - n : n > max - 8 ? max - 8 - n : 0);
    const dx = over(s.x, v.w),
      dy = over(s.y, v.h);
    if (!dx && !dy) return;
    const by = (d: number) => Math.sign(d) * Math.min(18, Math.abs(d) / 2 + 1);
    set({ view: { ...view, x: view.x + (dx && by(dx)), y: view.y + (dy && by(dy)) } });
    run();
  };
  const stop = () => {
    clearInterval(timer);
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", lost);
    window.removeEventListener("keydown", keys, true);
    window.removeEventListener("keyup", keys, true);
    current = null;
    onEnd?.();
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    mods = ev;
    at = { clientX: ev.clientX, clientY: ev.clientY };
    stop();
    if (drag.edits) beginGesture();
    drag.up?.(infoOf(at, mods), moved);
    if (drag.edits) endGesture();
    clean();
  };
  const lost = (ev: PointerEvent) => {
    if (ev.pointerId === id) cancelDrag();
  };
  current = { drag, stop };
  el.setPointerCapture(id);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", lost);
  window.addEventListener("keydown", keys, true);
  window.addEventListener("keyup", keys, true);
  timer = window.setInterval(scroll, 16);
};

import type { PointerEvent as Press } from "react";

/** Follows one pointer until it lets go, wherever it goes. */
export const drag = (
  e: Press<Element>,
  on: { move: (x: number, y: number, e: PointerEvent) => void; end?: (moved: boolean) => void },
) => {
  const el = e.currentTarget as HTMLElement | SVGElement,
    id = e.pointerId,
    from = { x: e.clientX, y: e.clientY };
  let moved = false;
  el.setPointerCapture(id);
  const move = (m: Event) => {
      const p = m as PointerEvent;
      if (p.pointerId !== id) return;
      if (!moved && Math.hypot(p.clientX - from.x, p.clientY - from.y) < 3) return;
      moved = true;
      on.move(p.clientX - from.x, p.clientY - from.y, p);
    },
    end = (m: Event) => {
      if ((m as PointerEvent).pointerId !== id) return;
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      on.end?.(moved);
    };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
};

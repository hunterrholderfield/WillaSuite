import type { PointerEvent as ReactPointerEvent } from "react";

/**
 * Follows the pointer from a press until it is released, wherever it goes. Listens on the window and not
 * on the element, which React may move to another place in the page in the middle of a drag.
 * With `cancel`, Escape ends the drag too.
 */
export const followPointer = (
  e: ReactPointerEvent<HTMLElement>,
  on: { move: (m: PointerEvent) => void; end?: () => void; cancel?: () => void },
) => {
  const el = e.currentTarget,
    id = e.pointerId,
    stop = new AbortController(),
    options = { signal: stop.signal },
    cancel = () => {
      stop.abort();
      (on.cancel ?? on.end)?.();
    };
  el.setPointerCapture(id);
  window.addEventListener(
    "pointermove",
    (m) => {
      if (m.pointerId !== id) return;
      if (el.isConnected && !el.hasPointerCapture(id)) el.setPointerCapture(id);
      on.move(m);
    },
    options,
  );
  window.addEventListener(
    "pointerup",
    (m) => {
      if (m.pointerId !== id) return;
      stop.abort();
      on.end?.();
    },
    options,
  );
  window.addEventListener("pointercancel", (m) => m.pointerId === id && cancel(), options);
  if (on.cancel)
    window.addEventListener(
      "keydown",
      (k) => {
        if (k.key !== "Escape") return;
        k.stopPropagation();
        cancel();
      },
      { capture: true, signal: stop.signal },
    );
  /** Stops following without calling anything. */
  return () => stop.abort();
};

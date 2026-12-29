import { useEffect, useRef } from "react";
import { get, useStore } from "../../state/store";
import { isMoving, position } from "../../state/transport";
import { setZoom, type Where, zoomOf } from "./zoom";

/**
 * The line at the cursor or, while playing, at what is being heard. Put it in a positioned box that
 * starts where the time axis starts. It moves without rendering React.
 */
export function Playhead({ where }: { where: Where }) {
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0,
      last: number | null = null;
    const inView = (at: number) => {
      const { from, per } = zoomOf(where);
      return at >= from && at < from + get().axisWidth * per;
    };
    const place = () => {
      const at = position(where),
        moving = isMoving(where);
      // Turns the page when the line leaves the view, but not after the person has scrolled away.
      if (moving && get().follow && !inView(at) && (last === null || inView(last))) {
        const { per } = zoomOf(where);
        setZoom(where, { from: at - get().axisWidth * 0.06 * per, per });
      }
      last = moving ? at : null;
      const { from, per } = zoomOf(where),
        x = (at - from) / per,
        el = line.current;
      if (!el) return;
      el.style.transform = `translateX(${x}px)`;
      el.style.visibility = x >= -1 && x <= get().axisWidth + 1 ? "visible" : "hidden";
    };
    const tick = () => {
      place();
      frame = isMoving(where) ? requestAnimationFrame(tick) : 0;
    };
    tick();
    const stop = useStore.subscribe(() => {
      if (!frame) tick();
    });
    return () => {
      stop();
      cancelAnimationFrame(frame);
    };
  }, [where]);
  return (
    <div
      ref={line}
      aria-hidden="true"
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        left: -0.75,
        width: 1.5,
        background: "var(--s-play)",
        pointerEvents: "none",
        zIndex: 3,
      }}
    />
  );
}

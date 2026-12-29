import type { KeyboardEvent, PointerEvent } from "react";
import { get, useStore } from "../../state/store";
import { cssColor, useCanvas } from "../time/canvas";
import { lengthOf, pan, setZoom } from "../time/zoom";
import { followPointer } from "./pointer";

/** The whole session in one strip. The frame is what the timeline shows; drag it to scroll. */
export function Overview() {
  const zoom = useStore((s) => s.mixZoom),
    width = useStore((s) => s.axisWidth),
    length = useStore((s) => lengthOf("mix", s)),
    visible = width * zoom.per,
    total = Math.max(length * 1.05, zoom.from + visible, 1);
  const { ref } = useCanvas(
    (ctx, w, h) => {
      const { project } = get(),
        row = h / Math.max(1, project.tracks.length);
      project.tracks.forEach((t, i) => {
        ctx.fillStyle = cssColor(`var(--track-${t.color})`);
        for (const c of t.clips)
          ctx.fillRect(
            (c.start / total) * w,
            i * row + 0.5,
            Math.max(1, (c.length / total) * w - 0.5),
            Math.max(1, row - 1),
          );
      });
    },
    (s, old) => s.project !== old.project,
  );
  const press = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const r = e.currentTarget.getBoundingClientRect(),
      per = total / r.width,
      at = (e.clientX - r.left) * per,
      { from } = get().mixZoom,
      // Outside the frame, it first jumps to the pointer.
      grab = at >= from && at <= from + visible ? at - from : visible / 2,
      go = (x: number) =>
        setZoom("mix", { from: (x - r.left) * per - grab, per: get().mixZoom.per });
    go(e.clientX);
    followPointer(e, { move: (m) => go(m.clientX) });
  };
  const keys = (e: KeyboardEvent) => {
    const by = e.key === "ArrowLeft" ? -0.1 : e.key === "ArrowRight" ? 0.1 : 0;
    if (e.key === "Home") setZoom("mix", { from: 0, per: zoom.per });
    else if (e.key === "End") setZoom("mix", { from: length - visible * 0.9, per: zoom.per });
    else if (by) pan("mix", by * width);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div
      className="mx-overview"
      role="scrollbar"
      tabIndex={0}
      aria-label="Scroll the timeline"
      aria-controls="mix-lanes"
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round((zoom.from / total) * 100)}
      onPointerDown={press}
      onKeyDown={keys}
    >
      <canvas ref={ref} />
      <i
        style={{
          left: `${(zoom.from / total) * 100}%`,
          width: `max(12px, ${(visible / total) * 100}%)`,
        }}
      />
    </div>
  );
}

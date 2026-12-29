import { useEffect, useRef } from "react";
import { timecode, toFrames } from "../../core/time";
import type { MediaRef } from "../../core/types";
import { media } from "../../engine/media";
import { edit, get, useStore } from "../../state/store";
import { startDrag } from "../controls";
import { seekSource, sourceRate } from "./Transport";
import { drawWave, fitCanvas } from "./wave";

const percent = (m: MediaRef, t: number) => `${(100 * t) / (m.duration || 1)}%`;

/** The sound of a whole file. Empty until it has been read, and for files without sound. */
export function Wave({ item }: { item: MediaRef }) {
  const wave = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const draw = () => {
      const canvas = wave.current;
      const ctx = canvas?.getContext("2d");
      const peaks = item.hasAudio || item.kind === "audio" ? media.peaks(item.id) : null;
      if (!canvas || !ctx) return;
      fitCanvas(canvas);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (peaks) drawWave(ctx, peaks, 0, item.duration, getComputedStyle(canvas).color);
    };
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(wave.current!);
    const stop = media.subscribe(draw);
    return () => {
      watch.disconnect();
      stop();
    };
  }, [item]);
  return <canvas ref={wave} />;
}

/** The whole file as a bar, with its marked part. The ends of that part can be dragged. */
export function ClipBar({ item }: { item: MediaRef }) {
  const bar = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLSpanElement>(null);
  const { in: from, out: to } = item.mark;

  useEffect(() => {
    const rate = sourceRate(item);
    const place = () => {
      const { sourceTime } = get();
      head.current!.style.left = percent(item, sourceTime);
      bar.current!.setAttribute("aria-valuenow", sourceTime.toFixed(2));
      bar.current!.setAttribute("aria-valuetext", timecode(rate, toFrames(rate, sourceTime)));
    };
    place();
    return useStore.subscribe(place);
  }, [item]);

  const timeAt = (x: number) => {
    const box = bar.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (x - box.left) / box.width)) * item.duration;
  };
  const setMark = (edge: "in" | "out", t: number) =>
    edit((p) => {
      const m = p.media.find((x) => x.id === item.id);
      if (!m) return;
      const gap = 0.04;
      m.mark[edge] =
        edge === "in"
          ? Math.min(t, (m.mark.out ?? m.duration) - gap)
          : Math.max(t, (m.mark.in ?? 0) + gap);
    }, `mark-${edge}`);

  const edge = (which: "in" | "out", at: number) => (
    <span
      className={`edge ${which}`}
      style={{ left: percent(item, at) }}
      onPointerDown={(e) => {
        e.stopPropagation();
        startDrag(e, (ev) => {
          const t = timeAt(ev.clientX);
          setMark(which, t);
          seekSource(item, t);
        });
      }}
    />
  );

  return (
    <div
      ref={bar}
      className="clip-bar"
      role="slider"
      tabIndex={0}
      aria-label="Position in the file"
      aria-valuemin={0}
      aria-valuemax={item.duration}
      aria-valuenow={0}
      onPointerDown={(e) => {
        if (e.button) return;
        seekSource(item, timeAt(e.clientX));
        startDrag(e, (ev) => seekSource(item, timeAt(ev.clientX)));
      }}
    >
      {(from !== null || to !== null) && (
        <span
          className="marked"
          style={{
            left: percent(item, from ?? 0),
            right: `calc(100% - ${percent(item, to ?? item.duration)})`,
          }}
        />
      )}
      <Wave item={item} />
      {from !== null && edge("in", from)}
      {to !== null && edge("out", to)}
      <span ref={head} className="head" />
    </div>
  );
}

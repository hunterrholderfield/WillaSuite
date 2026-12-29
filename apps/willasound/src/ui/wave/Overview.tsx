import { type PointerEvent, useRef } from "react";
import { readPeaks } from "../../model/audio";
import { clamp, soundById } from "../../model/types";
import { get, useStore } from "../../state/store";
import { cssColor, useCanvas } from "../time/canvas";
import { formatTime } from "../time/format";
import { pan, setZoom, zoomAt } from "../time/zoom";

/** The whole sound in a strip, with a window over the part that is on screen. */
export function Overview() {
  const box = useRef<HTMLDivElement>(null),
    zoom = useStore((s) => s.waveZoom),
    width = useStore((s) => s.axisWidth),
    sel = useStore((s) => s.waveSel),
    project = useStore((s) => s.project),
    format = useStore((s) => s.timeFormat),
    length = soundById(project, get().open)?.length || 1;
  const { ref } = useCanvas(
    (ctx, w, h, dpr) => {
      const s = get(),
        sound = soundById(s.project, s.open);
      if (!sound?.length) return;
      const columns = Math.round(w * dpr),
        per = sound.length / columns;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = cssColor("var(--s-wave)");
      const all = Array.from({ length: sound.channels }, (_, c) =>
          readPeaks(sound, c, 0, per, columns),
        ),
        mid = (h * dpr) / 2,
        half = mid - 3 * dpr;
      ctx.beginPath();
      for (let x = 0; x < columns; x++) {
        let reach = 0;
        for (const p of all) reach = Math.max(reach, -p[x * 2], p[x * 2 + 1]);
        const y = Math.min(1, reach) * half;
        ctx.rect(x, mid - y, 1, Math.max(1, y * 2));
      }
      ctx.fill();
    },
    (s, old) => s.project.sounds !== old.project.sounds,
  );
  const left = (100 * zoom.from) / length,
    size = Math.min(100 - left, (100 * width * zoom.per) / length),
    share = (at: number) => `${clamp((100 * at) / length, 0, 100)}%`;
  const press = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget,
      area = el.getBoundingClientRect(),
      at = (clientX: number) => ((clientX - area.left) / area.width) * length,
      shown = zoom.per * width,
      start = at(e.clientX),
      // A press outside the window brings it there first.
      grab = start >= zoom.from && start < zoom.from + shown ? start - zoom.from : shown / 2,
      move = (m: { clientX: number }) =>
        setZoom("wave", { from: at(m.clientX) - grab, per: get().waveZoom.per });
    move(e);
    el.setPointerCapture(e.pointerId);
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", () => el.removeEventListener("pointermove", move), {
      once: true,
    });
  };
  return (
    <div
      ref={box}
      className="wv-overview"
      role="scrollbar"
      tabIndex={0}
      aria-label="Part of the sound on screen"
      aria-controls="wv-wave"
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={length}
      aria-valuenow={Math.round(zoom.from)}
      aria-valuetext={`From ${formatTime(zoom.from, project, format)}`}
      onPointerDown={press}
      onWheel={(e) => zoomAt("wave", Math.exp(-clamp(e.deltaY, -240, 240) * 0.0022))}
      onKeyDown={(e) => {
        const by =
          { ArrowLeft: -0.1, ArrowRight: 0.1, PageUp: -0.9, PageDown: 0.9 }[e.key] ??
          { Home: Number.NEGATIVE_INFINITY, End: Number.POSITIVE_INFINITY }[e.key];
        if (!by) return;
        e.preventDefault();
        if (Number.isFinite(by)) pan("wave", by * width);
        else setZoom("wave", { from: by < 0 ? 0 : length, per: zoom.per });
      }}
    >
      <canvas ref={ref} />
      {sel.to > sel.from && (
        <div
          className="wv-overview-selected"
          style={{ left: share(sel.from), width: share(sel.to - sel.from) }}
        />
      )}
      <div className="wv-window" style={{ left: `${left}%`, width: `${size}%` }} />
    </div>
  );
}

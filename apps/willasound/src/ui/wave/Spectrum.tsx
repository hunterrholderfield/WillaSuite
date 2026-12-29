import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { clamp, soundById } from "../../model/types";
import { get, set, useStore } from "../../state/store";
import { useCanvas } from "../time/canvas";
import { arrowKeys, dragSelection, edgeAt } from "../time/select";
import { useAxisWheel } from "../time/zoom";
import { drawSpectrum, hzToY, LOW_HZ, onSpectrum, yToHz } from "./spectrum";

/** "850 Hz", "2.4 kHz". */
export const hertz = (hz: number) =>
  hz < 1000 ? `${Math.round(hz)} Hz` : `${Number((hz / 1000).toFixed(hz < 10000 ? 2 : 1))} kHz`;

/** Frequencies over time. Dragging a box selects both. */
export function Spectrum({ onDrag }: { onDrag: (dragging: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null),
    name = useStore((s) => soundById(s.project, s.open)?.name ?? ""),
    rate = useStore((s) => s.project.rate);
  useAxisWheel(box, "wave");
  const { ref, redraw } = useCanvas(
    (ctx, width, height, dpr) => {
      const s = get(),
        sound = soundById(s.project, s.open);
      if (sound) drawSpectrum(ctx, s, sound, width, height, dpr);
    },
    (s, old) =>
      s.waveZoom !== old.waveZoom ||
      s.waveChannels !== old.waveChannels ||
      s.project.sounds !== old.project.sounds,
  );
  useEffect(() => onSpectrum(redraw), [redraw]);
  const press = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const area = e.currentTarget.getBoundingClientRect(),
      start = e.clientY,
      keep = e.shiftKey || !!edgeAt("wave", e.clientX - area.left),
      hz = (clientY: number) => yToHz(clamp((area.bottom - clientY) / area.height, 0, 1), rate);
    if (!keep) set({ band: null });
    dragSelection("wave", e, {
      move: (m) => {
        onDrag(true);
        if (keep) return;
        // A drag that stays level is only about time.
        const flat = Math.abs(m.clientY - start) < 6;
        set({
          band: flat
            ? null
            : { low: hz(Math.max(start, m.clientY)), high: hz(Math.min(start, m.clientY)) },
        });
      },
      end: () => onDrag(false),
    });
  };
  const keys = (e: KeyboardEvent) => {
    if (arrowKeys("wave", e)) return;
    const up = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
    if (!up) return;
    e.preventDefault();
    // A sixth of an octave a step. Shift moves only the upper end.
    const by = 2 ** (up / 6),
      top = rate / 2,
      { low, high } = get().band ?? { low: 1000, high: 2000 };
    if (e.shiftKey) set({ band: { low, high: clamp(high * by, low * 1.06, top) } });
    else if (low * by >= LOW_HZ && high * by <= top)
      set({ band: { low: low * by, high: high * by } });
  };
  return (
    <div
      ref={box}
      className="wv-spectrum"
      role="application"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys work here
      tabIndex={0}
      aria-label={`Spectrum of ${name}. Left and right arrows move the cursor, up and down arrows select frequencies.`}
      onPointerDown={press}
      onPointerMove={(e) => {
        const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
        e.currentTarget.style.cursor = edgeAt("wave", x) ? "ew-resize" : "crosshair";
      }}
      onKeyDown={keys}
    >
      <canvas ref={ref} />
      <Box rate={rate} />
    </div>
  );
}

function Box({ rate }: { rate: number }) {
  const sel = useStore((s) => s.waveSel),
    band = useStore((s) => s.band),
    zoom = useStore((s) => s.waveZoom),
    width = useStore((s) => s.axisWidth),
    length = useStore((s) => soundById(s.project, s.open)?.length ?? 0);
  // Frequencies without a time apply to the whole sound, and are shown that way.
  const { from, to } = sel.to > sel.from ? sel : { from: 0, to: band ? length : 0 },
    a = Math.max(-4, (from - zoom.from) / zoom.per),
    b = Math.min(width + 4, (to - zoom.from) / zoom.per);
  if (to <= from || b < 0 || a > width) return null;
  return (
    <div
      className="wv-box"
      style={{
        left: a,
        width: Math.max(2, b - a),
        bottom: band ? `${100 * hzToY(band.low, rate)}%` : -2,
        top: band ? `${100 - 100 * hzToY(band.high, rate)}%` : -2,
      }}
    />
  );
}

const MARKS = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 40000];
export function SpectrumScale() {
  const box = useRef<HTMLDivElement>(null),
    rate = useStore((s) => s.project.rate),
    [height, setHeight] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const size = new ResizeObserver(() => setHeight(el.clientHeight));
    size.observe(el);
    return () => size.disconnect();
  }, []);
  let last = Number.POSITIVE_INFINITY;
  return (
    <div ref={box} className="wv-scale" aria-hidden="true">
      {MARKS.map((hz) => {
        const y = height * (1 - hzToY(hz, rate));
        if (y < 7 || y > height - 7 || last - y < 14) return null;
        last = y;
        return (
          <span key={hz} style={{ top: y }}>
            {hz < 1000 ? hz : `${hz / 1000}k`}
          </span>
        );
      })}
      <span className="wv-unit">Hz</span>
    </div>
  );
}

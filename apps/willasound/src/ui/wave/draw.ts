/** Drawing of the waveform. */
import { readPeaks, readSound } from "../../model/audio";
import { dbToGain, type Sound } from "../../model/types";
import type { State } from "../../state/store";
import { cssColor } from "../time/canvas";
import { readLevels } from "./energy";

/** Space above and below each channel, in CSS px. */
const MARGIN = 6;
export interface LaneBox {
  top: number;
  height: number;
  mid: number;
  /** Distance from the middle to full scale, before vertical zoom. */
  half: number;
}
export const laneBox = (channel: number, channels: number, height: number): LaneBox => {
  const h = height / channels,
    top = channel * h;
  return { top, height: h, mid: top + h / 2, half: Math.max(1, h / 2 - MARGIN) };
};

const MARKS = [0, -3, -6, -9, -12, -18, -24, -30, -36, -42, -48, -54, -60, -66];
/** Levels to label, as distances from the middle, with room between them. */
export const levelMarks = (half: number, gain: number): { db: number; y: number }[] => {
  const out: { db: number; y: number }[] = [];
  for (const db of MARKS) {
    const y = dbToGain(db) * half * gain;
    if (y > half + 0.5) continue;
    if (y < 13) break;
    if (!out.length || out[out.length - 1].y - y >= 13) out.push({ db, y });
  }
  return out;
};

/** The gain being tried out on the selection, 1 when none is. */
export interface Preview {
  from: number;
  to: number;
  gain: number;
}

export const drawWave = (
  ctx: CanvasRenderingContext2D,
  s: State,
  sound: Sound,
  preview: Preview | null,
  width: number,
  height: number,
  dpr: number,
) => {
  const { from, per } = s.waveZoom,
    // From here on one unit is one device pixel, so that every column is sharp.
    step = per / dpr,
    columns = Math.ceil(width * dpr),
    first = Math.floor(from / step),
    end = Math.min(columns, Math.ceil(sound.length / step - first)),
    base = cssColor("var(--s-wave)"),
    body = cssColor("color-mix(in srgb, var(--s-wave) 68%, black)"),
    grid = cssColor("var(--s-grid)");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (end < columns) {
    ctx.fillStyle = cssColor("var(--w-sunken)");
    ctx.fillRect(Math.max(0, end), 0, columns, height * dpr);
  }
  for (let c = 0; c < sound.channels; c++) {
    const lane = laneBox(c, sound.channels, height),
      mid = Math.round(lane.mid * dpr),
      reach = lane.half * dpr,
      scale = reach * s.waveGain,
      active = sound.channels === 1 || s.waveChannels[c],
      gainAt = (at: number) =>
        preview && active && at >= preview.from && at < preview.to ? preview.gain : 1;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, lane.top * dpr, columns, lane.height * dpr);
    ctx.clip();
    ctx.fillStyle = grid;
    for (const { y } of levelMarks(lane.half, s.waveGain))
      for (const side of [-1, 1]) ctx.fillRect(0, mid + Math.round(side * y * dpr), columns, 1);
    if (c) ctx.fillRect(0, Math.round(lane.top * dpr), columns, Math.max(1, Math.round(dpr)));
    ctx.globalAlpha = active ? 1 : 0.3;
    if (step >= 1) {
      const start = first * step,
        peaks = readPeaks(sound, c, start, step, end),
        levels = readLevels(sound, c, start, step, end),
        inner = new Path2D();
      ctx.beginPath();
      for (let x = 0; x < end; x++) {
        const g = gainAt(start + x * step) * scale;
        let lo = peaks[x * 2],
          hi = peaks[x * 2 + 1];
        const level = Math.min(levels[x], Math.max(-lo, hi)) * g;
        // Reaches the column before it, so that steep parts stay connected.
        if (x) {
          lo = Math.min(lo, peaks[x * 2 - 1]);
          hi = Math.max(hi, peaks[x * 2 - 2]);
        }
        const top = Math.round(mid - hi * g),
          bottom = Math.round(mid - lo * g);
        ctx.rect(x, top, 1, Math.max(1, bottom - top));
        if (level >= 1) inner.rect(x, Math.round(mid - level), 1, Math.round(level * 2));
      }
      ctx.fillStyle = base;
      ctx.fill();
      ctx.fillStyle = body;
      ctx.fill(inner);
    } else {
      const a = Math.max(0, Math.floor(from) - 1),
        b = Math.min(sound.length, Math.ceil(from + width * per) + 2),
        data = readSound(sound, a, b)[c],
        x = (i: number) => (a + i - from) / step,
        y = (i: number) => mid - data[i] * scale * gainAt(a + i);
      ctx.beginPath();
      for (let i = 0; i < data.length; i++) ctx.lineTo(x(i), y(i));
      ctx.strokeStyle = base;
      ctx.lineWidth = 1.5 * dpr;
      ctx.lineJoin = "round";
      ctx.stroke();
      if (per < 1 / 6) {
        const r = Math.min(4, 0.4 / per / 2) * dpr;
        ctx.beginPath();
        for (let i = 0; i < data.length; i++) {
          ctx.moveTo(x(i) + r, y(i));
          ctx.arc(x(i), y(i), r, 0, Math.PI * 2);
        }
        ctx.fillStyle = base;
        ctx.fill();
      }
    }
    ctx.restore();
  }
};

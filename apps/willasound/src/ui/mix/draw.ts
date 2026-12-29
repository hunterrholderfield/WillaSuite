/** Draws the timeline: rows, clips with their waveforms, automation and whatever is being dragged. */

import { readPeaks } from "../../model/audio";
import { type Clip, dbToGain, fadeGain, laneValue, soundById, type Track } from "../../model/types";
import { getRecording, getRecordStart } from "../../state/transport";
import { cssColor } from "../time/canvas";
import { ticks } from "../time/ticks";
import {
  type Box,
  clipBox,
  fadeHandles,
  gainY,
  type LaneView,
  laneView,
  type Scene,
  TITLE,
  waveBox,
  xOf,
} from "./geometry";

export interface Overlay {
  /** The clip under the pointer. */
  hover: string | null;
  /** A selection box, in canvas px. */
  box: Box | null;
  /** Where dropped things would go. A row past the last one means a new track. */
  drop: { row: number; at: number } | null;
  /** A value next to the pointer during a drag. */
  badge: { x: number; y: number; text: string } | null;
}

const tint = (color: number, amount: number) =>
  cssColor(`color-mix(in srgb, var(--track-${color}) ${amount}%, var(--w-surface))`);

export const drawTimeline = (ctx: CanvasRenderingContext2D, s: Scene, o: Overlay, dpr: number) => {
  const { project, trackHeight: H, width, height } = s,
    font = getComputedStyle(ctx.canvas).fontFamily,
    first = Math.max(0, Math.floor(s.top / H)),
    last = Math.min(project.tracks.length, Math.ceil((s.top + height) / H)),
    soloed = project.tracks.some((t) => t.solo && t.kind === "audio");

  for (let row = first; row < last; row++) {
    const y = row * H - s.top;
    if (project.tracks[row].id === s.track) {
      ctx.fillStyle = cssColor("color-mix(in srgb, var(--w-ink) 4%, var(--s-canvas))");
      ctx.fillRect(0, y, width, H - 1);
    }
    ctx.fillStyle = cssColor("var(--w-line)");
    ctx.fillRect(0, y + H - 1, width, 1);
  }
  const bottom = Math.min(height, last * H - s.top);
  ctx.fillStyle = cssColor("var(--s-grid)");
  for (const t of ticks(project, s.timeFormat, s.mixZoom, width)) {
    ctx.globalAlpha = t.major ? 1 : 0.45;
    ctx.fillRect(Math.round(t.x), 0, 1, bottom);
  }
  ctx.globalAlpha = 1;

  for (let row = first; row < last; row++) {
    const track = project.tracks[row],
      lane = laneView(s, row),
      quiet = track.mute || (soloed && !track.solo && track.kind === "audio");
    // Selected clips come last, so that their handles are never covered.
    const order = [false, true].flatMap((on) =>
      track.clips.filter((c) => s.clips.includes(c.id) === on),
    );
    for (const c of order) {
      const b = clipBox(s, row, c);
      if (b.x > width || b.x + b.w < 0) continue;
      ctx.globalAlpha = quiet || c.muted ? 0.42 : 1;
      drawClip(ctx, s, track, c, b, {
        chosen: s.clips.includes(c.id),
        hover: o.hover === c.id,
        lane: !!lane,
        dpr,
        font,
      });
    }
    ctx.globalAlpha = 1;
    if (track.armed) drawTake(ctx, s, track, row, dpr);
    if (lane) drawLane(ctx, s, lane, row, font);
  }

  if (s.mixSel.to > s.mixSel.from) {
    const x = xOf(s, s.mixSel.from);
    ctx.fillStyle = cssColor("var(--s-select)");
    ctx.fillRect(x, 0, Math.max(1, xOf(s, s.mixSel.to) - x), height);
  }
  ctx.fillStyle = cssColor("var(--w-accent)");
  ctx.globalAlpha = 0.45;
  for (const m of project.markers) {
    const x = xOf(s, m.at);
    if (x >= 0 && x <= width) ctx.fillRect(Math.round(x), 0, 1, height);
  }
  ctx.globalAlpha = 1;

  if (o.drop) {
    const x = xOf(s, o.drop.at),
      row = Math.min(o.drop.row, project.tracks.length),
      y = row * H - s.top;
    ctx.fillStyle = cssColor("var(--w-accent)");
    ctx.globalAlpha = 0.14;
    ctx.fillRect(0, y, width, H - 1);
    ctx.globalAlpha = 1;
    ctx.fillRect(x - 1, y, 2, H - 1);
    ctx.font = `600 12px ${font}`;
    ctx.textBaseline = "middle";
    ctx.fillText(project.tracks[row] ? "Drop here" : "Drop on a new track", x + 8, y + H / 2);
  }
  if (o.box) {
    ctx.fillStyle = ctx.strokeStyle = cssColor("var(--w-accent)");
    ctx.globalAlpha = 0.12;
    ctx.fillRect(o.box.x, o.box.y, o.box.w, o.box.h);
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
    ctx.strokeRect(o.box.x + 0.5, o.box.y + 0.5, o.box.w, o.box.h);
  }
  if (o.badge) {
    ctx.font = `600 12px ${font}`;
    const w = ctx.measureText(o.badge.text).width + 14,
      x = Math.max(4, Math.min(width - w - 4, o.badge.x + 14)),
      y = Math.max(4, o.badge.y - 30);
    ctx.fillStyle = cssColor("var(--w-ink)");
    ctx.beginPath();
    ctx.roundRect(x, y, w, 22, 6);
    ctx.fill();
    ctx.fillStyle = cssColor("var(--w-page)");
    ctx.textBaseline = "middle";
    ctx.fillText(o.badge.text, x + 7, y + 11.5);
  }
};

const drawClip = (
  ctx: CanvasRenderingContext2D,
  s: Scene,
  track: Track,
  c: Clip,
  b: Box,
  o: { chosen: boolean; hover: boolean; lane: boolean; dpr: number; font: string },
) => {
  const sound = soundById(s.project, c.sound),
    color = cssColor(`var(--track-${track.color})`),
    wave = waveBox(b),
    alpha = ctx.globalAlpha,
    from = Math.max(0, b.x),
    to = Math.min(s.width, b.x + b.w);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(b.x, b.y, Math.max(2, b.w), b.h, Math.min(5, b.w / 5));
  ctx.clip();
  // Lets a clip underneath show through, so both sides of a crossfade can be read.
  ctx.globalAlpha = alpha * 0.8;
  ctx.fillStyle = tint(track.color, o.chosen ? 26 : 16);
  ctx.fillRect(from, b.y, to - from, b.h);
  if (sound) {
    ctx.globalAlpha = alpha * (o.lane ? 0.4 : 1);
    ctx.fillStyle = color;
    const split = sound.channels === 2 && wave.h >= 52,
      h = split ? wave.h / 2 : wave.h;
    for (let ch = 0; ch < (split ? 2 : 1); ch++)
      drawWave(ctx, s, c, sound, ch, { x: b.x, w: b.w, y: wave.y + ch * h, h }, from, to, o.dpr);
    ctx.globalAlpha = alpha;
  }

  drawFade(ctx, s, c, wave);
  ctx.fillStyle = o.chosen ? color : tint(track.color, 38);
  ctx.fillRect(from, b.y, to - from, TITLE);
  if (b.w > 26) {
    ctx.fillStyle = cssColor(o.chosen ? "var(--w-surface)" : "var(--w-ink)");
    ctx.font = `600 12px ${o.font}`;
    ctx.textBaseline = "middle";
    // The name stays in view while part of a long clip is.
    ctx.fillText(
      c.muted ? `${c.name} (muted)` : c.name,
      Math.max(b.x, 0) + 7,
      b.y + TITLE / 2 + 0.5,
    );
  }
  if (!o.lane && b.w >= 40 && (o.chosen || c.gain !== 0)) {
    const y = Math.round(gainY(wave, c.gain));
    ctx.fillStyle = cssColor("var(--w-ink)");
    ctx.globalAlpha = alpha * (o.chosen ? 0.75 : 0.4);
    ctx.fillRect(from, y, to - from, 1);
    ctx.globalAlpha = alpha;
  }
  ctx.restore();

  if (o.chosen) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(
      b.x + 0.75,
      b.y + 0.75,
      Math.max(1, b.w - 1.5),
      b.h - 1.5,
      Math.min(4.5, b.w / 5),
    );
    ctx.stroke();
  }
  if ((o.chosen || o.hover) && b.w >= 40 && b.h > 40) {
    const f = fadeHandles(s, b, c);
    ctx.lineWidth = 1.5;
    ctx.fillStyle = cssColor("var(--w-surface)");
    ctx.strokeStyle = cssColor("var(--w-ink)");
    for (const x of [f.in, f.out]) {
      ctx.beginPath();
      ctx.arc(x, f.y, 4, 0, 7);
      ctx.fill();
      ctx.stroke();
    }
  }
};

/** The waveform as it will sound: with the clip's gain and fades. */
const drawWave = (
  ctx: CanvasRenderingContext2D,
  s: Scene,
  c: Clip,
  sound: Parameters<typeof readPeaks>[0],
  ch: number,
  box: Box,
  from: number,
  to: number,
  dpr: number,
) => {
  // Columns sit on whole device pixels, so they do not shimmer while scrolling.
  const col = 1 / dpr,
    x0 = Math.floor(from * dpr) / dpr,
    n = Math.ceil((to - x0) / col),
    per = s.mixZoom.per * col,
    start = s.mixZoom.from + x0 * s.mixZoom.per - c.start;
  if (n <= 0) return;
  const peaks = readPeaks(sound, ch, c.offset + start, per, n),
    mid = box.y + box.h / 2,
    half = box.h / 2 - 2,
    gain = dbToGain(c.gain),
    fades = c.fadeIn.length > 0 || c.fadeOut.length > 0;
  if (fades || gain !== 1)
    for (let i = 0; i < n; i++) {
      let g = gain;
      const at = start + (i + 0.5) * per,
        left = c.length - at;
      if (at < c.fadeIn.length) g *= fadeGain(c.fadeIn.shape, at / c.fadeIn.length);
      if (left < c.fadeOut.length) g *= fadeGain(c.fadeOut.shape, left / c.fadeOut.length);
      peaks[i * 2] *= g;
      peaks[i * 2 + 1] *= g;
    }
  const y = (v: number) => mid - Math.max(-1, Math.min(1, v)) * half;
  ctx.beginPath();
  for (let i = 0; i < n; i++) ctx.lineTo(x0 + i * col, y(peaks[i * 2 + 1]) - 0.5);
  for (let i = n - 1; i >= 0; i--) ctx.lineTo(x0 + i * col, y(peaks[i * 2]) + 0.5);
  ctx.fill();
};

const drawFade = (ctx: CanvasRenderingContext2D, s: Scene, c: Clip, b: Box) => {
  for (const [fade, dir, x] of [
    [c.fadeIn, 1, b.x],
    [c.fadeOut, -1, b.x + b.w],
  ] as const) {
    const w = fade.length / s.mixZoom.per;
    if (w < 1) continue;
    const steps = Math.min(64, Math.ceil(w / 2)),
      alpha = ctx.globalAlpha;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++)
      ctx.lineTo(x + (dir * w * i) / steps, b.y + b.h * (1 - fadeGain(fade.shape, i / steps)));
    ctx.strokeStyle = cssColor("var(--w-ink)");
    ctx.globalAlpha = alpha * 0.65;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.lineTo(x, b.y);
    ctx.closePath();
    ctx.fillStyle = cssColor("var(--s-canvas)");
    ctx.globalAlpha = alpha * 0.55;
    ctx.fill();
    ctx.globalAlpha = alpha;
  }
};

const drawLane = (
  ctx: CanvasRenderingContext2D,
  s: Scene,
  lane: LaneView,
  row: number,
  font: string,
) => {
  const { points, yOf } = lane;
  ctx.strokeStyle = ctx.fillStyle = cssColor("var(--w-ink)");
  ctx.lineWidth = 1.75;
  ctx.beginPath();
  if (!points.length) {
    ctx.setLineDash([5, 5]);
    ctx.moveTo(0, yOf(lane.value));
    ctx.lineTo(s.width, yOf(lane.value));
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    // Straight in value is a curve on a fader or frequency scale, so the line is sampled.
    ctx.moveTo(0, yOf(laneValue(points, s.mixZoom.from)));
    const xs = points.map((p) => xOf(s, p.at));
    for (let i = 0; i < points.length; i++) {
      const a = i ? Math.max(0, xs[i - 1]) : 0;
      if (i && xs[i] > 0 && a < s.width && points[i].value !== points[i - 1].value)
        for (let x = a + 6; x < Math.min(xs[i], s.width); x += 6)
          ctx.lineTo(x, yOf(laneValue(points, s.mixZoom.from + x * s.mixZoom.per)));
      if (xs[i] >= 0 && xs[i] <= s.width) ctx.lineTo(xs[i], yOf(points[i].value));
    }
    ctx.lineTo(s.width, yOf(laneValue(points, s.mixZoom.from + s.width * s.mixZoom.per)));
    ctx.stroke();
    ctx.lineWidth = 1.75;
    for (let i = 0; i < points.length; i++) {
      if (xs[i] < -6 || xs[i] > s.width + 6) continue;
      ctx.beginPath();
      ctx.arc(xs[i], yOf(points[i].value), 4.5, 0, 7);
      ctx.fillStyle = cssColor("var(--w-surface)");
      ctx.fill();
      ctx.stroke();
    }
  }
  // Names the lane at the right, over a patch that keeps it readable.
  ctx.font = `600 11px ${font}`;
  const w = ctx.measureText(lane.label).width + 12,
    y = row * s.trackHeight - s.top + 6;
  ctx.fillStyle = cssColor("var(--w-surface)");
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.roundRect(s.width - w - 6, y - 4, w, 17, 5);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = cssColor("var(--w-ink-soft)");
  ctx.textBaseline = "middle";
  ctx.fillText(lane.label, s.width - w, y + 5);
};

/** The recording in progress on an armed track. */
const drawTake = (
  ctx: CanvasRenderingContext2D,
  s: Scene,
  track: Track,
  row: number,
  dpr: number,
) => {
  const take = getRecording();
  if (!take) return;
  const at = getRecordStart(),
    b = {
      x: xOf(s, at),
      y: row * s.trackHeight - s.top + 2,
      w: take.length() / s.mixZoom.per,
      h: s.trackHeight - 5,
    },
    from = Math.max(0, b.x),
    to = Math.min(s.width, b.x + b.w),
    hot = cssColor("var(--s-hot)");
  if (to <= from) return;
  ctx.fillStyle = cssColor("color-mix(in srgb, var(--s-hot) 18%, var(--w-surface))");
  ctx.fillRect(from, b.y, to - from, b.h);
  ctx.fillStyle = hot;
  ctx.fillRect(from, b.y, to - from, 3);
  const wave = waveBox(b),
    lines = track.input.length,
    h = wave.h / lines,
    col = 1 / dpr;
  track.input.forEach((channel, i) => {
    const peaks = take.peaks(channel),
      mid = wave.y + h * (i + 0.5),
      half = h / 2 - 2;
    for (let x = from; x < to; x += col) {
      const a = Math.floor(((x - b.x) * s.mixZoom.per) / 256),
        z = Math.max(a + 1, Math.floor(((x + col - b.x) * s.mixZoom.per) / 256));
      let lo = 0,
        hi = 0;
      for (let k = a; k < z && k * 2 + 1 < peaks.length; k++) {
        lo = Math.min(lo, peaks[k * 2]);
        hi = Math.max(hi, peaks[k * 2 + 1]);
      }
      ctx.fillRect(x, mid - hi * half - 0.5, col, (hi - lo) * half + 1);
    }
  });
};

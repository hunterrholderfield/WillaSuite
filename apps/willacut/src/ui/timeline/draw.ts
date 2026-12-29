import { hasSourceTime } from "../../core/edit";
import { TRANSITIONS } from "../../core/effects";
import { clipEnd, fadeAt, sample, sourceTime, toSeconds, transitionSpan } from "../../core/time";
import type { Clip, Sequence, Track, Transition } from "../../core/types";
import { media } from "../../engine/media";
import { get } from "../../state/store";
import {
  clipBox,
  fadeHandles,
  firstFrom,
  type Hit,
  hasBody,
  keyRowY,
  lineOf,
  lineY,
  otherKeys,
  STRIP,
  showsLine,
  trackIn,
} from "./hit";
import { type Palette, palette } from "./palette";
import { type Row, shown, view } from "./view";

const FONT = '"Atkinson Hyperlegible Next Variable", sans-serif';

interface Paint {
  ctx: CanvasRenderingContext2D;
  c: Palette;
  seq: Sequence;
  zoom: number;
  scrollX: number;
  width: number;
  selected: Set<string>;
  landing: Set<string>;
  offline: Set<string>;
  hover: Hit | null;
}

/** Fits a canvas to its size on the screen. Returns its context, scaled to CSS px. */
export function prepare(canvas: HTMLCanvasElement, width: number, height: number) {
  const ratio = window.devicePixelRatio || 1;
  const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return ctx;
}

/** Draws all tracks. Only clips that are in view are touched. */
export function drawTracks(canvas: HTMLCanvasElement) {
  const v = view();
  const { width, layout } = v;
  if (!width) return;
  const ctx = prepare(canvas, width, layout.height);
  const s = get();
  const p: Paint = {
    ctx,
    c: palette(),
    seq: shown(),
    zoom: s.zoom,
    scrollX: s.scrollX,
    width,
    selected: new Set(s.selection),
    landing: new Set(v.landing),
    offline: new Set(s.offline),
    hover: v.hover,
  };
  const { c, seq } = p;
  const px = (f: number) => f * p.zoom - p.scrollX;
  ctx.fillStyle = c.sunken;
  for (const row of layout.rows) ctx.fillRect(0, row.top, width, row.height - 1);
  const { range } = seq;
  if (range.in !== null || range.out !== null) {
    ctx.globalAlpha = 0.07;
    ctx.fillStyle = c.accent;
    const from = Math.max(0, px(range.in ?? 0));
    const to = range.out === null ? width : Math.min(width, px(range.out));
    if (to > from) ctx.fillRect(from, 0, to - from, layout.height);
    ctx.globalAlpha = 1;
  }
  for (const row of layout.rows) {
    const track = trackIn(seq, row);
    if (!track) continue;
    drawTrack(p, row, track);
    if (track.locked) hatch(p, row);
  }

  const over = v.dropOn;
  if (over && "trackId" in over) {
    const row = layout.rows.find((r) => r.id === over.trackId);
    if (row) {
      ctx.fillStyle = c.cut;
      ctx.fillRect(px(over.frame) - 7, row.top, 14, row.height - 1);
    }
  }

  for (const m of seq.markers) {
    const x = Math.round(px(m.frame));
    if (x < 0 || x > width) continue;
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = m.color;
    ctx.fillRect(x, 0, 1, layout.height);
    ctx.globalAlpha = 1;
  }
  if (v.snapAt !== null) {
    const x = Math.round(px(v.snapAt)) + 0.5;
    ctx.strokeStyle = c.accent;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    line(ctx, x, 0, x, layout.height);
    ctx.setLineDash([]);
  }
  if (v.cutting) drawCut(p, v.cutting, layout.rows);
  if (v.marquee) {
    const { x0, y0, x1, y1 } = v.marquee;
    const [x, y] = [Math.min(x0, x1) - p.scrollX, Math.min(y0, y1)];
    const [w, h] = [Math.abs(x1 - x0), Math.abs(y1 - y0)];
    ctx.fillStyle = c.accent;
    ctx.globalAlpha = 0.14;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = c.accent;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w, h);
  }
}

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function hatch(p: Paint, row: Row) {
  const { ctx } = p;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, row.top, p.width, row.height - 1);
  ctx.clip();
  ctx.fillStyle = p.c.sunken;
  ctx.globalAlpha = 0.35;
  ctx.fillRect(0, row.top, p.width, row.height);
  ctx.globalAlpha = 0.22;
  ctx.strokeStyle = p.c.ink;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const from = -(p.scrollX % 10) - row.height;
  for (let x = from; x < p.width; x += 10) {
    ctx.moveTo(x, row.top + row.height);
    ctx.lineTo(x + row.height, row.top);
  }
  ctx.stroke();
  ctx.restore();
}

/** The line a cut would make, through the clips it would cut. */
function drawCut(p: Paint, cut: { frame: number; ids: string[] }, rows: Row[]) {
  const { ctx, c } = p;
  const ids = new Set(cut.ids);
  const x = Math.round(cut.frame * p.zoom - p.scrollX);
  for (const row of rows) {
    const track = trackIn(p.seq, row);
    if (!track?.clips.some((k) => ids.has(k.id))) continue;
    const { y, h } = clipBox(row);
    ctx.fillStyle = c.surface;
    ctx.fillRect(x - 2, y, 5, h);
    ctx.fillStyle = c.cut;
    for (let at = y; at < y + h; at += 6) ctx.fillRect(x, at, 1, Math.min(4, y + h - at));
  }
}

function drawTrack(p: Paint, row: Row, track: Track) {
  const { clips } = track;
  const dim = track.muted ? 0.4 : 1;
  const end = (p.scrollX + p.width) / p.zoom;
  let last = -1;
  const lifted: Clip[] = [];
  for (let i = firstFrom(clips, p.scrollX / p.zoom); i < clips.length; i++) {
    const clip = clips[i];
    if (clip.start > end) break;
    if (p.landing.has(clip.id)) lifted.push(clip);
    const w = clip.length * p.zoom;
    if (w < 2) {
      // Clips narrower than a pixel share it.
      const x = Math.floor(clip.start * p.zoom - p.scrollX);
      if (x === last) continue;
      last = x;
      p.ctx.globalAlpha = dim;
      p.ctx.fillStyle = p.selected.has(clip.id) ? p.c.accent : p.c[colorOf(track, clip)];
      p.ctx.fillRect(x, row.top + 1, 1, row.height - 3);
      p.ctx.globalAlpha = 1;
      continue;
    }
    drawClip(p, row, track, clip, clip.enabled ? dim : dim * 0.4);
  }
  for (const tr of track.transitions) drawTransition(p, row, track, tr);
  for (const clip of lifted) {
    const { y, h } = clipBox(row);
    const x = clip.start * p.zoom - p.scrollX;
    p.ctx.strokeStyle = p.c.cut;
    p.ctx.lineWidth = 2;
    box(p.ctx, x + 1, y + 1, Math.max(1, clip.length * p.zoom - 2), h - 3, 4);
    p.ctx.stroke();
  }
}

const colorOf = (track: Track, clip: Clip): "audio" | "video" | "title" | "solid" | "adjust" =>
  track.kind === "audio" ? "audio" : clip.kind === "media" ? "video" : clip.kind;

function box(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 3));
}

function drawClip(p: Paint, row: Row, track: Track, clip: Clip, alpha: number) {
  const { ctx, c } = p;
  const x = clip.start * p.zoom - p.scrollX;
  const w = clip.length * p.zoom;
  const { y, h } = clipBox(row);
  const selected = p.selected.has(clip.id);
  const offline = clip.mediaId !== null && p.offline.has(clip.mediaId);
  // A hair of space between touching clips makes the cut visible.
  const inner = Math.max(1, w - 1);
  // Very long clips are drawn only a little past the view, which canvas handles much better.
  const from = Math.max(-20, x);
  const to = Math.min(p.width + 20, x + inner);
  if (to <= from) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  box(ctx, from, y, to - from, h - 1, 4);
  ctx.fillStyle = offline ? c.surface : c[colorOf(track, clip)];
  ctx.fill();
  const body = hasBody(row);
  if (w > 5) {
    ctx.clip();
    if (body && clip.kind === "solid") {
      ctx.fillStyle = clip.color;
      ctx.fillRect(from, y + STRIP, to - from, h - STRIP);
    }
    if (body && clip.kind === "title" && clip.title) drawTitle(p, row, clip, from);
    if (body && offline) drawOffline(p, row, from, to);
    else if (body && clip.kind === "media") {
      if (track.kind === "video") drawPictures(p, row, clip);
      else drawWave(p, row, clip, Math.max(0, x), Math.min(p.width, x + inner));
    }
    if (body) drawFades(p, row, clip, x, inner);
    if (selected) {
      ctx.fillStyle = c.accent;
      ctx.fillRect(from, y, to - from, body ? STRIP : h);
    }
    if (w > 18) drawName(p, row, clip, x, inner, selected, offline);
  }
  if (selected) {
    ctx.strokeStyle = c.accent;
    ctx.lineWidth = w > 6 ? 3 : 1;
    box(ctx, from, y, to - from, h - 1, 4);
    ctx.stroke();
  }
  if (p.landing.size === 0 && p.hover?.on === "clip" && p.hover.id === clip.id && w > 5) {
    const { part } = p.hover;
    if (part === "start" || part === "end") {
      ctx.fillStyle = selected ? c.onAccent : c.ink;
      ctx.fillRect(part === "start" ? x + 1 : x + inner - 4, y + h / 2 - 9, 3, 18);
    }
  }
  if (body) drawLevel(p, row, track, clip, x, inner, selected);
  if (body && (selected || (p.hover?.on === "clip" && p.hover.id === clip.id))) {
    const fades = fadeHandles(row, clip, x, w, p.zoom);
    if (fades && !track.locked)
      for (const at of [fades.in, fades.out]) {
        ctx.beginPath();
        ctx.arc(at, fades.y, 4, 0, 7);
        ctx.fillStyle = c.surface;
        ctx.fill();
        ctx.strokeStyle = c.ink;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
  }
  ctx.restore();
}

function drawName(
  p: Paint,
  row: Row,
  clip: Clip,
  x: number,
  w: number,
  selected: boolean,
  offline: boolean,
) {
  const { ctx, c } = p;
  const mid = hasBody(row) ? row.top + 1 + STRIP / 2 : row.top + row.height / 2;
  const ink = selected ? c.onAccent : c.ink;
  ctx.textBaseline = "middle";
  ctx.font = `550 11.5px ${FONT}`;
  ctx.fillStyle = ink;
  // The name stays readable while the clip's start is scrolled away.
  ctx.fillText(clip.name, Math.max(x, 0) + 6, mid + 0.5);
  if (w < 70) return;
  const badges: string[] = [];
  if (clip.effects.length) badges.push("fx");
  if (clip.reverse || clip.speed !== 1)
    badges.push(`${clip.reverse ? "-" : ""}${Math.round(clip.speed * 1000) / 10}%`);
  if (offline) badges.push("Offline");
  ctx.font = `650 10.5px ${FONT}`;
  let right = Math.min(p.width, x + w) - 4;
  for (const text of badges) {
    const wide = ctx.measureText(text).width + 8;
    if (right - wide < Math.max(x, 0) + 30) break;
    const bad = text === "Offline";
    ctx.fillStyle = bad ? c.danger : selected ? c.onAccent : c.surface;
    box(ctx, right - wide, mid - 6, wide, 12, 3);
    ctx.fill();
    ctx.fillStyle = bad ? c.surface : selected ? c.accent : c.ink;
    ctx.fillText(text, right - wide + 4, mid + 0.5);
    right -= wide + 3;
  }
}

function drawTitle(p: Paint, row: Row, clip: Clip, from: number) {
  const { ctx, c } = p;
  ctx.fillStyle = c.ink;
  ctx.globalAlpha *= 0.75;
  ctx.textBaseline = "middle";
  ctx.font = `600 ${Math.min(16, (row.height - STRIP) * 0.42)}px ${FONT}`;
  const y = row.top + STRIP + (row.height - STRIP) / 2;
  ctx.fillText(clip.title!.text.replace(/\s+/g, " "), Math.max(from, 0) + 6, y);
  ctx.globalAlpha /= 0.75;
}

function drawOffline(p: Paint, row: Row, from: number, to: number) {
  const { ctx } = p;
  ctx.strokeStyle = p.c.danger;
  ctx.globalAlpha *= 0.35;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const bottom = row.top + row.height;
  const tall = row.height - STRIP;
  for (let x = from - (((from + p.scrollX) % 8) + 8) - tall; x < to; x += 8) {
    ctx.moveTo(x, bottom);
    ctx.lineTo(x + tall, bottom - tall);
  }
  ctx.stroke();
  ctx.globalAlpha /= 0.35;
}

/** Small pictures along the clip, each at the time its left side stands for. */
function drawPictures(p: Paint, row: Row, clip: Clip) {
  const ref = get().project.media.find((m) => m.id === clip.mediaId);
  if (!ref) return;
  const { ctx } = p;
  const top = row.top + 1 + STRIP;
  const h = row.height - 3 - STRIP;
  const aspect = ref.width && ref.height ? ref.width / ref.height : 16 / 9;
  const wide = Math.max(12, h * aspect);
  const x = clip.start * p.zoom - p.scrollX;
  const w = clip.length * p.zoom;
  // Times are rounded to a step that only changes with zoom, so pictures are reused.
  const span = toSeconds(p.seq.rate, wide / p.zoom) * clip.speed;
  const step = 2 ** Math.floor(Math.log2(Math.max(0.25, span)));
  const still = !hasSourceTime(get().project, clip);
  for (let i = Math.max(0, Math.floor(-x / wide)); i * wide < w; i++) {
    const at = x + i * wide;
    if (at > p.width) break;
    const t = sourceTime(p.seq, clip, clip.start + (i * wide) / p.zoom);
    const picture = media.thumbnail(ref.id, still ? 0 : Math.round(t / step) * step);
    if (picture) ctx.drawImage(picture, at, top, wide - 1, h);
  }
}

/** The loudest sample under every pixel, with the clip's own volume, fades, speed and direction. */
function drawWave(p: Paint, row: Row, clip: Clip, from: number, to: number) {
  const peaks = clip.mediaId ? media.peaks(clip.mediaId) : null;
  if (!peaks) return;
  const { ctx, c } = p;
  const bottom = row.top + row.height - 2;
  const tall = row.height - STRIP - 6;
  const { volume } = clip.props;
  const gainAt = (v: number) => (v <= -60 ? 0 : 10 ** (v / 20));
  const steady = volume.keys.length ? null : gainAt(volume.value);
  const wide = toSeconds(p.seq.rate, 1 / p.zoom) * clip.speed * peaks.rate;
  ctx.fillStyle = c.ink;
  ctx.globalAlpha *= 0.62;
  ctx.beginPath();
  const hot: number[] = [];
  for (let x = Math.floor(from); x < to; x++) {
    const frame = (x + p.scrollX) / p.zoom;
    const t = sourceTime(p.seq, clip, frame) * peaks.rate;
    const first = Math.floor(clip.reverse ? t - wide : t);
    const last = Math.min(peaks.filled - 1, Math.max(first, Math.ceil(first + wide) - 1));
    const stride = Math.max(1, Math.floor((last - first) / 24));
    let peak = 0;
    for (let i = Math.max(0, first); i <= last; i += stride)
      if (peaks.data[i] > peak) peak = peaks.data[i];
    if (!peak) continue;
    const level = peak * (steady ?? gainAt(sample(volume, frame - clip.start)));
    const h = Math.min(1, level * fadeAt(clip, frame)) * tall;
    ctx.rect(x, bottom - h, 1, h);
    if (level > 1) hot.push(x);
  }
  ctx.fill();
  ctx.globalAlpha /= 0.62;
  ctx.fillStyle = c.danger;
  for (const x of hot) ctx.fillRect(x, bottom - tall, 1, 3);
}

function drawFades(p: Paint, row: Row, clip: Clip, x: number, w: number) {
  if (!clip.fadeIn && !clip.fadeOut) return;
  const { ctx, c } = p;
  const top = row.top + 1 + STRIP;
  const bottom = row.top + row.height - 2;
  const wedge = (edge: number, inner: number) => {
    ctx.beginPath();
    ctx.moveTo(edge, top);
    ctx.lineTo(inner, top);
    ctx.lineTo(edge, bottom);
    ctx.closePath();
    ctx.fillStyle = c.sunken;
    ctx.globalAlpha *= 0.7;
    ctx.fill();
    ctx.globalAlpha /= 0.7;
    ctx.strokeStyle = c.ink;
    ctx.lineWidth = 1;
    line(ctx, inner, top, edge, bottom);
  };
  if (clip.fadeIn) wedge(x, x + clip.fadeIn * p.zoom);
  if (clip.fadeOut) wedge(x + w, x + w - clip.fadeOut * p.zoom);
}

function diamond(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
}

/** The volume or opacity line, and the keyframes of a selected clip. */
function drawLevel(
  p: Paint,
  row: Row,
  track: Track,
  clip: Clip,
  x: number,
  w: number,
  selected: boolean,
) {
  const { ctx, c } = p;
  const a = lineOf(track, clip);
  const withLine = showsLine(row, w);
  const from = Math.max(0, x);
  const to = Math.min(p.width, x + w);
  if (withLine) {
    const y = (at: number) => lineY(row, sample(a, (at + p.scrollX) / p.zoom - clip.start));
    ctx.beginPath();
    ctx.moveTo(from, y(from));
    if (a.keys.length) for (let at = from + 3; at < to; at += 3) ctx.lineTo(at, y(at));
    ctx.lineTo(to, y(to));
    const hot = p.hover?.on === "clip" && p.hover.id === clip.id && p.hover.part === "line";
    if (track.kind === "video") {
      // Pictures behind the line can be any color, so it gets an outline.
      ctx.strokeStyle = c.surface;
      ctx.lineWidth = hot ? 4 : 3;
      ctx.stroke();
    }
    ctx.strokeStyle = c.ink;
    ctx.lineWidth = hot ? 2 : 1;
    ctx.stroke();
  }
  if (!selected) return;
  const chosen = new Set(get().keys);
  const dot = (t: number, y: number, on: boolean) => {
    if (t < 0 || t > clip.length) return;
    diamond(ctx, x + t * p.zoom, y, on ? 5 : 4);
    ctx.fillStyle = on ? c.cut : c.surface;
    ctx.fill();
    ctx.strokeStyle = c.ink;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  };
  if (withLine) for (const k of a.keys) dot(k.t, lineY(row, k.v), chosen.has(k.id));
  for (const [t, keys] of otherKeys(track, clip, withLine))
    dot(
      t,
      keyRowY(row),
      keys.some((k) => chosen.has(k.id)),
    );
}

function drawTransition(p: Paint, row: Row, track: Track, tr: Transition) {
  const span = transitionSpan(track, tr);
  if (!span) return;
  const x = span[0] * p.zoom - p.scrollX;
  const w = (span[1] - span[0]) * p.zoom;
  if (x > p.width || x + w < 0 || w < 2) return;
  const { ctx, c } = p;
  const selected = get().transition === tr.id;
  const top = hasBody(row) ? row.top + 1 + STRIP : row.top + row.height / 2;
  const h = row.top + row.height - 3 - top;
  ctx.save();
  box(ctx, x + 0.5, top + 0.5, w - 1, h, 3);
  ctx.globalAlpha = track.muted ? 0.4 : 0.88;
  ctx.fillStyle = c.surface;
  ctx.fill();
  ctx.globalAlpha = track.muted ? 0.5 : 1;
  ctx.save();
  ctx.clip();
  ctx.beginPath();
  ctx.moveTo(x, top + h);
  if (tr.right) {
    ctx.lineTo(x + w, top);
    ctx.lineTo(x + w, top + h);
  } else {
    ctx.lineTo(x, top);
    ctx.lineTo(x + w, top + h);
  }
  ctx.fillStyle = c[track.kind];
  ctx.fill();
  if (w > 60) {
    const label =
      TRANSITIONS.find((t) => t.id === tr.type)?.label ??
      (tr.type === "crossfade" ? "Crossfade" : tr.type);
    ctx.font = `600 10.5px ${FONT}`;
    ctx.textBaseline = "middle";
    ctx.fillStyle = c.ink;
    ctx.fillText(label, Math.max(x, 0) + 6, top + h / 2);
  }
  ctx.restore();
  ctx.strokeStyle = selected ? c.accent : c.ink;
  ctx.lineWidth = selected ? 2.5 : 1;
  box(ctx, x + 0.5, top + 0.5, w - 1, h, 3);
  ctx.stroke();
  ctx.restore();
}

/** The clips of a sequence that end after a frame and start before another. */
export const clipsBetween = (track: Track, from: number, to: number) =>
  track.clips.filter((c) => c.start < to && clipEnd(c) > from);

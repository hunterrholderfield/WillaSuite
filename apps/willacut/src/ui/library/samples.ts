import { makeClip, makeSequence, makeTitle, uid } from "../../core/factory";
import type { Clip, Sequence, TitleSpec } from "../../core/types";
import { Compositor, naturalSize, type Picture } from "../../engine/compositor";

/** Small pictures for the library, drawn by the same code that draws the film. */
let compositor: Compositor | null = null;

/** Two flat scenes, so that a change from one to the other is easy to see. */
function paint(sky: string, sun: string, far: string, near: string, sunX: number): Picture {
  const c = document.createElement("canvas");
  c.width = 480;
  c.height = 270;
  const ctx = c.getContext("2d");
  if (ctx) {
    const hill = (color: string, points: [number, number][]) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, 270);
      for (const [x, y] of points) ctx.lineTo(x, y);
      ctx.lineTo(480, 270);
      ctx.fill();
    };
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 480, 270);
    ctx.fillStyle = sun;
    ctx.beginPath();
    ctx.arc(sunX, 100, 38, 0, 7);
    ctx.fill();
    hill(far, [
      [0, 170],
      [110, 110],
      [210, 175],
      [330, 95],
      [480, 180],
    ]);
    hill(near, [
      [0, 225],
      [150, 175],
      [300, 230],
      [480, 190],
    ]);
  }
  return { source: c, width: 480, height: 270, key: `sample-${sky}` };
}

let scenes: Record<string, Picture> | null = null;
const getScenes = () => {
  scenes ??= {
    dusk: paint("#7B5C7E", "#EFC277", "#5A4163", "#3B2D45", 330),
    sea: paint("#8DB8B4", "#F4EBDC", "#4F827F", "#2C5353", 140),
    night: paint("#4C4654", "#5E5768", "#403A48", "#332E3A", 350),
  };
  return scenes;
};

const scene = (name: string, start: number, length: number): Clip =>
  makeClip({ name, kind: "media", mediaId: name, start, length });

const base = () => makeSequence({ width: 1920, height: 1080 });

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Draws a frame of a sample sequence, or part of it. False when the graphics card is not available. */
export function drawSample(to: HTMLCanvasElement, seq: Sequence, frame: number, part?: Box) {
  compositor ??= new Compositor();
  const ctx = to.getContext("2d");
  if (!compositor.available || !ctx) return false;
  const box = part ?? { x: 0, y: 0, w: seq.width, h: seq.height };
  const scale = Math.min(1, to.width / box.w);
  compositor.render(seq, [], frame, (clip) => getScenes()[clip.mediaId ?? ""] ?? null, {
    scale,
    captions: false,
  });
  const from = compositor.canvas;
  const k = from.width / seq.width;
  ctx.drawImage(from, box.x * k, box.y * k, box.w * k, box.h * k, 0, 0, to.width, to.height);
  return true;
}

export const CUT = 30;
/** Two scenes that meet at frame 30, with a transition of 20 frames around the cut. */
export function transitionSample(type: string): Sequence {
  const seq = base();
  const left = scene("dusk", 0, CUT);
  const right = scene("sea", CUT, CUT);
  seq.video[0].clips = [left, right];
  seq.video[0].transitions = [{ id: uid(), type, left: left.id, right: right.id, length: 20 }];
  return seq;
}

/** Where a ready-made title sits: distance from the edges as parts of the picture, or centered. */
export interface Spot {
  left?: number;
  bottom?: number;
  top?: number;
}

/** Turns a spot into an offset from the center, which depends on how large the text comes out. */
export function placeTitle(seq: Sequence, title: Partial<TitleSpec>, spot: Spot) {
  const clip = makeClip({ name: "", kind: "title", title: makeTitle(title) });
  const { width, height } = naturalSize(seq, clip, undefined);
  const place = { x: 0, y: 0 };
  if (spot.left !== undefined)
    place.x = Math.round(seq.width * spot.left + width / 2 - seq.width / 2);
  if (spot.top !== undefined)
    place.y = Math.round(seq.height * spot.top + height / 2 - seq.height / 2);
  if (spot.bottom !== undefined)
    place.y = Math.round(seq.height / 2 - seq.height * spot.bottom - height / 2);
  return { ...place, width, height };
}

/** A title over a scene, and the part of the picture worth showing at a small size. */
export function titleSample(title: Partial<TitleSpec>, spot: Spot): { seq: Sequence; part: Box } {
  const seq = base();
  const at = placeTitle(seq, title, spot);
  const clip = makeClip({ name: "", kind: "title", title: makeTitle(title), length: 90 });
  clip.props.x.value = at.x;
  clip.props.y.value = at.y;
  seq.video[0].clips = [scene("night", 0, 90)];
  seq.video[1].clips = [clip];
  const w = Math.min(1920, Math.max(760, at.width * 1.25, ((at.height * 16) / 9) * 1.35));
  const h = (w * 9) / 16;
  const inside = (v: number, size: number, max: number) => Math.min(max - size, Math.max(0, v));
  return {
    seq,
    part: {
      x: inside(960 + at.x - w / 2, w, 1920),
      y: inside(540 + at.y - h / 2, h, 1080),
      w,
      h,
    },
  };
}

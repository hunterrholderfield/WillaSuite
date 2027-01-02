import type { View } from "../../engine/engine";
import {
  around,
  cropOf,
  type Mapping,
  mapping,
  type Size,
  span,
  stageToUv,
  upright,
  uvToStage,
} from "../../model/geometry";
import type { Crop, Edits, Point } from "../../model/types";
import type { Look } from "../../state/store";

/** Turns places on the screen into places on the photo and back. Screen sizes are in CSS pixels. */
export interface Space {
  size: Size;
  up: Size;
  crop: Crop;
  map: Mapping;
  /** CSS pixels per photo pixel. */
  zoom: number;
  fit: number;
  /** Stage position at the top left of the area. */
  left: number;
  top: number;
  /** The part of the area that shows the photo. */
  box: { x: number; y: number; w: number; h: number };
  /** Long edge of the photo in CSS pixels, for the size of brushes. */
  long: number;
  toStage(x: number, y: number): Point;
  fromStage(x: number, y: number): Point;
  /** Spots are measured in long edges of the photo. */
  toSpot(x: number, y: number): Point;
  fromSpot(x: number, y: number): Point;
}

/** Zoomed in this far, people want to see single pixels. */
export const MAX_ZOOM = 16;

export const spaceOf = (
  size: Size,
  e: Edits,
  area: Size,
  look: Look,
  ratio: number,
  cropping: boolean,
  margin: number,
): Space => {
  const up = upright(size, e),
    crop = cropping ? around(size, e) : cropOf(size, e),
    map = mapping(size, e),
    cw = crop.w * up.w,
    ch = crop.h * up.h,
    room = { w: Math.max(40, area.w - margin * 2), h: Math.max(40, area.h - margin * 2) },
    // Small photos are not blown up.
    fit = Math.min(room.w / cw, room.h / ch, Math.max(1, 2 / ratio)),
    zoom = look.zoom ? look.zoom / ratio : fit,
    along = (pos: number, share: number, full: number, seen: number, at: number) => {
      const start = (pos - 0.5) * full,
        length = share * full,
        window = seen / zoom;
      // The photo stays in the middle when it fits, and never leaves an edge empty otherwise.
      if (length <= window) return start + (length - window) / 2;
      return Math.min(start + length - window, Math.max(start, start + at * length - window / 2));
    },
    left = along(crop.x, crop.w, up.w, area.w, look.x),
    top = along(crop.y, crop.h, up.h, area.h, look.y),
    [sx, sy] = span(size),
    x0 = Math.max(0, ((crop.x - 0.5) * up.w - left) * zoom),
    y0 = Math.max(0, ((crop.y - 0.5) * up.h - top) * zoom),
    x1 = Math.min(area.w, ((crop.x + crop.w - 0.5) * up.w - left) * zoom),
    y1 = Math.min(area.h, ((crop.y + crop.h - 0.5) * up.h - top) * zoom),
    snap = (v: number) => Math.round(v * ratio) / ratio,
    box = {
      x: snap(x0),
      y: snap(y0),
      w: Math.max(1 / ratio, snap(x1) - snap(x0)),
      h: Math.max(1 / ratio, snap(y1) - snap(y0)),
    },
    toStage = (x: number, y: number): Point => [left + x / zoom, top + y / zoom],
    fromStage = (x: number, y: number): Point => [(x - left) * zoom, (y - top) * zoom];
  return {
    size,
    up,
    crop,
    map,
    zoom,
    fit,
    left,
    top,
    box,
    long: Math.max(size.w, size.h) * zoom,
    toStage,
    fromStage,
    toSpot: (x, y) => {
      const [u, v] = stageToUv(map, ...toStage(x, y));
      return [u * sx, v * sy];
    },
    fromSpot: (x, y) => fromStage(...uvToStage(map, x / sx, y / sy)),
  };
};

/** The same part of the photo, for the engine. */
export const viewOf = (s: Space, ratio: number): View => ({
  x: s.left + s.box.x / s.zoom,
  y: s.top + s.box.y / s.zoom,
  step: 1 / (s.zoom * ratio),
  w: Math.max(1, Math.round(s.box.w * ratio)),
  h: Math.max(1, Math.round(s.box.h * ratio)),
});

/** Zooms so that the spot under the pointer stays where it is. */
export const zoomAt = (
  s: Space,
  area: Size,
  ratio: number,
  to: number,
  x: number,
  y: number,
): Look => {
  const zoom = Math.min(MAX_ZOOM, to) / ratio;
  if (zoom <= s.fit * 1.001) return { zoom: 0, x: 0.5, y: 0.5 };
  const [px, py] = s.toStage(x, y),
    mx = px - (x - area.w / 2) / zoom,
    my = py - (y - area.h / 2) / zoom;
  return {
    zoom: zoom * ratio,
    x: clamp01((mx / s.up.w + 0.5 - s.crop.x) / s.crop.w),
    y: clamp01((my / s.up.h + 0.5 - s.crop.y) / s.crop.h),
  };
};

export const panBy = (s: Space, area: Size, ratio: number, dx: number, dy: number): Look => {
  const [mx, my] = s.toStage(area.w / 2 - dx, area.h / 2 - dy);
  return {
    zoom: s.zoom * ratio,
    x: clamp01((mx / s.up.w + 0.5 - s.crop.x) / s.crop.w),
    y: clamp01((my / s.up.h + 0.5 - s.crop.y) / s.crop.h),
  };
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

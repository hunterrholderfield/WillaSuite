import { create } from "zustand";
import { mul } from "../core/geom";
import type { Matrix } from "../core/types";
import { get } from "../state/store";

/** How the stage is looked at. It is not part of the project. */
export interface ViewState {
  width: number;
  height: number;
  /** Screen pixels for one stage pixel. */
  zoom: number;
  cx: number;
  cy: number;
  /** Degrees. */
  turn: number;
  mirror: boolean;
  /** Keeps the whole stage in view when the window changes. */
  fitted: boolean;
}

export const useView = create<ViewState>(() => ({
  width: 1,
  height: 1,
  zoom: 1,
  cx: 960,
  cy: 540,
  turn: 0,
  mirror: false,
  fitted: true,
}));

/** Stage to screen, in CSS pixels. */
export function viewMatrix(v: ViewState = useView.getState()): Matrix {
  const a = (v.turn * Math.PI) / 180;
  const c = Math.cos(a) * v.zoom;
  const s = Math.sin(a) * v.zoom;
  const flip = v.mirror ? -1 : 1;
  return mul([flip * c, s, flip * -s, c, v.width / 2, v.height / 2], [1, 0, 0, 1, -v.cx, -v.cy]);
}

export function fit() {
  const { width, height } = useView.getState();
  const p = get().project;
  useView.setState({
    // Room is left below the sheet for its peg holes.
    zoom: Math.max(0.02, Math.min((width - 48) / p.width, (height - 48) / (p.height * 1.09))),
    cx: p.width / 2,
    cy: p.height * 0.5225,
    turn: 0,
    fitted: true,
  });
}

export function zoomBy(k: number, x?: number, y?: number) {
  const v = useView.getState();
  const zoom = Math.min(40, Math.max(0.02, v.zoom * k));
  const dx = (x ?? v.width / 2) - v.width / 2;
  const dy = (y ?? v.height / 2) - v.height / 2;
  // The point under the pointer stays where it is.
  const off = (z: number): [number, number] => {
    const a = (-v.turn * Math.PI) / 180;
    const fx = v.mirror ? -dx : dx;
    return [(fx * Math.cos(a) - dy * Math.sin(a)) / z, (fx * Math.sin(a) + dy * Math.cos(a)) / z];
  };
  const [ax, ay] = off(v.zoom);
  const [bx, by] = off(zoom);
  useView.setState({ zoom, cx: v.cx + ax - bx, cy: v.cy + ay - by, fitted: false });
}

export function panBy(dx: number, dy: number) {
  const v = useView.getState();
  const a = (-v.turn * Math.PI) / 180;
  const fx = v.mirror ? -dx : dx;
  useView.setState({
    cx: v.cx - (fx * Math.cos(a) - dy * Math.sin(a)) / v.zoom,
    cy: v.cy - (fx * Math.sin(a) + dy * Math.cos(a)) / v.zoom,
    fitted: false,
  });
}

/** Space plays when tapped, and moves the view when held while dragging. */
export const space = { held: false, used: false };

import type { Area, Cell, Drawing, Layer, Pose, Project, Shape, Stroke } from "./types";

let count = 0;
export const uid = () =>
  `${Date.now().toString(36)}${(count++).toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export const restPose = (px = 0, py = 0): Pose => ({
  x: 0,
  y: 0,
  rot: 0,
  sx: 1,
  sy: 1,
  alpha: 1,
  px,
  py,
});

export const makeStroke = (pts: number[], paint: string, sharp = false): Stroke => ({
  id: uid(),
  kind: "stroke",
  pts,
  paint,
  ...(sharp ? { sharp } : {}),
});
export const makeArea = (rings: number[][], paint: string): Area => ({
  id: uid(),
  kind: "area",
  rings,
  paint,
});

/** Adds a sheet to the project. */
export function addDrawing(p: Project, shapes: Shape[] = []): Drawing {
  const d: Drawing = { id: uid(), shapes };
  p.drawings[d.id] = d;
  return p.drawings[d.id];
}

/** Copies of shapes. The point lists are shared, because every edit replaces them as a whole. */
export const cloneShapes = (shapes: readonly Shape[]): Shape[] =>
  shapes.map((s) => ({ ...s, id: uid() }));

export const makeCell = (at: number, drawing: string | null, pose = restPose()): Cell => ({
  id: uid(),
  at,
  drawing,
  pose,
  tween: null,
});

export const makeLayer = (name: string): Layer => ({
  id: uid(),
  name,
  cells: [],
  visible: true,
  locked: false,
  alpha: 1,
  clip: false,
});

const COLORS = [
  "#26222b",
  "#fffdf7",
  "#e4563f",
  "#f29a3f",
  "#fbd061",
  "#7ccfae",
  "#2f8f83",
  "#5aa9e0",
  "#3c4fa3",
  "#8a5cc2",
  "#ee8fa8",
  "#a8673f",
  "#f3c48f",
  "#9aa3ad",
];

export function makeProject(): Project {
  const layer = makeLayer("Drawing");
  const p: Project = {
    app: "willatoon",
    version: 1,
    name: "Untitled",
    width: 1920,
    height: 1080,
    fps: 12,
    background: "#ffffff",
    length: 24,
    range: null,
    layers: [layer],
    camera: null,
    sounds: [],
    drawings: {},
    swatches: COLORS.map((color) => ({ id: uid(), color })),
    assets: [],
  };
  layer.cells.push(makeCell(0, addDrawing(p).id));
  return p;
}

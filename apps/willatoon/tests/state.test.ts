import { strToU8, zipSync } from "fflate";
import { beforeEach, expect, test } from "vitest";
import { bouncingBall } from "../src/core/example";
import { makeProject, makeStroke } from "../src/core/make";
import { packProject, readProject, unpackProject } from "../src/core/project";
import { runs, sheetGrid } from "../src/engine/export";
import { MediaStore } from "../src/engine/media";
import { frameKey } from "../src/engine/render";
import {
  addCamera,
  addLayer,
  addShapes,
  applySettings,
  bake,
  changePose,
  copy,
  duplicateLayer,
  keyHere,
  newDrawing,
  paste,
  recolorSwatch,
  removeRow,
  removeSwatch,
  setLength,
  setRange,
  setTween,
  unlink,
} from "../src/state/actions";
import { endGesture, get, loadProject, redo, set, undo } from "../src/state/store";
import { inkPoints } from "../src/ui/pen";

const line = () => makeStroke([0, 0, 4, 100, 0, 4], "#000000");
const cells = () => get().project.layers[0].cells;
const at = () => cells().map((c) => c.at);
const shapesOn = (i: number) => get().project.drawings[cells()[i].drawing ?? ""].shapes;

beforeEach(() => {
  loadProject(makeProject(), null);
  set({ hold: 2 });
});

test("drawing, copying and undoing", () => {
  addShapes([line()]);
  newDrawing("copy");
  expect(get().frame).toBe(2);
  addShapes([line()]);
  expect([shapesOn(0).length, shapesOn(1).length]).toEqual([1, 2]);
  newDrawing("link");
  addShapes([line()]);
  expect(shapesOn(1)).toHaveLength(3);
  unlink();
  addShapes([line()]);
  expect([shapesOn(1).length, shapesOn(2).length]).toEqual([3, 4]);
  for (let i = 0; i < 9; i++) undo();
  expect(shapesOn(0)).toHaveLength(0);
  for (let i = 0; i < 9; i++) redo();
  expect(shapesOn(2)).toHaveLength(4);
});

test("dragging the end back and forth keeps the drawings", () => {
  newDrawing("blank");
  newDrawing("blank");
  const base = get().project;
  setLength(1, base);
  expect(at()).toEqual([0]);
  setLength(10, base);
  expect(at()).toEqual([0, 2, 4]);
  expect(get().project.length).toBe(10);
  undo();
  expect(get().project).toBe(base);
});

test("a movement can be made, changed partway and baked", () => {
  addShapes([line()]);
  set({ frame: 8 });
  keyHere();
  changePose((p) => ({ ...p, x: 80 }));
  set({ frame: 0 });
  setTween({ ease: "linear", step: 2 });
  set({ frame: 4 });
  changePose((p) => ({ ...p, y: 10 }));
  expect(at()).toEqual([0, 4, 8]);
  expect(cells()[1].pose).toMatchObject({ x: 40, y: 10 });
  set({ cells: cells().map((c) => c.id) });
  bake();
  expect(at()).toEqual([0, 2, 4, 6, 8]);
  expect(cells().some((c) => c.tween)).toBe(false);
});

test("copied drawings stay apart from the originals unless linked", () => {
  addShapes([line()]);
  copy();
  set({ frame: 24 - 1 });
  paste(true);
  expect(cells().at(-1)?.drawing).toBe(cells()[0].drawing);
  paste();
  expect(cells().at(-1)?.drawing).not.toBe(cells()[0].drawing);
});

test("palette colors reach every drawing and can be let go", () => {
  const [swatch] = get().project.swatches;
  addShapes([makeStroke([0, 0, 4], `swatch:${swatch.id}`)]);
  recolorSwatch(swatch.id, "#123456");
  endGesture();
  removeSwatch(swatch.id);
  expect(shapesOn(0)[0]).toMatchObject({ paint: "#123456" });
});

test("a new frame rate keeps the speed when asked", () => {
  newDrawing("blank");
  setRange([2, 12]);
  const { name, width, height, background } = get().project;
  applySettings({ name, width, height, background, fps: 24, keepSpeed: true });
  expect(at()).toEqual([0, 4]);
  expect(get().project).toMatchObject({ length: 48, range: [4, 24] });
  applySettings({ name, width, height, background, fps: 12, keepSpeed: false });
  expect(at()).toEqual([0, 4]);
});

test("layers, and the last one stays", () => {
  addShapes([line()]);
  duplicateLayer(get().active);
  expect(get().project.layers).toHaveLength(2);
  expect(get().project.layers[0].cells[0].drawing).not.toBe(
    get().project.layers[1].cells[0].drawing,
  );
  addLayer();
  addCamera();
  removeRow(get().active);
  expect(get().project.camera).toBeNull();
  for (let i = 0; i < 5; i++) removeRow(get().active);
  expect(get().project.layers).toHaveLength(1);
});

test("a project survives saving and opening", async () => {
  const p = bouncingBall();
  const { project } = await unpackProject(await packProject(p, new MediaStore()));
  expect(project).toEqual(p);
});

test("damaged projects are refused or mended", async () => {
  expect(() => readProject({ app: "other" })).toThrow("not a WillaToon project");
  expect(() => readProject({ app: "willatoon", version: 9 })).toThrow("newer version");
  await expect(unpackProject(strToU8("nonsense"))).rejects.toThrow("not a WillaToon project");
  await expect(unpackProject(zipSync({ x: strToU8("") }))).rejects.toThrow();
  const p = readProject({
    app: "willatoon",
    version: 1,
    fps: 0,
    length: 3,
    range: [9, 2],
    background: "url(x)",
    drawings: {
      a: { id: "a", shapes: [{ id: "s", kind: "stroke", pts: [1, 2] }, { kind: "what" }] },
    },
    layers: [
      {
        id: "l",
        cells: [
          { id: "c", at: 9, drawing: "gone" },
          { id: "d", at: 2, drawing: "a" },
          { id: "e", at: 2, drawing: "a" },
        ],
      },
    ],
    assets: [{ id: "f", mime: "text/html" }],
  });
  expect(p).toMatchObject({ fps: 1, length: 10, background: "#ffffff" });
  expect(p.layers[0].cells.map((c) => [c.at, c.drawing])).toEqual([
    [2, "a"],
    [9, null],
  ]);
  expect(p.drawings.a.shapes).toEqual([]);
  expect(p.assets[0].mime).toBe("");
});

test("frames that look the same are exported once", () => {
  const p = bouncingBall();
  const all = runs(p, [0, p.length]);
  expect(all).toHaveLength(29); // 28 drawings of the ball, and the cloud arrives on the last frame.
  expect(all.reduce((n, r) => n + r.length, 0)).toBe(56);
  expect(frameKey(p, 2)).toBe(frameKey(p, 3));
  expect(sheetGrid(28, 1920, 1080)).toMatchObject({ columns: 4, rows: 7 });
  expect(sheetGrid(1, 10, 10)).toMatchObject({ columns: 1, rows: 1 });
});

test("ink thins at both ends, and a dot stays a dot", () => {
  const row = Array.from({ length: 21 }, (_, i) => ({ x: i * 10, y: 0, force: 1 }));
  const pts = inkPoints(row, 10, 1, 0.1);
  expect(pts[2]).toBeLessThan(2);
  expect(pts.at(-1)).toBeLessThan(2);
  expect(Math.max(...pts.filter((_, i) => i % 3 === 2))).toBeCloseTo(10);
  expect(inkPoints([row[0]], 10, 1, 0.1)).toEqual([0, 0, 10]);
});

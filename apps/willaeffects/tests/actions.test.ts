import { beforeEach, describe, expect, it } from "vitest";
import { makeLayer, makeProject, makeScene } from "../src/engine/factory";
import { worldMatrix } from "../src/engine/render";
import type { Layer } from "../src/engine/types";
import {
  addSceneLayer,
  copy,
  deleteKeys,
  deleteLayers,
  duplicate,
  easeKeys,
  groupIntoScene,
  moveKeys,
  moveLayerTo,
  movePivot,
  paste,
  setParent,
  setProp,
  splitLayers,
  toggleKey,
  updateScene,
} from "../src/state/actions";
import {
  activeScene,
  edit,
  endGesture,
  get,
  loadProject,
  openScene,
  redo,
  select,
  set,
  setFrame,
  undo,
} from "../src/state/store";

const scene = () => activeScene(get().project);
const byName = (name: string) => scene().layers.find((l) => l.name === name)!;
const refs = (l: Layer, path: string) =>
  l.props[path].keys.map((k) => ({ layerId: l.id, path, keyId: k.id }));

beforeEach(() => {
  const s = makeScene("Main");
  const a = makeLayer("shape", s, "A", { position: [100, 100] });
  const b = makeLayer("rig", s, "B", { position: [500, 300], rotation: 90, scale: [50, 50] });
  s.layers = [a, b, makeLayer("text", s, "C")];
  loadProject(makeProject("Test", s), null);
});

describe("undo", () => {
  it("treats a drag as one step", () => {
    const id = byName("A").id;
    for (const x of [1, 2, 3]) setProp([id], "rotation", x, "drag");
    endGesture();
    setProp([id], "rotation", 9, "drag");
    endGesture();
    undo();
    expect(byName("A").props.rotation.value).toBe(3);
    undo();
    expect(byName("A").props.rotation.value).toBe(0);
    expect(get().project).toBe(get().saved);
    redo();
    redo();
    expect(byName("A").props.rotation.value).toBe(9);
  });
  it("switching scenes does not mark the project as changed", () => {
    edit((p) => {
      p.scenes.push(makeScene("Two"));
    });
    loadProject(get().project, null);
    openScene(get().project.scenes[1].id);
    expect(get().project).toBe(get().saved);
  });
});

describe("keyframes", () => {
  it("writes to the playhead once a property is animated", () => {
    const { id } = byName("A");
    setFrame(10);
    toggleKey(id, "opacity");
    setFrame(20);
    setProp([id], "opacity", 250);
    expect(byName("A").props.opacity.keys.map((k) => [k.t, k.v])).toEqual([
      [10, 100],
      [20, 100],
    ]);
    toggleKey(id, "opacity");
    expect(byName("A").props.opacity.keys).toHaveLength(1);
    deleteKeys(refs(byName("A"), "opacity"));
    expect(byName("A").props.opacity).toMatchObject({ value: 100, keys: [] });
  });
  it("a moved key replaces the one it lands on, but only when dropped", () => {
    const { id } = byName("A");
    for (const [f, v] of [
      [0, 0],
      [10, 50],
      [20, 80],
    ]) {
      setFrame(f);
      if (!f) toggleKey(id, "opacity");
      setProp([id], "opacity", v);
    }
    const [first] = refs(byName("A"), "opacity");
    const origins = new Map([[first.keyId, 0]]);
    moveKeys([first], origins, 10, false);
    expect(byName("A").props.opacity.keys).toHaveLength(3);
    moveKeys([first], origins, 5, false);
    moveKeys([first], origins, 10, true);
    expect(byName("A").props.opacity.keys.map((k) => [k.t, k.v])).toEqual([
      [10, 0],
      [20, 80],
    ]);
  });
  it("eases the segment after a single key", () => {
    const { id } = byName("A");
    toggleKey(id, "opacity");
    setFrame(10);
    setProp([id], "opacity", 0);
    easeKeys([refs(byName("A"), "opacity")[0]], "glide");
    const [a, b] = byName("A").props.opacity.keys;
    expect([a.out, b.in]).toEqual([
      [0.75, 0],
      [0.2, 1],
    ]);
  });
  it("copies keys to another layer at the playhead", () => {
    const a = byName("A");
    toggleKey(a.id, "rotation");
    setFrame(10);
    setProp([a.id], "rotation", 45);
    select([a.id]);
    const ks = refs(byName("A"), "rotation");
    select([byName("A").id]);
    set({ keys: ks });
    copy();
    select([byName("C").id]);
    setFrame(30);
    paste();
    expect(byName("C").props.rotation.keys.map((k) => [k.t, k.v])).toEqual([
      [30, 0],
      [40, 45],
    ]);
  });
});

describe("layers", () => {
  const place = (name: string) =>
    worldMatrix(scene(), byName(name), get().frame).map((v) => Math.round(v * 1000) / 1000 + 0);

  it("keeps its place when it gains and loses a parent", () => {
    const before = place("A");
    setParent([byName("A").id], byName("B").id);
    expect(place("A")).toEqual(before);
    expect(byName("A").props.position.value).not.toEqual([100, 100]);
    setParent([byName("B").id], byName("A").id);
    expect(byName("B").parentId).toBeNull();
    select([byName("B").id]);
    deleteLayers();
    expect(byName("A").parentId).toBeNull();
    expect(place("A")).toEqual(before);
  });
  it("moving the pivot leaves the picture alone", () => {
    setProp([byName("A").id], "rotation", 30);
    const before = place("A");
    movePivot(byName("A").id, [50, -20]);
    place("A").forEach((v, i) => {
      expect(v).toBeCloseTo(before[i], 1);
    });
  });
  it("splits at the playhead", () => {
    select([byName("A").id]);
    setFrame(60);
    splitLayers();
    expect(
      scene()
        .layers.slice(0, 2)
        .map((l) => [l.name, l.in, l.out]),
    ).toEqual([
      ["A 2", 60, 150],
      ["A", 0, 60],
    ]);
  });
  it("duplicates keep links between copied layers", () => {
    setParent([byName("A").id], byName("B").id);
    select([byName("A").id, byName("B").id]);
    duplicate();
    expect(byName("A 2").parentId).toBe(byName("B 2").id);
    expect(scene().layers.map((l) => l.name)).toEqual(["A 2", "B 2", "A", "B", "C"]);
  });
  it("reorders in both directions", () => {
    moveLayerTo(byName("A").id, 3);
    expect(scene().layers.map((l) => l.name)).toEqual(["B", "C", "A"]);
    moveLayerTo(byName("A").id, 0);
    expect(scene().layers.map((l) => l.name)).toEqual(["A", "B", "C"]);
  });
  it("groups into a scene and refuses to nest a scene in itself", () => {
    const main = scene().id;
    setParent([byName("A").id], byName("B").id);
    select([byName("A").id]);
    groupIntoScene();
    expect(scene().layers.map((l) => l.kind)).toEqual(["scene", "rig", "text"]);
    const inner = get().project.scenes[1];
    expect(inner.layers[0]).toMatchObject({ name: "A", parentId: null });
    expect((inner.layers[0].props.position.value as number[])[0]).toBeCloseTo(100);
    openScene(inner.id);
    addSceneLayer(main);
    expect(scene().layers).toHaveLength(1);
  });
  it("a new frame rate keeps the timing", () => {
    const { id } = byName("A");
    setFrame(30);
    toggleKey(id, "opacity");
    const s = scene();
    updateScene({
      name: s.name,
      width: s.width,
      height: s.height,
      background: s.background,
      shutter: s.shutter,
      fps: 60,
      duration: 300,
    });
    expect(byName("A")).toMatchObject({ in: 0, out: 300 });
    expect(byName("A").props.opacity.keys[0].t).toBe(60);
    expect(scene().range).toEqual([0, 300]);
  });
});

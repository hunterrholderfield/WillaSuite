import { beforeEach, describe, expect, it } from "vitest";
import { boundsOf } from "../src/model/geometry";
import { translate } from "../src/model/matrix";
import { corner } from "../src/model/pathData";
import {
  base,
  DEFAULT_STYLE,
  type GroupNode,
  newDoc,
  type PathNode,
  type RectNode,
  type TextNode,
} from "../src/model/types";
import * as a from "../src/state/actions";
import { COMMANDS, matchKey } from "../src/state/commands";
import {
  beginGesture,
  edit,
  endGesture,
  finishEditing,
  get,
  loadDoc,
  redo,
  select,
  undo,
} from "../src/state/store";

const box = (name: string, x: number, y = 0, w = 10, h = 10): RectNode => ({
  ...base(name),
  type: "rect",
  m: translate(x, y),
  w,
  h,
  radius: 0,
  style: DEFAULT_STYLE,
});
const kids = () => get().doc.layers[0].children;
const names = () => kids().map((n) => n.name);
let A: RectNode, B: RectNode, C: RectNode;
beforeEach(() => {
  A = box("A", 0);
  B = box("B", 30);
  C = box("C", 100);
  const d = newDoc(200, 200);
  d.layers[0].children = [A, B, C];
  loadDoc(d, "Test", null);
});

describe("undo", () => {
  it("treats a whole drag as one step and skips drags that changed nothing", () => {
    select([A.id]);
    beginGesture();
    for (let i = 0; i < 5; i++) a.nudge(1, 0);
    endGesture();
    beginGesture();
    endGesture();
    expect(get().past.length).toBe(1);
    undo();
    expect(kids()[0]).toBe(A);
    redo();
    expect(boundsOf(kids()[0])!.x).toBe(5);
  });
  it("drops selections of objects that no longer exist", () => {
    a.addNodes([box("D", 0)]);
    expect(get().sel.length).toBe(1);
    undo();
    expect(get().sel).toEqual([]);
  });
  it("leaves no trace of text that stayed empty", () => {
    const t: TextNode = {
      ...base("T"),
      type: "text",
      m: translate(0, 0),
      text: "",
      font: "serif",
      size: 10,
      weight: 400,
      italic: false,
      align: "left",
      leading: 1,
      tracking: 0,
      style: DEFAULT_STYLE,
    };
    beginGesture();
    edit((d) => ({ ...d, layers: [{ ...d.layers[0], children: [...d.layers[0].children, t] }] }), {
      editing: t.id,
    });
    finishEditing();
    expect(names()).toEqual(["A", "B", "C"]);
    expect(get().past.length).toBe(0);
  });
});

describe("arranging", () => {
  it("aligns, spaces out and reorders", () => {
    select([A.id, B.id, C.id]);
    a.distribute("x");
    expect(kids().map((n) => boundsOf(n)!.x)).toEqual([0, 50, 100]);
    a.align("right");
    expect(kids().map((n) => boundsOf(n)!.x)).toEqual([100, 100, 100]);
    select([A.id]);
    a.reorder("forward");
    expect(names()).toEqual(["B", "A", "C"]);
    a.reorder("front");
    expect(names()).toEqual(["B", "C", "A"]);
    a.reorder("back");
    expect(names()).toEqual(["A", "B", "C"]);
  });
  it("groups in place and ungroups again", () => {
    select([A.id, B.id]);
    a.group();
    expect(names()).toEqual(["Group", "C"]);
    a.ungroup();
    expect(kids()).toEqual([A, B, C]);
    expect(get().sel).toEqual([A.id, B.id]);
  });
  it("clips with the top object and gives it back on release", () => {
    select([A.id, B.id]);
    a.makeClip();
    expect((kids()[0] as GroupNode).children.map((n) => n.name)).toEqual(["B", "A"]);
    a.releaseClip();
    expect(names()).toEqual(["A", "B", "C"]);
  });
  it("resizes from the panel around the top left corner", () => {
    select([C.id]);
    a.setFrame({ w: 40 }, true);
    expect(boundsOf(kids()[2])).toEqual({ x: 100, y: 0, w: 40, h: 40 });
    a.setFrame({ angle: 90 });
    expect(boundsOf(kids()[2])!.x).toBeCloseTo(100);
  });
  it("combines shapes and keeps the drawing when nothing would be left", () => {
    select([A.id, C.id]);
    a.boolean("intersect");
    expect(names()).toEqual(["A", "B", "C"]);
    a.boolean("unite");
    expect(names()).toEqual(["B", "Merged shape"]);
  });
  it("does not draw on a locked layer", () => {
    a.toggleFlag([get().doc.layers[0].id], "locked");
    expect(a.addNodes([box("D", 0)])).toBe(false);
    a.showAll("locked");
    expect(a.addNodes([box("D", 0)])).toBe(true);
  });
  it("copies, pastes and duplicates with new ids", () => {
    select([A.id]);
    a.copy();
    a.paste();
    a.duplicate();
    expect(names()).toEqual(["A", "B", "C", "A", "A"]);
    expect(new Set(kids().map((n) => n.id)).size).toBe(5);
  });
});

describe("points", () => {
  const line = (...xs: number[]): PathNode => ({
    ...base("P"),
    type: "path",
    rule: "nonzero",
    rot: 0,
    style: DEFAULT_STYLE,
    subs: [{ closed: false, nodes: xs.map((x) => corner(x, 0)) }],
  });
  const path = (i = -1) => kids().at(i) as PathNode;
  it("joins two lines at their nearest ends, then closes the result", () => {
    const p = line(0, 10),
      q = line(30, 20);
    a.addNodes([p, q]);
    a.joinPaths();
    expect(path().subs[0].nodes.map((n) => n.x)).toEqual([0, 10, 20, 30]);
    a.joinPaths();
    expect(path().subs[0].closed).toBe(true);
  });
  it("cuts, deletes and removes a path that ran out of points", () => {
    a.addNodes([line(0, 10, 20)]);
    const id = path().id,
      all = kids().length;
    beginGesture();
    endGesture();
    select([id], [`${id}/0/1`]);
    a.cutAtAnchor();
    expect(path().subs.length).toBe(2);
    select([id], [`${id}/0/0`, `${id}/1/0`]);
    a.deleteAnchors();
    expect(kids().length).toBe(all - 1);
  });
});

describe("shortcuts", () => {
  const key = (k: string, code: string, m: Partial<KeyboardEventInit> = {}) =>
    matchKey(new KeyboardEvent("keydown", { key: k, code, ...m }))?.id;
  it("are unique", () => {
    const ks = COMMANDS.map((x) => x.key).filter(Boolean);
    expect(new Set(ks).size).toBe(ks.length);
  });
  it("match with modifiers and on other layouts", () => {
    expect(key("v", "KeyV")).toBe("tool.select");
    expect(key("Z", "KeyZ", { ctrlKey: true, shiftKey: true })).toBe("redo");
    expect(key("y", "KeyY", { ctrlKey: true })).toBe("redo");
    expect(key("}", "BracketRight", { ctrlKey: true, shiftKey: true })).toBe("front");
    expect(key("Backspace", "Backspace")).toBe("delete");
    // On an AZERTY keyboard the physical Q key types "a".
    expect(key("a", "KeyQ")).toBe("tool.nodes");
    expect(key("?", "Slash", { shiftKey: true })).toBe("shortcuts");
  });
});

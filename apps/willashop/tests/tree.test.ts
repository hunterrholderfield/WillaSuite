import { describe, expect, it } from "vitest";
import * as t from "../src/engine/tree";
import { type Layer, layerBase } from "../src/engine/types";

const make = (id: string, kind: "group" | "raster", parent: string | null = null, more = {}) =>
  ({ ...layerBase(id), id, kind, parent, through: true, ...more }) as Layer;
const ids = (l: readonly Layer[]) => l.map((x) => x.id).join(" ");

// inner sits in outer, between low and high.
const layers = [
  make("bg", "raster"),
  make("low", "raster", "outer"),
  make("a", "raster", "inner"),
  make("b", "raster", "inner"),
  make("inner", "group", "outer"),
  make("high", "raster", "outer"),
  make("outer", "group"),
  make("top", "raster"),
];
const get = (id: string) => layers.find((l) => l.id === id)!;
const having = (id: string, patch: Partial<Layer>) =>
  layers.map((l) => (l.id === id ? ({ ...l, ...patch } as Layer) : l));

describe("layer tree", () => {
  it("goes to a tree and back without replacing layers", () => {
    const back = t.toList(t.toTree(layers));
    expect(back.every((l, i) => l === layers[i])).toBe(true);
  });
  it("treats a missing or wrong parent as no group", () => {
    const list = t.toList(t.toTree([make("x", "raster", "gone"), make("y", "raster", "x")]));
    expect(list.map((l) => l.parent)).toEqual([null, null]);
  });
  it("finds contents and the groups around a layer", () => {
    expect(ids(t.withContents(layers, "outer"))).toBe("low a b inner high outer");
    expect(ids(t.withContents(layers, "a"))).toBe("a");
    expect(ids(t.ancestors(layers, get("a")))).toBe("inner outer");
  });
  it("passes hiding and locks down", () => {
    const hidden = having("outer", { visible: false }),
      locked = having("inner", { locked: true });
    expect(t.isShown(hidden, get("a"))).toBe(false);
    expect(t.isShown(hidden, get("top"))).toBe(true);
    expect(t.lockedBy(locked, get("a"))?.id).toBe("inner");
    expect(t.lockedBy(locked, get("high"))).toBeNull();
  });
  it("knows how far down an adjustment reaches", () => {
    const below = (list: Layer[], id: string) =>
      ids(t.backdrop(list, list.find((l) => l.id === id)!));
    expect(below(layers, "b")).toBe("bg low a");
    expect(below(having("inner", { through: false } as Partial<Layer>), "b")).toBe("a");
    expect(below(having("outer", { through: false } as Partial<Layer>), "b")).toBe("low a");
    expect(below(having("b", { clipped: true }), "b")).toBe("a");
    // A clipped layer on top makes the group a picture of its own.
    expect(below(having("high", { clipped: true }), "b")).toBe("a");
    expect(below(layers, "top")).toBe("bg low a b inner high outer");
  });
});

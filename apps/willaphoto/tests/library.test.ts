import { describe, expect, it } from "vitest";
import {
  byDay,
  folderTree,
  inPlace,
  isOpen,
  layout,
  matcher,
  noFilter,
  shapeOf,
  shutterText,
  sorted,
  within,
} from "../src/model/library";
import type { Photo } from "../src/model/types";

let id = 1;
const photo = (path: string, part: Partial<Photo> = {}): Photo => ({
  id: id++,
  path,
  version: 0,
  size: 1,
  modified: Date.parse("2026-05-01T10:00:00"),
  added: 10_000_000,
  raw: false,
  width: 3000,
  height: 2000,
  taken: null,
  camera: "",
  lens: "",
  iso: null,
  aperture: null,
  shutter: null,
  focal: null,
  lat: null,
  lon: null,
  creator: "",
  copyright: "",
  title: "",
  caption: "",
  rating: 0,
  keywords: [],
  flag: 0,
  label: 0,
  edits: null,
  edited: 0,
  thumb: 0,
  missing: false,
  ...part,
});
const names = (list: Photo[]) => list.map((p) => p.path.split(/[\\/]/).pop());

describe("searching", () => {
  const a = photo("/p/beach/IMG_1.jpg", { keywords: ["Café"], rating: 4, camera: "Fuji X-T5" }),
    b = photo("/p/city/IMG_2.nef", { raw: true, flag: -1, taken: "2026-04-03T08:00:00" });
  const find = (part: object) => names([a, b].filter(matcher({ ...noFilter, ...part })));
  it("finds every word anywhere, without accents", () => {
    expect(find({ text: "cafe beach" })).toEqual(["IMG_1.jpg"]);
    expect(find({ text: "x-t5 city" })).toEqual([]);
    expect(find({ text: "2026-04" })).toEqual(["IMG_2.nef"]);
  });
  it("combines filters", () => {
    expect(find({ rating: 4 })).toEqual(["IMG_1.jpg"]);
    expect(find({ flag: "kept" })).toEqual(["IMG_1.jpg"]);
    expect(find({ kind: "raw" })).toEqual(["IMG_2.nef"]);
    expect(find({ from: "2026-04-03", to: "2026-04-03" })).toEqual(["IMG_2.nef"]);
  });
  it("knows when nothing is filtered", () => {
    expect(isOpen(noFilter)).toBe(true);
    expect(isOpen({ ...noFilter, labels: [1] })).toBe(false);
  });
});

describe("places", () => {
  it("does not mix up folders that start alike", () => {
    expect(within("/p/a/1.jpg", "/p/a")).toBe(true);
    expect(within("/p/ab/1.jpg", "/p/a")).toBe(false);
    expect(within("C:\\p\\a\\1.jpg", "C:\\p")).toBe(true);
    expect(within("C:\\p.jpg", "C:\\")).toBe(true);
  });
  it("fills smart albums from rules that an older version saved", () => {
    const a = photo("/a.jpg", { rating: 5 }),
      b = photo("/b.jpg"),
      rule = { rating: 3 } as never;
    const album = { id: 1, name: "Best", rule, photos: [] };
    expect(inPlace([a, b], { kind: "album", id: 1 }, [album])).toEqual([a]);
  });
  it("shows the newest batch", () => {
    const a = photo("/a.jpg", { added: 1 }),
      b = photo("/b.jpg", { added: 90_000_000 });
    expect(inPlace([a, b], { kind: "added" }, [])).toEqual([b]);
  });
  it("builds the folder tree with counts", () => {
    const tree = folderTree(
      [
        photo("/p/a/1.jpg"),
        photo("/p/a/x/2.jpg"),
        photo("/p/a/x/3.jpg"),
        photo("/p/b/4.jpg"),
        photo("/else/5.jpg"),
      ],
      ["/p", "/p/a"],
    );
    expect(tree.map((f) => [f.name, f.count])).toEqual([
      ["else", 1],
      ["p", 4],
    ]);
    expect(tree[1].children.map((f) => [f.name, f.count])).toEqual([
      ["a", 3],
      ["b", 1],
    ]);
    expect(tree[1].children[0].children[0]).toMatchObject({ name: "x", count: 2 });
  });
  it("builds the tree on Windows", () => {
    const tree = folderTree([photo("C:\\Photos\\Trip\\1.jpg")], ["C:\\Photos"]);
    expect(tree[0]).toMatchObject({ name: "Photos", count: 1 });
    expect(tree[0].children[0]).toMatchObject({ name: "Trip", path: "C:\\Photos\\Trip" });
  });
});

describe("order", () => {
  it("counts numbers in names", () => {
    const list = ["/10.jpg", "/9.jpg", "/1.jpg"].map((p) => photo(p));
    expect(names(sorted(list, { by: "name", down: false }))).toEqual(["1.jpg", "9.jpg", "10.jpg"]);
  });
  it("puts the newest first and groups by day", () => {
    const list = [
        photo("/a.jpg", { taken: "2026-04-03T08:00:00" }),
        photo("/b.jpg", { taken: "2026-04-04T08:00:00" }),
        photo("/c.jpg", { taken: "2026-04-03T09:00:00" }),
      ],
      groups = byDay(sorted(list, { by: "taken", down: true }), "taken");
    expect(groups.map((g) => [g.day, names(g.photos)])).toEqual([
      ["2026-04-04", ["b.jpg"]],
      ["2026-04-03", ["c.jpg", "a.jpg"]],
    ]);
  });
});

describe("the grid", () => {
  const list = Array.from({ length: 23 }, (_, i) => photo(`/${i}.jpg`, { height: 1500 + i * 90 })),
    rows = layout([{ day: "", photos: list }], 1000, 180, 6);
  it("fills every row but the last from edge to edge", () => {
    for (const r of rows.slice(0, -1)) {
      if (r.kind !== "photos") continue;
      const last = r.cells[r.cells.length - 1];
      expect(last.x + last.w).toBeCloseTo(1000, 3);
      expect(r.h).toBeLessThanOrEqual(180);
    }
  });
  it("shows every photo once", () => {
    const shown = rows.flatMap((r) => (r.kind === "photos" ? r.cells.map((c) => c.photo.id) : []));
    expect(shown).toEqual(list.map((p) => p.id));
  });
  it("uses the shape after turning and cropping", () => {
    expect(shapeOf(photo("/a.jpg", { edits: { turns: 1 } }))).toBeCloseTo(2 / 3);
    expect(shapeOf(photo("/a.jpg", { edits: { crop: { x: 0, y: 0, w: 0.5, h: 1 } } }))).toBeCloseTo(
      0.75,
    );
  });
});

it("writes shutter times as photographers do", () => {
  expect(shutterText(1 / 250)).toBe("1/250\u00a0s");
  expect(shutterText(2)).toBe("2\u00a0s");
});

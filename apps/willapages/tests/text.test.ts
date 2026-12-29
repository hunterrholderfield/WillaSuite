import { beforeAll, describe, expect, test, vi } from "vitest";
import { newDoc, newShape, newTable, newText, para } from "../src/model/doc";
import { storyLength, storyText, typeText } from "../src/model/story";
import { CH, type Doc, type Item, type Para, type ParaProps, type Story } from "../src/model/types";
import { caretAt, hitTest, moveCaret, selectionRects, wordAt } from "../src/text/caret";
import { ensureFonts, faceFor } from "../src/text/fonts";
import { fitHeight, layoutStory } from "../src/text/layout";
import type { Line, StoryLayout } from "../src/text/types";
import { useDiskFonts } from "./textFonts";

const LONG =
  "The old press stood in the back room of the workshop, where the afternoon light came through a row of tall windows and fell across the type cases. Every drawer had its own smell of ink and metal, and every letter had been handled so often that the corners had softened.";
const p = (text: string, over: Partial<ParaProps> = {}, char = {}): Para => ({
  ...para(text),
  over,
  runs: [{ text, style: null, over: char }],
});
/** One page with the story in frames of the given sizes, side by side. */
const make = (paras: Para[], boxes = [{ w: 200, h: 300 }], look: Partial<Item> = {}) => {
  const doc = newDoc({ w: 2000, h: 1000 });
  const layer = doc.layers[0].id;
  const { story } = newText(layer, { x: 0, y: 0, w: 1, h: 1 }, paras);
  const items = boxes.map((b, i) => ({
    ...newText(layer, { x: i * 300, y: 0, ...b }).item,
    ...(look as object),
    story: story.id,
  }));
  const full: Story = { ...story, frames: items.map((i) => i.id) };
  const done: Doc = {
    ...doc,
    pages: [{ ...doc.pages[0], items }],
    stories: { [story.id]: full },
  };
  return { doc: done, story: full, layout: layoutStory(done, full.id) };
};
const all = (l: StoryLayout): Line[] => l.frames.flatMap((f) => f.lines);
const shown = (s: Story, line: Line) => storyText(s).slice(line.start, line.end);
const drawn = (line: Line) => line.runs.flatMap((r) => r.glyphs.map((g) => g.text)).join("");

beforeAll(async () => {
  await useDiskFonts();
  await ensureFonts(
    make([p("a", {}, { family: "Jost" }), p("a", {}, { family: "Zilla Slab" })]).doc,
  );
});

describe("lines", () => {
  test("cover the text without gaps and stay inside the frame", () => {
    for (const align of ["left", "justify", "right", "center"] as const) {
      const { story, layout } = make([p(LONG, { align }), p(LONG, { align, first: 12 })]);
      const lines = all(layout);
      expect(layout.overset).toBeNull();
      lines.forEach((l, i) => {
        expect(l.start).toBe(i ? lines[i - 1].next : 0);
        expect(l.xs).toHaveLength(l.end - l.start + 1);
        expect(l.xs[0]).toBeGreaterThanOrEqual(-0.01);
        expect(l.xs.at(-1)).toBeLessThanOrEqual(200.5);
      });
      expect(lines.at(-1)?.end).toBe(storyLength(story));
    }
  });
  test("justified lines fill the width, the last one does not", () => {
    const lines = all(make([p(LONG, { align: "justify", hyphenate: false })]).layout);
    for (const l of lines.slice(0, -1)) expect(l.xs.at(-1)).toBeCloseTo(200, 1);
    expect(lines.at(-1)?.xs.at(-1)).toBeLessThan(195);
    const forced = all(make([p(LONG, { align: "force" })]).layout);
    expect(forced.at(-1)?.xs.at(-1)).toBeCloseTo(200, 1);
  });
  test("a word that is wider than the column is broken anywhere", () => {
    const { layout } = make([p("x".repeat(300))], [{ w: 60, h: 900 }]);
    expect(layout.overset).toBeNull();
    for (const l of all(layout)) expect(l.xs.at(-1)).toBeLessThanOrEqual(60.01);
  });
  test("forced breaks and page numbers", () => {
    const { story, layout } = make([p(`a${CH.line}b${CH.pageNumber}/${CH.pageCount}${CH.line}`)]);
    expect(all(layout).map(drawn)).toEqual(["a", "b1/1", ""]);
    expect(caretAt(layout, storyLength(story))).not.toBeNull();
  });
  test("tabs line up right and decimal, and leaders fill the gap", () => {
    const right = all(
      make([p("One\t12", { tabs: [{ pos: 200, align: "right", leader: "." }] })]).layout,
    );
    expect(right).toHaveLength(1);
    expect(right[0].xs.at(-1)).toBeCloseTo(200, 1);
    expect(drawn(right[0])).toMatch(/^One.*\.{10,}/);
    const tabs = [{ pos: 100, align: "decimal" as const, leader: "" }];
    const [a, b] = all(make([p("\t1.25", { tabs }), p("\t100.5", { tabs })]).layout);
    expect(a.xs[2]).toBeCloseTo(100, 1);
    expect(b.xs[4]).toBeCloseTo(100, 1);
  });
  test("lists number on and hang, drop caps push lines aside", () => {
    const list = { list: "number" as const, left: 20, first: -20 };
    const lines = all(make([p(LONG, list), p("two", list), p("no"), p("again", list)]).layout);
    const starts = lines.filter((l, i) => l.para !== lines[i - 1]?.para).map(drawn);
    expect(starts.map((s) => s.slice(0, 2))).toEqual(["1.", "2.", "no", "1."]);
    expect(lines[1].xs[0]).toBeCloseTo(20);
    const drop = all(make([p(LONG, { dropLines: 3 })]).layout);
    expect(drop[0].start).toBe(0);
    expect(drop[1].xs[0]).toBeGreaterThan(15);
    expect(drop[2].xs[0]).toBeCloseTo(drop[1].xs[0]);
    expect(drop[3].xs[0]).toBe(0);
  });
  test("characters a font lacks come from another one", () => {
    const [line] = all(make([p("aя→Ω", {}, { family: "Zilla Slab" })]).layout);
    expect(line.runs.length).toBeGreaterThan(1);
    for (const r of line.runs) for (const g of r.glyphs) expect(g.id).toBeGreaterThan(0);
  });
});

describe("frames", () => {
  test("no single line is left alone, and headings stay with their text", () => {
    for (let h = 60; h < 260; h += 7) {
      const { layout } = make(
        [p(LONG), p("Heading", { withNext: true }), p(LONG), p(LONG)],
        [
          { w: 200, h },
          { w: 200, h: 400 },
          { w: 200, h: 400 },
        ],
      );
      expect(layout.overset).toBeNull();
      const per = layout.frames.map((f) => f.lines);
      for (const i of [0, 1, 2, 3]) {
        const counts = per.map((ls) => ls.filter((l) => l.para === i).length).filter(Boolean);
        if (i !== 1) expect(Math.min(...counts), `height ${h}, paragraph ${i}`).toBeGreaterThan(1);
      }
      for (const ls of per) expect(ls.at(-1)?.para).not.toBe(1);
    }
  });
  test("reports where text stops fitting", () => {
    const { layout, doc, story } = make([p(LONG), p(LONG)], [{ w: 200, h: 60 }]);
    expect(layout.overset).toBe(all(layout).at(-1)?.next);
    expect(caretAt(layout, layout.overset as number)).toBeNull();
    const h = fitHeight(doc, story.id, story.frames[0]) as number;
    const { layout: fits } = make([p(LONG), p(LONG)], [{ w: 200, h }]);
    expect(fits.overset).toBeNull();
    expect(make([p(LONG), p(LONG)], [{ w: 200, h: h - 1 }]).layout.overset).not.toBeNull();
  });
  test("vertical alignment and the baseline grid", () => {
    const bottom = all(make([p("x")], undefined, { valign: "bottom" } as Partial<Item>).layout);
    expect(bottom[0].y).toBeGreaterThan(290);
    const grid = all(
      make([p(LONG, { grid: true, before: 3 }), p(LONG, { grid: true, before: 3 })]).layout,
    );
    for (const l of grid) expect(((l.y - 48) % 14) + 14).toBeCloseTo(14);
  });
  test("text goes around both sides of an item, and only relays when it has to", () => {
    const { doc, story, layout } = make([p(LONG.repeat(3))], [{ w: 280, h: 500 }]);
    const shape = newShape(doc.layers[0].id, { x: 110, y: 40, w: 60, h: 60 }, "ellipse");
    shape.wrap = { mode: "shape", offset: { t: 4, r: 4, b: 4, l: 4 } };
    const page = doc.pages[0];
    const withItem = (s: Item): Doc => ({
      ...doc,
      pages: [{ ...page, items: [...page.items, s] }],
    });
    const wrapped = layoutStory(withItem(shape), story.id);
    const beside = all(wrapped).filter((l) => Math.abs(l.y - 70) < 7);
    expect(beside).toHaveLength(2);
    expect(beside[0].xs.at(-1)).toBeLessThan(108);
    expect(beside[1].xs[0]).toBeGreaterThan(172);
    expect(layoutStory(withItem({ ...shape, x: 900 }), story.id)).not.toBe(wrapped);
    const away = layoutStory(withItem({ ...shape, x: 900 }), story.id);
    expect(layoutStory(withItem({ ...shape, x: 950, y: 3 }), story.id)).toBe(away);
    expect(all(away)).toHaveLength(all(layout).length);
    const jump = layoutStory(
      withItem({ ...shape, wrap: { ...shape.wrap, mode: "jump" } }),
      story.id,
    );
    expect(all(jump).some((l) => l.y > 40 && l.y < 100)).toBe(false);
  });
  test("odd input neither hangs nor throws", () => {
    const odd = [
      make([p("")], [{ w: 0, h: 0 }]),
      make([p(LONG)], [{ w: 0, h: 100 }]),
      make([p(LONG, { left: 500, right: 500 })], [{ w: 3, h: 100 }]),
      make([p(LONG, { dropLines: 25, dropChars: 40 })], [{ w: 90, h: 200 }]),
      make([p("W", {}, { size: 900 }), p("😀 e\u0301 \u200D\u00AD\n\t\t")], [{ w: 50, h: 200 }]),
      make([p(CH.column.repeat(5)), p(CH.frame), p("", {}, { size: 0, leading: 0 })]),
      make([p(LONG, {}, { leading: -20, tracking: -900 })]),
    ];
    expect(odd[0].layout.overset).toBeNull();
    expect(odd[1].layout.overset).toBe(0);
    for (const { doc, story, layout } of odd)
      for (let at = 0; at <= storyLength(story); at++) {
        caretAt(layout, at);
        for (const how of ["up", "down", "left", "right", "lineEnd", "wordRight"] as const) {
          const to = moveCaret(doc, layout, at, how).at;
          expect(to).toBeGreaterThanOrEqual(0);
          expect(to).toBeLessThanOrEqual(storyLength(story));
        }
      }
  });
  test("table cells", () => {
    const doc = newDoc();
    const { item, stories } = newTable(doc.layers[0].id, { x: 0, y: 0, w: 200, h: 100 }, 2, 2);
    const cell = { ...stories[3], paras: [p("cell")] };
    const full: Doc = {
      ...doc,
      pages: [{ ...doc.pages[0], items: [item] }],
      stories: Object.fromEntries([...stories.slice(0, 3), cell].map((s) => [s.id, s])),
    };
    const layout = layoutStory(full, cell.id);
    expect(layout.frames[0].key).toBe(`${item.id}/1/1`);
    expect(layout.frames[0].lines[0].xs[0]).toBeCloseTo(104);
    expect(layout.frames[0].lines[0].y).toBeGreaterThan(70);
  });
});

describe("caret", () => {
  test("goes from a place to a point and back, also inside ligatures", () => {
    const { story, layout } = make([p("office affluent"), p(""), p("end  ")]);
    for (let at = 0; at <= storyLength(story); at++) {
      const c = caretAt(layout, at);
      expect(c).not.toBeNull();
      if (c) expect(hitTest(layout, c.key, c.x, (c.top + c.bottom) / 2)).toBe(at);
    }
    const [line] = all(layout);
    expect(line.runs[0].glyphs[1].text).toBe("ffi");
    expect(line.xs[2] - line.xs[1]).toBeCloseTo(line.xs[3] - line.xs[2]);
  });
  test("keeps its column when moving up and down", () => {
    const { doc, story, layout } = make([p(LONG), p("x"), p(LONG)]);
    const lines = all(layout);
    const from = lines[0].start + 20;
    let step: { at: number; goalX?: number } = { at: from };
    for (let i = 0; i < lines.length - 1; i++)
      step = moveCaret(doc, layout, step.at, "down", step.goalX);
    for (let i = 0; i < lines.length - 1; i++)
      step = moveCaret(doc, layout, step.at, "up", step.goalX);
    expect(Math.abs(step.at - from)).toBeLessThanOrEqual(1);
    const end = moveCaret(doc, layout, from, "lineEnd").at;
    expect(moveCaret(doc, layout, end, "lineEnd").at).toBe(end);
    expect(moveCaret(doc, layout, end, "lineStart").at).toBe(0);
    expect(wordAt(story, 5)).toEqual([4, 7]);
  });
  test("selection covers empty paragraphs", () => {
    const { layout } = make([p("a"), p(""), p("b")]);
    expect(selectionRects(layout, 0, 4)).toHaveLength(3);
  });
});

test("typing keeps the lines that did not change", () => {
  const { doc, story, layout } = make([p(LONG), p(LONG)], [{ w: 200, h: 600 }]);
  const next = { ...doc, stories: { [story.id]: typeText(story, 3, 3, "x") } };
  const after = all(layoutStory(next, story.id));
  expect(shown(next.stories[story.id], after[0]).startsWith("Thex old")).toBe(true);
  expect(after.at(-1)?.runs).toBe(all(layout).at(-1)?.runs);
  expect(after.at(-1)?.start).toBe((all(layout).at(-1)?.start as number) + 1);
});

test("another language is used as soon as it is loaded", async () => {
  const { doc, story } = make([p("Geschwindigkeitsbegrenzung ".repeat(9))], [{ w: 70, h: 600 }]);
  const german = { ...doc, setup: { ...doc.setup, language: "de" } };
  const lines = () => all(layoutStory(german, story.id)).map(drawn);
  expect(lines().some((l) => l.endsWith("-"))).toBe(false);
  await vi.waitFor(() => expect(lines()[0]).toMatch(/-$/));
});

test("fonts can be cut down for a PDF", () => {
  const face = faceFor("Jost", 400, false);
  expect(face?.font.postscriptName).toBe("Jost-Regular");
  const subset = face?.font.createSubset();
  subset?.includeGlyph(face?.font.layout("a").glyphs[0].id as number);
  expect(subset?.encode().length).toBeGreaterThan(200);
});

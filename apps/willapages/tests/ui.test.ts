import { describe, expect, it } from "vitest";
import { newDoc, newText, para } from "../src/model/doc";
import { storyText } from "../src/model/story";
import { parseRange } from "../src/ui/pageRange";
import { findAll, replaceMatches } from "../src/ui/search";
import { evaluate, show } from "../src/ui/units";
import { zip } from "../src/ui/zip";

describe("typed lengths", () => {
  const near = (text: string, unit: "mm" | "in" | "pt" | null, points: number) =>
    expect(evaluate(text, unit)).toBeCloseTo(points, 6);
  it("reads units, picas and sums", () => {
    near("25.4", "mm", 72);
    near("1in", "mm", 72);
    near("2,54cm", "pt", 72);
    near("3p", "mm", 36);
    near("3p6", "mm", 42);
    near("50.8/2", "mm", 72);
    near("1in + 25.4", "mm", 144);
    near("(1 + 2) * 2", "pt", 6);
    near("-5", "pt", -5);
    near("45°", null, 45);
  });
  it("refuses nonsense", () => {
    for (const t of ["", "abc", "1 +", "2 3", "1/0", "1in*1in", "4/1in"])
      expect(evaluate(t, "mm")).toBeNull();
    expect(evaluate("3mm", null)).toBeNull();
  });
  it("shows lengths without noise", () => {
    expect(show(72, "mm")).toBe("25.4");
    expect(show(-0.0001, "pt")).toBe("0");
  });
});

it("reads page ranges by printed number, then by place", () => {
  const labels = ["i", "ii", "1", "2", "3"];
  expect(parseRange("i-1, 3", labels)).toEqual([0, 1, 2, 4]);
  expect(parseRange("5", labels)).toEqual([4]);
  expect(parseRange("9", labels)).toBeNull();
  expect(parseRange("", labels)).toBeNull();
});

describe("find and replace", () => {
  const make = (...texts: string[]) => {
    const doc = newDoc();
    const { item, story } = newText(
      doc.layers[0].id,
      { x: 0, y: 0, w: 100, h: 100 },
      texts.map((t) => para(t)),
    );
    doc.pages[0].items.push(item);
    doc.stories[story.id] = story;
    return { doc, id: story.id };
  };
  const q = (text: string, o = {}) => ({ text, matchCase: false, wholeWord: false, ...o });
  it("respects case and whole words", () => {
    const { doc } = make("Cat concat cat.", "cat");
    expect(findAll(doc, q("cat"))).toHaveLength(4);
    expect(findAll(doc, q("cat", { matchCase: true }))).toHaveLength(3);
    expect(findAll(doc, q("cat", { wholeWord: true }))).toHaveLength(3);
    expect(findAll(doc, q("c.t"))).toHaveLength(0);
  });
  it("replaces every match across paragraphs", () => {
    const { doc, id } = make("a cat", "cat cat");
    const next = replaceMatches(doc, findAll(doc, q("cat")), "tiger");
    expect(storyText(next.stories[id])).toBe("a tiger\ntiger tiger");
  });
});

it("writes a ZIP with the checksum and place of each file", () => {
  const bytes = new TextEncoder().encode("123456789");
  const out = zip([
    { name: "a.txt", bytes },
    { name: "é.txt", bytes },
  ]);
  const v = new DataView(out.buffer);
  expect(v.getUint32(14, true)).toBe(0xcbf43926);
  const dir = v.getUint32(out.length - 6, true);
  expect(v.getUint32(dir, true)).toBe(0x02014b50);
  const second = dir + 46 + 5;
  expect(v.getUint32(v.getUint32(second + 42, true), true)).toBe(0x04034b50);
});

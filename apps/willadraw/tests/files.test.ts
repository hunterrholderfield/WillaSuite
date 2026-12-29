import { describe, expect, it } from "vitest";
import { deserialize, serialize } from "../src/io/document";
import { boardSvg, toSvg } from "../src/io/svgExport";
import { importSvg, parseColor, parseTransform } from "../src/io/svgImport";
import { boundsOf } from "../src/model/geometry";
import { apply, translate } from "../src/model/matrix";
import {
  base,
  DEFAULT_STYLE,
  type Doc,
  type GroupNode,
  type Node,
  newDoc,
  type RectNode,
  solid,
  type TextNode,
} from "../src/model/types";

const svg = (body: string, attrs = `viewBox="0 0 100 100" width="100" height="100"`) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attrs}>${body}</svg>`;
const one = (body: string, attrs?: string) => importSvg(svg(body, attrs)).nodes[0];
const withNodes = (...children: Node[]): Doc => {
  const d = newDoc(100, 100);
  d.layers[0].children = children;
  return d;
};
const rect: RectNode = {
  ...base("Box <1>"),
  type: "rect",
  m: translate(10, 10),
  w: 40,
  h: 20,
  radius: 4,
  style: DEFAULT_STYLE,
};
const PNG = "data:image/png;base64,iVBORw0KGgo=";

describe("saved files", () => {
  it("come back exactly as they were", () => {
    const d = withNodes(rect, {
      ...base("G"),
      type: "group",
      clip: true,
      children: [
        { ...rect, id: "x1" },
        { ...base("I"), type: "image", m: translate(0, 0), w: 5, h: 5, href: PNG },
      ],
    });
    expect(deserialize(serialize(d))).toEqual(d);
  });
  it("repairs damaged values and refuses other files", () => {
    const d = JSON.parse(serialize(withNodes(rect)));
    d.layers[0].children[0].w = "wide";
    d.layers[0].children[0].style.fill = { type: "solid", color: "url(http://x)", alpha: 9 };
    d.layers[0].children.push(
      { type: "image", href: "https://example.com/track.png" },
      { type: "nope" },
      null,
    );
    const [n, ...rest] = deserialize(JSON.stringify(d)).layers[0].children as RectNode[];
    expect(n.w).toBe(1);
    expect(n.style.fill).toEqual(solid("#000000"));
    expect(rest).toEqual([]);
    expect(() => deserialize("{}")).toThrow(/not a WillaDraw file/);
    expect(() => deserialize("nope")).toThrow(/damaged/);
    expect(() => deserialize(JSON.stringify({ app: "WillaDraw", version: 2, layers: [] }))).toThrow(
      /newer/,
    );
  });
});

describe("SVG import", () => {
  it("applies nested transforms and scales strokes", () => {
    const g = one(
      `<g transform="translate(10 20)"><rect transform="scale(2)" x="5" y="5" width="10" height="10" stroke="red" stroke-width="3"/></g>`,
    ) as GroupNode;
    const r = g.children[0] as RectNode;
    expect(boundsOf(r)).toEqual({ x: 20, y: 30, w: 20, h: 20 });
    expect(r.style.strokeWidth).toBe(6);
  });
  it("fits the view box to the size", () => {
    expect(
      boundsOf(
        one(`<rect width="10" height="10"/>`, `viewBox="0 0 10 10" width="200" height="200"`),
      ),
    ).toMatchObject({ w: 200, h: 200 });
  });
  it("reads style sheets, inline styles and inheritance in the right order", () => {
    const g = one(
      `<style>.a{fill:#00f} rect{stroke:#0f0}</style><g fill="red"><rect class="a" width="9" height="9"/><rect class="a" style="fill:#abc" width="9" height="9"/><path d="M0 0H9V9z"/></g>`,
    ) as GroupNode;
    expect(g.children.map((c) => (c as RectNode).style.fill)).toEqual([
      solid("#0000ff"),
      solid("#aabbcc"),
      solid("#ff0000"),
    ]);
    expect((g.children[0] as RectNode).style.stroke).toEqual(solid("#00ff00"));
  });
  it("follows use and symbol, and survives one that points at itself", () => {
    const r = importSvg(
      svg(
        `<defs><circle id="c" r="5"/></defs><use href="#c" x="20" y="30"/><use id="u" xlink:href="#u"/>`,
      ),
    );
    expect(r.nodes.length).toBe(1);
    expect(boundsOf(r.nodes[0])!.x).toBeCloseTo(15);
  });
  it("places gradients in both kinds of units", () => {
    const stops = `<stop offset="0" stop-color="#fff"/><stop offset="1" stop-opacity=".5"/>`;
    const at = (attrs: string) =>
      (
        one(
          `<linearGradient id="g" ${attrs}>${stops}</linearGradient><rect x="20" y="20" width="40" height="40" fill="url(#g)"/>`,
        ) as RectNode
      ).style.fill;
    expect(at("")).toMatchObject({ type: "linear", from: { x: 0, y: 0 }, to: { x: 1, y: 0 } });
    expect(at(`gradientUnits="userSpaceOnUse" x1="20" y1="20" x2="20" y2="60"`)).toMatchObject({
      from: { x: 0, y: 0 },
      to: { x: 0, y: 1 },
      stops: [{ alpha: 1 }, { alpha: 0.5 }],
    });
  });
  it("never loads remote images and says what it left out", () => {
    const r = importSvg(
      svg(
        `<image href="https://example.com/a.png" width="9" height="9"/><script>alert(1)</script><rect width="1" height="1" filter="url(#f)"/>`,
      ),
    );
    expect(r.nodes.length).toBe(1);
    expect(r.skipped).toEqual(["linked image", "script", "filter"]);
  });
  it("rejects files that are not SVG", () => {
    expect(() => importSvg("<html></html>")).toThrow();
    expect(() => importSvg("<svg")).toThrow();
  });
  it("reads colors and transforms", () => {
    expect(parseColor("rgb(255, 0, 50%)")).toEqual({ color: "#ff0080", alpha: 1 });
    expect(parseColor("#12345680")!.alpha).toBeCloseTo(0.5, 1);
    expect(parseColor("none")).toBeNull();
    const p = apply(parseTransform("rotate(90 10 10) translate(5,0)"), { x: 10, y: 10 });
    expect([p.x, p.y].map(Math.round)).toEqual([10, 15]);
  });
});

describe("SVG export", () => {
  it("survives a round trip", () => {
    const text: TextNode = {
      ...base("T"),
      type: "text",
      m: translate(5, 50),
      text: "Hi & <bye>\nTwo",
      font: "Georgia",
      size: 20,
      weight: 700,
      italic: true,
      align: "center",
      leading: 1.4,
      tracking: 1,
      style: DEFAULT_STYLE,
    };
    const clip: Node = {
      ...base("C"),
      type: "group",
      clip: true,
      children: [
        { ...rect, id: "m" },
        { ...rect, id: "n", opacity: 0.5, blend: "multiply" },
      ],
    };
    const out = boardSvg(withNodes(rect, text, clip), newDoc(100, 100).artboards[0], false),
      back = importSvg(out);
    const [a, t, c] = (back.nodes[0] as GroupNode).children;
    expect(back.skipped).toEqual([]);
    const [b, want] = [boundsOf(a)!, boundsOf(rect)!];
    for (const k of ["x", "y", "w", "h"] as const) expect(b[k]).toBeCloseTo(want[k], 2);
    expect(t).toMatchObject({
      text: "Hi & <bye>\nTwo",
      font: "Georgia",
      weight: 700,
      italic: true,
      align: "center",
      tracking: 1,
    });
    expect((t as TextNode).leading).toBeCloseTo(1.4);
    expect((t as TextNode).m[5]).toBeCloseTo(50, 1);
    expect(c).toMatchObject({ clip: true });
    expect(((c as GroupNode).children[1] as GroupNode).children[0]).toMatchObject({
      opacity: 0.5,
      blend: "multiply",
    });
  });
  it("exports only the selection when asked", () => {
    const other = { ...rect, id: "other", name: "Other" };
    const out = toSvg(withNodes(rect, other), {
      region: { x: 0, y: 0, w: 50, h: 50 },
      only: new Set(["other"]),
    });
    expect(out.match(/<path/g)!.length).toBe(1);
  });
});

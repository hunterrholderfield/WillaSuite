import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Willa, willaVariantNames } from "../src/index";

const asset = (path: string) => readFileSync(new URL(`../assets/${path}`, import.meta.url));

test("two Willas on one page never share a clip path id", () => {
  const html = renderToStaticMarkup(
    <>
      <Willa />
      <Willa />
    </>,
  );
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
  for (const id of ids) assert.ok(html.includes(`url(#${id})`));
});

test("is decorative without a title and labelled with one", () => {
  assert.match(renderToStaticMarkup(<Willa />), /aria-hidden="true"/);
  const labelled = renderToStaticMarkup(<Willa title="WillaSuite" />);
  assert.match(labelled, /role="img" aria-label="WillaSuite"/);
  assert.doesNotMatch(labelled, /aria-hidden/);
});

test("motion is opt-in and respects reduced motion", () => {
  assert.doesNotMatch(renderToStaticMarkup(<Willa />), /<style>/);
  const css = renderToStaticMarkup(<Willa animated />).match(/<style>(.*)<\/style>/s)?.[1] ?? "";
  assert.match(css, /animation:/);
  assert.doesNotMatch(css, /&(gt|lt|quot|amp|#)/, "React must not escape the CSS");
  assert.ok(css.indexOf("prefers-reduced-motion:no-preference") < css.indexOf("animation:"));
});

for (const variant of willaVariantNames) {
  test(`${variant} assets match the component`, () => {
    const fresh = renderToStaticMarkup(<Willa variant={variant} size={512} badge />);
    assert.equal(asset(`svg/${variant}.svg`).toString(), fresh, "run build:assets");
  });

  test(`${variant} icons are well formed`, () => {
    const ico = asset(`icons/${variant}/icon.ico`);
    assert.equal(ico.readUInt16LE(2), 1);
    const count = ico.readUInt16LE(4);
    const last = 6 + 16 * (count - 1);
    assert.equal(ico.readUInt32LE(last + 8) + ico.readUInt32LE(last + 12), ico.length);
    const icns = asset(`icons/${variant}/icon.icns`);
    assert.equal(icns.toString("latin1", 0, 4), "icns");
    assert.equal(icns.readUInt32BE(4), icns.length);
  });
}

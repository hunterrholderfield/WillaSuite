import type { Page } from "@playwright/test";
import { expect, type Shop, test } from "./helpers";

const WHITE = [255, 255, 255, 255],
  RED = [255, 0, 0, 255],
  BLUE = [0, 0, 255, 255];

/** The layers as "name" or "group(inside, inside)", bottom to top. */
const outline = (shop: Shop) =>
  shop.store((m) => {
    const { layers } = m.session()!.state;
    const list = (parent: string | null): string =>
      layers
        .filter((l) => l.parent === parent)
        .map((l) => (l.kind === "group" ? `${l.name}(${list(l.id)})` : l.name))
        .join(", ");
    return list(null);
  });
const row = (page: Page, name: string) =>
  page.locator(".layer").filter({ has: page.getByRole("button", { name, exact: true }) });
const name = (page: Page, text: string) =>
  row(page, text).getByRole("button", { name: text, exact: true });

/** White background, a red rectangle on the left and a blue ellipse box on the right. */
async function twoShapes(shop: Shop, page: Page) {
  await shop.create();
  await page.keyboard.press("u");
  await shop.color("#ff0000");
  await shop.drag([
    [50, 100],
    [150, 200],
  ]);
  await shop.color("#0000ff");
  await shop.drag([
    [200, 100],
    [300, 200],
  ]);
  await page.evaluate(`import('/src/state/actions.ts').then(async (a) => {
    const m = await import('/src/state/store.ts');
    const [, r, b] = m.session().state.layers;
    a.updateLayer(r.id, 'x', { name: 'Red' });
    a.updateLayer(b.id, 'x', { name: 'Blue' });
  })`);
  await page.keyboard.press("v");
}
async function groupBoth(shop: Shop, page: Page) {
  await twoShapes(shop, page);
  await name(page, "Red").click({ modifiers: ["Control"] });
  await page.keyboard.press("Control+g");
  expect(await outline(shop)).toBe("Background, Group 1(Red, Blue)");
}

test("groups picked layers, moves them together and undoes", async ({ shop, page }) => {
  await groupBoth(shop, page);
  // Grabbing one shape moves the whole picked group.
  await shop.drag(
    [
      [100, 150],
      [100, 230],
    ],
    ["Control"],
  );
  expect(await shop.pixel(100, 230)).toEqual(RED);
  expect(await shop.pixel(250, 230)).toEqual(BLUE);
  expect(await shop.pixel(250, 120)).toEqual(WHITE);
  await page.keyboard.press("Control+z");
  expect(await shop.pixel(250, 120)).toEqual(BLUE);
  // With a layer inside picked, only that one moves.
  await name(page, "Red").click();
  await shop.drag(
    [
      [100, 150],
      [100, 230],
    ],
    ["Control"],
  );
  expect(await shop.pixel(100, 230)).toEqual(RED);
  expect(await shop.pixel(250, 230)).toEqual(WHITE);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  expect(await outline(shop)).toBe("Background, Red, Blue");
});

test("scales and turns a group around its shared box", async ({ shop, page }) => {
  await groupBoth(shop, page);
  // The box runs from 50,100 to 300,200. Dragging its corner doubles the right-hand gap.
  await shop.drag([
    [300, 200],
    [175, 150],
  ]);
  expect(await shop.pixel(75, 125)).toEqual(RED);
  expect(await shop.pixel(150, 125)).toEqual(BLUE);
  expect(await shop.pixel(250, 150)).toEqual(WHITE);
  await page.keyboard.press("Control+z");
  await shop.menu("Layer", "Flip layer left to right");
  expect(await shop.pixel(100, 150)).toEqual(BLUE);
  expect(await shop.pixel(250, 150)).toEqual(RED);
});

test("opacity, hiding, masks and locks apply to the whole group", async ({ shop, page }) => {
  await groupBoth(shop, page);
  const set = (patch: string) =>
    page.evaluate(
      `Promise.all([import('/src/state/store.ts'), import('/src/state/actions.ts')]).then(([m, a]) => a.updateLayer(m.session().state.activeId, 'x', ${patch}))`,
    );
  await set("{ opacity: 0.5 }");
  for (const [x, want] of [
    [100, [255, 128, 128, 255]],
    [250, [128, 128, 255, 255]],
    [20, WHITE],
  ] as const) {
    const got = await shop.pixel(x, 150);
    got.forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThanOrEqual(1));
  }
  await set("{ opacity: 1 }");
  await page.getByRole("button", { name: "Hide Group 1" }).click();
  expect(await shop.pixel(100, 150)).toEqual(WHITE);
  await page.getByRole("button", { name: "Show Group 1" }).click();

  await page.getByRole("button", { name: "Add mask" }).last().click();
  await shop.color("#000000");
  await page.keyboard.press("b");
  await shop.drag([
    [40, 150],
    [320, 150],
  ]);
  expect(await shop.pixel(100, 150)).toEqual(WHITE);
  expect(await shop.pixel(250, 150)).toEqual(WHITE);
  expect(await shop.pixel(250, 190)).toEqual(BLUE);

  await page.getByLabel("Lock group").check();
  await name(page, "Red").click();
  await shop.click(100, 260);
  await expect(page.getByText("“Group 1” is locked.")).toBeVisible();
  expect(await shop.pixel(100, 260)).toEqual(WHITE);
});

test("a group can blend through or on its own", async ({ shop, page }) => {
  await groupBoth(shop, page);
  await name(page, "Blue").click();
  await shop.menu("Adjust", "Invert");
  expect(await outline(shop)).toBe("Background, Group 1(Red, Blue, Invert)");
  expect(await shop.pixel(20, 20)).toEqual([0, 0, 0, 255]);
  await name(page, "Group 1").click();
  await page.getByRole("combobox", { name: "Blending" }).selectOption("Normal");
  expect(await shop.pixel(20, 20)).toEqual(WHITE);
  expect(await shop.pixel(100, 150)).toEqual([0, 255, 255, 255]);
  await page.getByRole("combobox", { name: "Blending" }).selectOption("Pass through");
  expect(await shop.pixel(20, 20)).toEqual([0, 0, 0, 255]);
});

test("layers drag in and out, and groups fold", async ({ shop, page }) => {
  await twoShapes(shop, page);
  await shop.menu("Layer", "New empty group");
  expect(await outline(shop)).toBe("Background, Red, Blue, Group 1()");
  const group = row(page, "Group 1");
  await row(page, "Red").dragTo(group);
  await row(page, "Blue").dragTo(group);
  expect(await outline(shop)).toBe("Background, Group 1(Red, Blue)");
  // Dropping on the lower half of a layer puts it below that one.
  await row(page, "Blue").dragTo(row(page, "Red"), { targetPosition: { x: 120, y: 40 } });
  expect(await outline(shop)).toBe("Background, Group 1(Blue, Red)");
  await row(page, "Red").dragTo(group, { targetPosition: { x: 120, y: 4 } });
  expect(await outline(shop)).toBe("Background, Group 1(Blue), Red");
  // A group never goes inside itself.
  await group.dragTo(row(page, "Blue"));
  expect(await outline(shop)).toBe("Background, Group 1(Blue), Red");

  await page.getByRole("button", { name: "Layers in Group 1" }).click();
  await expect(row(page, "Blue")).toHaveCount(0);
  // Double-clicking the shape in the picture reaches inside the group and unfolds it.
  await page.mouse.dblclick(...(await shop.screen(250, 150)));
  await expect(row(page, "Blue")).toHaveClass(/is-active/);

  await page.keyboard.press("Control+]");
  expect(await outline(shop)).toBe("Background, Group 1(), Blue, Red");
});

test("duplicates, merges, ungroups and deletes groups", async ({ shop, page }) => {
  await groupBoth(shop, page);
  await page.getByRole("button", { name: "Duplicate layer" }).click();
  expect(await outline(shop)).toBe("Background, Group 1(Red, Blue), Group 1 copy(Red, Blue)");
  expect(await shop.store((m) => new Set(m.session()!.state.layers.map((l) => l.id)).size)).toBe(7);
  await shop.menu("Layer", "Merge group");
  expect(await outline(shop)).toBe("Background, Group 1(Red, Blue), Group 1 copy");
  expect(await shop.pixel(100, 150)).toEqual(RED);
  await page.keyboard.press("Delete");
  expect(await outline(shop)).toBe("Background, Group 1(Red, Blue)");
  await name(page, "Group 1").click();
  await page.keyboard.press("Control+Shift+g");
  expect(await outline(shop)).toBe("Background, Red, Blue");
  await page.keyboard.press("Control+z");
  await name(page, "Group 1").click();
  await page.keyboard.press("Control+Shift+e");
  expect(await outline(shop)).toBe("Background");
  expect(await shop.pixel(250, 150)).toEqual(BLUE);
  await page.keyboard.press("Control+z");
  await name(page, "Group 1").click();
  await page.keyboard.press("Delete");
  expect(await outline(shop)).toBe("Background");
  expect(await shop.pixel(250, 150)).toEqual(WHITE);
});

test("what is on screen matches the document while painting in a group", async ({ shop, page }) => {
  await groupBoth(shop, page);
  await shop.menu("Layer", "New layer");
  expect(await outline(shop)).toBe("Background, Group 1(Red, Blue, Layer 2)");
  await page.evaluate(`Promise.all([import('/src/state/store.ts'), import('/src/state/actions.ts')]).then(([m, a]) => {
    const g = m.session().state.layers.find((l) => l.kind === 'group');
    a.updateLayer(g.id, 'x', { style: { shadow: { color: '#000000', opacity: 1, angle: 90, distance: 40, blur: 0 } } });
  })`);
  await shop.color("#00aa00");
  await page.keyboard.press("b");
  await shop.drag([
    [60, 40],
    [340, 40],
  ]);
  expect(await shop.pixel(200, 40)).toEqual([0, 170, 0, 255]);
  // The stroke's own shadow, cast by the group.
  expect(await shop.pixel(200, 80)).toEqual([0, 0, 0, 255]);
  const shot = await page.screenshot(),
    [x, y] = await shop.screen(200, 80);
  const seen = await page.evaluate(
    async ([data, px, py]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = document.createElement("canvas").getContext("2d")!;
      c.drawImage(img, -(px as number), -(py as number));
      return [...c.getImageData(0, 0, 1, 1).data];
    },
    [shot.toString("base64"), Math.round(x), Math.round(y)] as const,
  );
  expect(seen).toEqual([0, 0, 0, 255]);
});

import { expect, type Rgb, test } from "./helpers";

const gray: Rgb = [110, 110, 110];
const near = (a: Rgb, b: Rgb, by = 2) => {
  for (const [i, v] of a.entries()) expect(Math.abs(v - b[i])).toBeLessThanOrEqual(by);
};

test("exports an untouched photo unchanged", async ({ lab }) => {
  await lab.add([[200, 90, 40]]);
  await lab.edit("1.jpg");
  const out = await lab.export();
  expect([out.name, out.w, out.h]).toEqual(["1.png", 600, 400]);
  near(out.pixel(300, 200), [200, 90, 40], 1);
});

test("brightens by a stop, undoes it, and renews the small picture", async ({ lab, page }) => {
  await lab.add([gray]);
  await lab.edit("1.jpg");
  await lab.slide("Exposure", 1);
  const [r] = (await lab.export()).pixel(10, 10);
  // One stop doubles the light, which is about 150 in sRGB.
  expect(r).toBeGreaterThan(145);
  expect(r).toBeLessThan(156);
  await page.waitForFunction(
    `import('/src/state/store.ts').then((m) => [...m.get().photos.values()].every((p) => p.edited && p.thumb === p.edited))`,
  );
  await page.keyboard.press("Control+z");
  expect(await lab.state((s) => [...s.photos.values()][0].edits)).toBeNull();
});

test("keeps one undo step for one drag", async ({ lab, page }) => {
  await lab.add([gray]);
  await lab.edit("1.jpg");
  const box = (await page.getByRole("slider", { name: "Contrast", exact: true }).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 12 });
  expect(await lab.state((s) => s.undo.length)).toBe(0);
  await page.mouse.up();
  expect(await lab.state((s) => s.undo.length)).toBe(1);
});

test("copies edits to other photos, but not the crop", async ({ lab, page }) => {
  await lab.add([gray, gray, gray]);
  await lab.edit("3.jpg");
  await lab.slide("Warmth", 30);
  await page.keyboard.press("r");
  await page.getByLabel("Shape").selectOption("1");
  await page.keyboard.press("Control+c");
  await page.keyboard.press("g");
  await lab.tile("1.jpg").click();
  await lab.tile("2.jpg").click({ modifiers: ["Control"] });
  await page.keyboard.press("Control+v");
  expect(await lab.state((s) => [...s.photos.values()].map((p) => p.edits))).toEqual([
    { temp: 30 },
    { temp: 30 },
    { temp: 30, ratio: 1, crop: expect.any(Object) },
  ]);
});

test("crops by dragging a corner, and turns", async ({ lab, page }) => {
  await lab.add([gray]);
  await lab.edit("1.jpg");
  await page.keyboard.press("r");
  const grip = (await page.getByTestId("grip1,1").boundingBox())!,
    [x0, y0] = await lab.at(0, 0),
    [x1, y1] = await lab.at(1, 1),
    at = [grip.x + grip.width / 2, grip.y + grip.height / 2];
  await page.mouse.move(at[0], at[1]);
  await page.mouse.down();
  await page.mouse.move(at[0] - (x1 - x0) / 2, at[1] - (y1 - y0) / 4, { steps: 5 });
  await page.mouse.up();
  const out = await lab.export();
  expect(Math.abs(out.w - 300)).toBeLessThan(5);
  expect(Math.abs(out.h - 300)).toBeLessThan(5);
  await page.keyboard.press("]");
  await page.keyboard.press("]");
  await page.keyboard.press("]");
  expect(await lab.state((s) => [...s.photos.values()][0].edits?.turns)).toBe(3);
});

test("brightens only what the brush painted", async ({ lab, page }) => {
  await lab.add([gray]);
  await lab.edit("1.jpg");
  await page.keyboard.press("m");
  await page.getByRole("button", { name: "Brush", exact: true }).click();
  await page.mouse.move(...(await lab.at(0.2, 0.5)));
  await page.mouse.down();
  await page.mouse.move(...(await lab.at(0.5, 0.5)), { steps: 8 });
  await page.mouse.up();
  await lab.slide("Exposure", 2);
  const out = await lab.export();
  expect(out.pixel(200, 200)[0]).toBeGreaterThan(180);
  near(out.pixel(500, 200), gray);
  near(out.pixel(200, 50), gray);
  await page.keyboard.press("Delete");
  expect(await lab.state((s) => [...s.photos.values()][0].edits)).toBeNull();
});

test("darkens one side with a fade", async ({ lab, page }) => {
  await lab.add([gray]);
  await lab.edit("1.jpg");
  await page.keyboard.press("m");
  await page.getByRole("button", { name: "Fade", exact: true }).click();
  await lab.slide("Exposure", -2);
  const out = await lab.export();
  expect(out.pixel(300, 10)[0]).toBeLessThan(70);
  near(out.pixel(300, 380), gray);
});

test("repairs a spot", async ({ lab, page }) => {
  await lab.add([gray], true);
  await lab.edit("1.jpg");
  await page.keyboard.press("q");
  await lab.slide("Size", 5);
  await page.mouse.click(...(await lab.at(0.5, 0.5)));
  expect(await lab.state((s) => [...s.photos.values()][0].edits?.heals?.length)).toBe(1);
  near((await lab.export()).pixel(300, 200), gray, 3);
});

test("finds the white balance from a gray place", async ({ lab, page }) => {
  await lab.add([[150, 120, 95]]);
  await lab.edit("1.jpg");
  await page.getByRole("button", { name: "Pick something that should be gray" }).click();
  await page.mouse.click(...(await lab.at(0.5, 0.5)));
  const [r, g, b] = (await lab.export()).pixel(300, 200);
  expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(5);
});

test("applies a look and saves another", async ({ lab, page }) => {
  await lab.add([[150, 120, 95]]);
  await lab.edit("1.jpg");
  await page.keyboard.press("l");
  await page.getByRole("button", { name: "Newsprint" }).click();
  const [r, g, b] = (await lab.export()).pixel(300, 200);
  expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(3);
  await page.getByRole("button", { name: "Save these edits as a look" }).click();
  await page.getByLabel("Name").fill("Mine");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Mine", exact: true })).toBeVisible();
});

test("makes another version with its own edits", async ({ lab, page }) => {
  await lab.add([gray]);
  await lab.edit("1.jpg");
  await page.keyboard.press("Control+'");
  await expect(page.getByText("1.jpg (version 2)")).toBeVisible();
  await lab.ready();
  await lab.slide("Contrast", 20);
  expect(await lab.state((s) => [...s.photos.values()].map((p) => p.edits))).toEqual([
    null,
    { contrast: 20 },
  ]);
});

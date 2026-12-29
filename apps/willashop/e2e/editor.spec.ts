import { readFile } from "node:fs/promises";
import { expect, test } from "./helpers";

const WHITE = [255, 255, 255, 255];

test("paints, undoes and redoes", async ({ shop, page }) => {
  await shop.create();
  await shop.color("#ff0000");
  await page.keyboard.press("b");
  await shop.drag([
    [50, 100],
    [200, 100],
  ]);
  expect(await shop.pixel(120, 100)).toEqual([255, 0, 0, 255]);
  expect(await shop.pixel(120, 200)).toEqual(WHITE);
  await page.keyboard.press("Control+z");
  expect(await shop.pixel(120, 100)).toEqual(WHITE);
  await page.keyboard.press("Control+Shift+z");
  expect(await shop.pixel(120, 100)).toEqual([255, 0, 0, 255]);
  await page.keyboard.press("e");
  await shop.drag([
    [50, 100],
    [200, 100],
  ]);
  expect((await shop.pixel(120, 100))[3]).toBe(0);
});

test("keeps painting inside the selection", async ({ shop, page }) => {
  await shop.create();
  await page.keyboard.press("m");
  await shop.drag([
    [100, 50],
    [200, 250],
  ]);
  await shop.color("#0000ff");
  await page.keyboard.press("b");
  await shop.drag([
    [20, 150],
    [380, 150],
  ]);
  expect(await shop.pixel(150, 150)).toEqual([0, 0, 255, 255]);
  expect(await shop.pixel(98, 150)).toEqual(WHITE);
  expect(await shop.pixel(201, 150)).toEqual(WHITE);
  // Moving with a selection lifts only those pixels.
  await page.keyboard.press("v");
  await shop.drag([
    [150, 150],
    [150, 200],
  ]);
  expect(await shop.pixel(150, 200)).toEqual([0, 0, 255, 255]);
  expect((await shop.pixel(150, 60))[3]).toBe(0);
  await page.keyboard.press("Control+d");
  expect(await shop.store((m) => m.session()!.state.selection)).toBeNull();
});

test("adds, subtracts and inverts selections", async ({ shop, page }) => {
  await shop.create();
  await page.keyboard.press("m");
  await shop.drag([
    [10, 10],
    [60, 60],
  ]);
  await shop.drag(
    [
      [100, 10],
      [160, 60],
    ],
    ["Shift"],
  );
  await shop.drag(
    [
      [30, 0],
      [120, 100],
    ],
    ["Alt"],
  );
  await shop.color("#00ff00");
  await page.keyboard.press("Alt+Backspace");
  expect(await shop.pixel(20, 30)).toEqual([0, 255, 0, 255]);
  expect(await shop.pixel(50, 30)).toEqual(WHITE);
  expect(await shop.pixel(150, 30)).toEqual([0, 255, 0, 255]);
  await page.keyboard.press("Control+Shift+i");
  await shop.color("#000000");
  await page.keyboard.press("Alt+Backspace");
  expect(await shop.pixel(50, 30)).toEqual([0, 0, 0, 255]);
  expect(await shop.pixel(20, 30)).toEqual([0, 255, 0, 255]);
});

test("adjustment layers can be masked by painting", async ({ shop, page }) => {
  await shop.create();
  await page.keyboard.press("Control+i");
  expect(await shop.pixel(100, 100)).toEqual([0, 0, 0, 255]);
  await page.getByRole("button", { name: "Add mask" }).last().click();
  await shop.color("#000000");
  await page.keyboard.press("b");
  await shop.drag([
    [50, 100],
    [200, 100],
  ]);
  expect(await shop.pixel(120, 100)).toEqual(WHITE);
  expect(await shop.pixel(120, 200)).toEqual([0, 0, 0, 255]);
  await page.getByRole("button", { name: "Invert mask" }).click();
  expect(await shop.pixel(120, 100)).toEqual([0, 0, 0, 255]);
  expect(await shop.pixel(120, 200)).toEqual(WHITE);
});

test("text is typed on the image and stays editable", async ({ shop, page }) => {
  await shop.create();
  await page.keyboard.press("t");
  await shop.click(60, 150);
  await page.keyboard.type("Willa");
  await page.keyboard.press("Escape");
  const text = () =>
    shop.store((m) =>
      m.session()!.state.layers.map((l) => (l.kind === "text" ? l.text.text : l.kind)),
    );
  expect(await text()).toEqual(["raster", "Willa"]);
  await shop.click(90, 150);
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await page.keyboard.press("Escape");
  expect(await text()).toEqual(["raster", "Willa!"]);
  // Clicking without typing leaves nothing behind.
  await shop.click(300, 40);
  await page.keyboard.press("Escape");
  expect(await text()).toEqual(["raster", "Willa!"]);
});

test("shapes move, scale and rotate", async ({ shop, page }) => {
  await shop.create();
  await shop.color("#3366cc");
  await page.keyboard.press("u");
  await shop.drag([
    [100, 100],
    [200, 150],
  ]);
  expect(await shop.pixel(150, 125)).toEqual([51, 102, 204, 255]);
  await page.keyboard.press("v");
  await shop.drag(
    [
      [150, 125],
      [170, 145],
    ],
    ["Control"],
  );
  expect(await shop.pixel(105, 105)).toEqual(WHITE);
  expect(await shop.pixel(215, 165)).toEqual([51, 102, 204, 255]);
  // The corner at (220, 170) pulls the shape to twice its size.
  await shop.drag([
    [220, 170],
    [320, 220],
  ]);
  expect(await shop.pixel(310, 215)).toEqual([51, 102, 204, 255]);
  await page.keyboard.press("Control+z");
  expect(await shop.pixel(310, 215)).toEqual(WHITE);
});

test("crop keeps hidden pixels and can be undone", async ({ shop, page }) => {
  await shop.create();
  await shop.color("#ff0000");
  await page.keyboard.press("b");
  await shop.drag([
    [300, 200],
    [350, 200],
  ]);
  await page.keyboard.press("c");
  await shop.drag([
    [0, 0],
    [200, 100],
  ]);
  await page.keyboard.press("Enter");
  const size = () =>
    shop.store((m) => {
      const s = m.session()!.state;
      return [s.width, s.height];
    });
  expect(await size()).toEqual([200, 200]);
  expect(await shop.pixel(120, 100)).toEqual([255, 0, 0, 255]);
  await page.keyboard.press("Control+z");
  expect(await size()).toEqual([400, 300]);
  expect(await shop.pixel(320, 200)).toEqual([255, 0, 0, 255]);
});

test("filters preview, cancel and apply", async ({ shop, page }) => {
  await shop.create();
  await page.keyboard.press("m");
  await shop.drag([
    [0, 0],
    [200, 300],
  ]);
  await shop.color("#000000");
  await page.keyboard.press("Alt+Backspace");
  await page.keyboard.press("Control+d");
  await shop.menu("Filter", "Blur", "Gaussian blur");
  await expect.poll(() => shop.store((m) => m.session()!.live !== null)).toBe(true);
  expect(await shop.pixel(203, 100)).toEqual(WHITE);
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(await shop.store((m) => m.session()!.live)).toBeNull();
  await shop.menu("Filter", "Blur", "Gaussian blur");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect.poll(async () => (await shop.pixel(203, 100))[0]).toBeLessThan(220);
  expect(await shop.pixel(390, 100)).toEqual(WHITE);
});

test("heals a spot and clones a mark", async ({ shop, page }) => {
  await shop.create();
  await shop.color("#8090a0");
  await page.keyboard.press("Alt+Backspace");
  await shop.color("#ff0000");
  await page.keyboard.press("b");
  await page.getByRole("textbox", { name: "Size value" }).fill("12");
  await page.keyboard.press("Enter");
  await shop.click(100, 100);
  await page.keyboard.press("s");
  expect(await shop.store((m) => m.get().tool)).toBe("clone");
  await shop.click(100, 100, ["Alt"]);
  await shop.click(300, 200);
  expect((await shop.pixel(300, 200))[0]).toBeGreaterThan(240);
  await page.keyboard.press("j");
  await shop.click(100, 100);
  const [r, g, b] = await shop.pixel(100, 100);
  expect(Math.max(Math.abs(r - 128), Math.abs(g - 144), Math.abs(b - 160))).toBeLessThan(4);
});

test("fill and gradient respect the image", async ({ shop, page }) => {
  await shop.create();
  await shop.color("#112233");
  await page.keyboard.press("g");
  await shop.click(10, 10);
  expect(await shop.pixel(399, 299)).toEqual([17, 34, 51, 255]);
  await page.keyboard.press("d");
  await shop.drag([
    [0, 150],
    [399, 150],
  ]);
  const [left, right] = [await shop.pixel(5, 20), await shop.pixel(394, 20)];
  expect(left[0]).toBeLessThan(30);
  expect(right[0]).toBeGreaterThan(240);
});

test("projects and PSD files come back the same", async ({ shop, page }) => {
  await shop.create();
  await shop.color("#cc3311");
  await page.keyboard.press("u");
  await shop.drag([
    [100, 100],
    [200, 200],
  ]);
  await page.keyboard.press("t");
  await shop.click(220, 60);
  await page.keyboard.type("Hi");
  await page.keyboard.press("Escape");
  await page.keyboard.press("m");
  await shop.drag([
    [0, 0],
    [150, 300],
  ]);
  await shop.menu("Adjust", "Invert");
  const spots = [
    [120, 120],
    [180, 120],
    [20, 20],
    [390, 290],
  ] as [number, number][];
  const read = async () => {
    const out: number[][] = [];
    for (const s of spots) out.push(await shop.pixel(...s));
    return out;
  };
  const before = await read();
  expect(before[0]).toEqual([51, 204, 238, 255]);
  expect(before[1]).toEqual([204, 51, 17, 255]);

  const reopen = async (path: string, name: string) => {
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("Control+o");
    await (await chooser).setFiles({ name, mimeType: "", buffer: await readFile(path) });
    await expect.poll(() => shop.store((m) => m.session()!.name)).toBe(name.split(".")[0]);
  };
  let download = page.waitForEvent("download");
  await page.keyboard.press("Control+s");
  await reopen(await (await download).path(), "again.willashop");
  expect(await read()).toEqual(before);
  expect(await shop.store((m) => m.session()!.state.layers.map((l) => [l.kind, !!l.mask]))).toEqual(
    [
      ["raster", false],
      ["shape", false],
      ["text", false],
      ["adjustment", true],
    ],
  );

  await page.keyboard.press("Control+e");
  await page.getByLabel("Format").selectOption("psd");
  download = page.waitForEvent("download");
  await page.getByRole("dialog").getByRole("button", { name: "Export" }).click();
  await reopen(await (await download).path(), "layers.psd");
  expect(await read()).toEqual(before);
});

test("exports a real JPEG and WebP", async ({ shop, page }) => {
  await shop.create();
  for (const [format, magic] of [
    ["jpeg", "ffd8ff"],
    ["webp", "52494646"],
  ]) {
    await page.keyboard.press("Control+e");
    await page.getByLabel("Format").selectOption(format);
    await expect(page.getByAltText("Preview of the exported file")).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("dialog").getByRole("button", { name: "Export" }).click();
    const data = await readFile(await (await download).path());
    expect(data.toString("hex").startsWith(magic)).toBe(true);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});

test("resizes, rotates and merges", async ({ shop, page }) => {
  await shop.create();
  await shop.color("#ff0000");
  await page.keyboard.press("u");
  await shop.drag([
    [0, 0],
    [100, 100],
  ]);
  await shop.menu("Image", "Rotate right");
  expect(await shop.pixel(290, 10)).toEqual([255, 0, 0, 255]);
  await page.keyboard.press("Control+Alt+i");
  await page.getByRole("button", { name: "50%" }).click();
  await page.getByRole("button", { name: "Resize", exact: true }).click();
  expect(await shop.store((m) => m.session()!.state.width)).toBe(150);
  expect(await shop.pixel(145, 5)).toEqual([255, 0, 0, 255]);
  await page.keyboard.press("Control+Shift+e");
  expect(await shop.store((m) => m.session()!.state.layers.length)).toBe(1);
  expect(await shop.pixel(145, 5)).toEqual([255, 0, 0, 255]);
  expect(await shop.pixel(20, 100)).toEqual(WHITE);
});

test("finds commands by typing and asks before closing", async ({ shop, page }) => {
  await shop.create();
  await page.keyboard.press("Control+k");
  await page.keyboard.type("posterize");
  await page.keyboard.press("Enter");
  expect(await shop.store((m) => m.session()!.state.layers.length)).toBe(2);
  await page.keyboard.press("Control+w");
  await page.getByRole("button", { name: "Close without saving" }).click();
  await expect(page.getByRole("heading", { name: "Bring Willa a picture" })).toBeVisible();
});

test("layer effects, clipping and blending draw as expected", async ({ shop, page }) => {
  await shop.create();
  await shop.color("#4080c0");
  await page.keyboard.press("u");
  await shop.drag([
    [100, 100],
    [200, 200],
  ]);
  await page.getByText("Effects").click();
  await page.getByLabel("Outline", { exact: true }).last().check();
  expect(await shop.pixel(97, 150)).toEqual(WHITE);
  await page.getByLabel("Shadow", { exact: true }).check();
  expect((await shop.pixel(210, 206))[0]).toBeLessThan(250);
  // A clipped layer shows only inside the shape.
  await page.keyboard.press("Control+Shift+n");
  await shop.color("#ff0000");
  await page.keyboard.press("Alt+Backspace");
  await page.getByLabel("Clip to the layer below").check();
  expect(await shop.pixel(150, 150)).toEqual([255, 0, 0, 255]);
  expect(await shop.pixel(20, 20)).toEqual(WHITE);
  await page.getByLabel("Blending").selectOption("multiply");
  expect(await shop.pixel(150, 150)).toEqual([64, 0, 0, 255]);
});

test("what is on screen matches the document", async ({ shop, page }) => {
  await shop.create();
  await shop.color("#22aa55");
  await page.keyboard.press("b");
  await shop.drag([
    [100, 60],
    [300, 60],
  ]);
  await page.keyboard.press("h");
  for (const zoom of [0.5, 1, 4]) {
    await page.evaluate(`import('/src/state/store.ts').then((m) => m.zoomTo(${zoom}))`);
    await page.evaluate(
      "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))",
    );
    const box = (await page.getByTestId("viewport").boundingBox())!;
    const [x, y] = await shop.screen(200, 60);
    const [r, g, b] = await page.evaluate(
      ([px, py]) => [
        ...document
          .querySelector<HTMLCanvasElement>("canvas[role=img]")!
          .getContext("2d")!
          .getImageData(px, py, 1, 1).data,
      ],
      [Math.round(x - box.x), Math.round(y - box.y)],
    );
    // At 4x the stroke can be off screen, where the canvas is clear.
    if (y - box.y > 0) expect([zoom, r, g, b]).toEqual([zoom, 34, 170, 85]);
  }
});

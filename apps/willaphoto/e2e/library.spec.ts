import { expect, type Rgb, test } from "./helpers";

const four: Rgb[] = [
  [180, 60, 60],
  [60, 180, 60],
  [60, 60, 180],
  [150, 150, 150],
];

test("rates, flags and filters, and takes it back", async ({ lab, page }) => {
  await lab.add(four);
  await lab.tile("2.jpg").click();
  await page.keyboard.press("4");
  await page.keyboard.press("p");
  await lab.tile("3.jpg").click({ modifiers: ["Control"] });
  await page.keyboard.press("7");
  const marks = () =>
    lab.state((s) => [...s.photos.values()].map((p) => [p.rating, p.flag, p.label]));
  expect(await marks()).toEqual([
    [0, 0, 0],
    [4, 1, 2],
    [0, 0, 2],
    [0, 0, 0],
  ]);
  await page.getByRole("button", { name: "Filter" }).click();
  await page.getByRole("combobox", { name: "Flag" }).selectOption("picked");
  await expect(page.locator(".tile")).toHaveCount(1);
  await page.getByRole("button", { name: "Show everything again" }).click();
  await expect(page.locator(".tile")).toHaveCount(4);
  for (let i = 0; i < 3; i++) await page.keyboard.press("Control+z");
  expect((await marks()).flat()).toEqual(new Array(12).fill(0));
  await page.keyboard.press("Control+Shift+z");
  expect((await marks())[1]).toEqual([4, 0, 0]);
});

test("moves on to the neighbor when a photo leaves the filter", async ({ lab, page }) => {
  await lab.add(four);
  await page.getByRole("button", { name: "Filter" }).click();
  await page.getByRole("combobox", { name: "Flag" }).selectOption("unmarked");
  await lab.tile("3.jpg").click();
  await page.keyboard.press("x");
  await expect(lab.tile("3.jpg")).toHaveCount(0);
  // The newest comes first, so 2 follows 3.
  await expect(lab.tile("2.jpg")).toHaveAttribute("aria-pressed", "true");
});

test("searches and adds keywords to several photos", async ({ lab, page }) => {
  await lab.add(four);
  await page.keyboard.press("Control+a");
  await page.getByRole("combobox", { name: "Add a keyword" }).fill("beach, Willa");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /^Willa/ }).click();
  await expect(page.locator(".tile")).toHaveCount(4);
  await page.keyboard.press("Control+f");
  await page.keyboard.type("willa 2026-10-03");
  await expect(page.locator(".tile")).toHaveCount(1);
});

test("drags photos into an album", async ({ lab, page }) => {
  await lab.add(four);
  await page.getByRole("button", { name: "New album" }).click();
  await page.getByRole("menuitem", { name: "New album…" }).click();
  await page.getByLabel("Name").fill("Best");
  await page.keyboard.press("Enter");
  await expect(page.getByText("No photos match.")).toBeVisible();
  await page.getByRole("button", { name: /^All photos/ }).click();
  await lab.tile("1.jpg").click();
  await lab.tile("4.jpg").click({ modifiers: ["Control"] });
  const from = (await lab.tile("4.jpg").boundingBox())!,
    to = (await page.getByRole("button", { name: /^Best/ }).boundingBox())!;
  await page.mouse.move(from.x + 50, from.y + 50);
  await page.mouse.down();
  await page.mouse.move(to.x + 30, to.y + 10, { steps: 6 });
  await page.mouse.up();
  await page.getByRole("button", { name: /^Best/ }).click();
  await expect(page.locator(".tile")).toHaveCount(2);
  await page.keyboard.press("Control+z");
  await expect(page.locator(".tile")).toHaveCount(0);
});

test("compares two photos and looks at one", async ({ lab, page }) => {
  await lab.add(four);
  await lab.tile("1.jpg").click();
  await page.keyboard.press("c");
  await expect(page.locator(".compare canvas")).toHaveCount(2);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("5");
  expect(await lab.state((s) => [...s.photos.values()].map((p) => p.rating))).toEqual([0, 5, 0, 0]);
  await page.keyboard.press("Enter");
  await page.keyboard.press("g");
  await page.keyboard.press("Enter");
  await expect(page.locator(".one canvas")).toBeVisible();
});

test("removes a photo only after asking", async ({ lab, page }) => {
  await lab.add(four);
  await lab.tile("2.jpg").click();
  await page.keyboard.press("Delete");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".tile")).toHaveCount(4);
  await page.keyboard.press("Delete");
  await page.getByRole("button", { name: "Remove from the library" }).click();
  await expect(page.locator(".tile")).toHaveCount(3);
});

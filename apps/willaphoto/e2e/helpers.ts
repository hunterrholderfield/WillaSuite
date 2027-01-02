import { readFileSync } from "node:fs";
import { test as base, type Page } from "@playwright/test";
import type { State } from "../src/state/store";

export type Rgb = [number, number, number];

/** Drives the real interface with photos that are drawn for the test. */
export class Lab {
  constructor(readonly page: Page) {}

  /**
   * Adds 600 x 400 photos called 1.jpg, 2.jpg and so on. Each is one color, with a small
   * dark spot at 300, 200 when asked.
   */
  async add(colors: Rgb[], spot = false) {
    await this.page.evaluate(
      async ([colors, spot]) => {
        const path = "/src/host/browser.ts",
          { addFiles } = (await import(path)) as typeof import("../src/host/browser"),
          list = [];
        for (const [i, c] of colors.entries()) {
          const canvas = new OffscreenCanvas(600, 400),
            x = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
          x.fillStyle = `rgb(${c.join()})`;
          x.fillRect(0, 0, 600, 400);
          if (spot) {
            x.fillStyle = "#000";
            x.beginPath();
            x.arc(300, 200, 5, 0, 7);
            x.fill();
          }
          list.push({
            name: `${i + 1}.jpg`,
            file: await canvas.convertToBlob({ type: "image/png" }),
            about: { taken: `2026-10-0${i + 1}T12:00:00`, camera: i % 2 ? "Two" : "One" },
          });
        }
        await addFiles(list);
      },
      [colors, spot] as const,
    );
    await this.page.getByTestId("grid").waitFor();
  }

  state<T>(read: (s: State) => T): Promise<T> {
    return this.page.evaluate(
      `import('/src/state/store.ts').then((m) => (${read.toString()})(m.get()))`,
    ) as Promise<T>;
  }

  tile(name: string) {
    return this.page.locator(`.tile[aria-label="${name}"]`);
  }

  /** Opens a photo for editing and waits until it is drawn. */
  async edit(name: string) {
    await this.tile(name).click();
    await this.page.keyboard.press("e");
    await this.ready();
  }
  async ready() {
    await this.page.waitForFunction(
      `import('/src/state/store.ts').then((m) => m.get().histogram !== null)`,
    );
  }

  async slide(name: string, value: number) {
    const el = this.page.getByRole("slider", { name, exact: true });
    await el.fill(String(value));
    await el.dispatchEvent("change");
  }

  /** A place on the photo, in shares of what is on screen. */
  async at(x: number, y: number): Promise<[number, number]> {
    const box = await this.page.locator(".stage canvas").boundingBox();
    if (!box) throw new Error("No photo on screen");
    return [box.x + box.width * x, box.y + box.height * y];
  }

  /** Exports as PNG and gives back the size and a way to read colors. */
  async export() {
    const { page } = this;
    await page.keyboard.press("Control+e");
    await page.getByRole("radio", { name: "PNG" }).check();
    await page.getByLabel("Sharpen for the screen").selectOption("none");
    const wait = page.waitForEvent("download");
    await page.getByRole("dialog").getByRole("button", { name: "Export", exact: true }).click();
    const file = await wait,
      data = readFileSync(await file.path()).toString("base64"),
      picture = await page.evaluate(async (data) => {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
          bitmap = await createImageBitmap(new Blob([bytes])),
          canvas = new OffscreenCanvas(bitmap.width, bitmap.height),
          x = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
        x.drawImage(bitmap, 0, 0);
        return {
          w: bitmap.width,
          h: bitmap.height,
          data: Array.from(x.getImageData(0, 0, bitmap.width, bitmap.height).data),
        };
      }, data);
    return {
      name: file.suggestedFilename(),
      w: picture.w,
      h: picture.h,
      pixel: (x: number, y: number) =>
        picture.data.slice((y * picture.w + x) * 4, (y * picture.w + x) * 4 + 3) as Rgb,
    };
  }
}

export const test = base.extend<{ lab: Lab }>({
  lab: async ({ page }, use) => {
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    await page.goto("/");
    await page.getByRole("heading", { name: "Where are your photos?" }).waitFor();
    await use(new Lab(page));
    if (problems.length) throw new Error(`The page reported errors:\n${problems.join("\n")}`);
  },
});
export { expect } from "@playwright/test";

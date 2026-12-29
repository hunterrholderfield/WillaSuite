import { test as base, type Page } from "@playwright/test";

type Store = typeof import("../src/state/store");

/** Drives the real interface, and reads the document the way the exporter does. */
export class Shop {
  constructor(readonly page: Page) {}

  async create(width = 400, height = 300) {
    await this.page.getByRole("button", { name: "New image" }).click();
    for (const [name, value] of [
      ["Width", width],
      ["Height", height],
    ] as const) {
      await this.page.getByRole("textbox", { name, exact: true }).fill(String(value));
      await this.page.keyboard.press("Tab");
    }
    await this.page.getByRole("button", { name: "Create" }).click();
    await this.page.getByTestId("viewport").waitFor();
    await this.page.waitForTimeout(80);
  }

  /** Runs a function with the app's own modules. */
  async store<T>(fn: (m: Store) => T): Promise<T> {
    return this.page.evaluate(`import('/src/state/store.ts').then(${fn.toString()})`) as Promise<T>;
  }

  async screen(x: number, y: number) {
    const v = await this.store((m) => m.session()!.view);
    const box = (await this.page.getByTestId("viewport").boundingBox())!;
    return [box.x + v.x + x * v.zoom, box.y + v.y + y * v.zoom] as const;
  }

  /** Drags through points given in document pixels. */
  async drag(points: [number, number][], keys: string[] = []) {
    const { mouse, keyboard } = this.page;
    for (const k of keys) await keyboard.down(k);
    await mouse.move(...(await this.screen(...points[0])));
    await mouse.down();
    for (const p of points.slice(1)) await mouse.move(...(await this.screen(...p)), { steps: 5 });
    await mouse.up();
    for (const k of keys) await keyboard.up(k);
  }
  async click(x: number, y: number, keys: string[] = []) {
    await this.drag([[x, y]], keys);
  }

  /** Straight-alpha RGBA of the flattened document. */
  async pixel(x: number, y: number): Promise<number[]> {
    return this.page.evaluate(
      `Promise.all([import('/src/state/store.ts'), import('/src/engine/compositor.ts')]).then(([m, c]) =>
        [...c.flatten(m.session().state).getContext('2d').getImageData(${x}, ${y}, 1, 1).data])`,
    ) as Promise<number[]>;
  }
  async menu(top: string, ...path: string[]) {
    await this.page.getByRole("button", { name: top, exact: true }).click();
    for (const p of path) await this.page.getByRole("menuitem", { name: p }).first().click();
  }
  async color(front: string) {
    await this.page.evaluate(
      `import('/src/state/store.ts').then((m) => m.set({ fg: '${front}' }))`,
    );
  }
}

export const test = base.extend<{ shop: Shop }>({
  shop: async ({ page }, use) => {
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    await page.goto("/");
    await use(new Shop(page));
    if (problems.length) throw new Error(`The page reported errors:\n${problems.join("\n")}`);
  },
});
export { expect } from "@playwright/test";

import type { Page } from "@playwright/test";
import { initializeCanvas, type Layer as PsdLayer, readPsd, writePsd } from "ag-psd";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { DocState, GroupLayer, Layer, Mask, RasterLayer } from "../src/engine/types";
import { expect, test } from "./helpers";

initializeCanvas(
  () => {
    throw new Error("These tests only read plain pixels.");
  },
  (width, height) =>
    ({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as ImageData,
);

type Modules = [
  typeof import("../src/engine/types"),
  typeof import("../src/engine/canvas"),
  typeof import("../src/engine/compositor"),
  typeof import("../src/engine/adjustments"),
  typeof import("../src/engine/tree"),
  typeof import("../src/io/project"),
  typeof import("../src/io/psd"),
];

/** Small building blocks for documents. Runs in the page. */
function makeKit([types, canvas, compositor, adjustments, tree, project, psd]: Modules) {
  const W = 40,
    H = 30;
  const paint = (color: string, x: number, y: number, w: number, h: number) => {
    const c = canvas.createCanvas(w, h),
      ctx = canvas.ctxOf(c);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    return { canvas: c, matrix: [1, 0, 0, 1, x, y] as const };
  };
  const box = (
    color: string,
    [x, y, w, h]: number[] = [0, 0, W, H],
    patch: Partial<RasterLayer> = {},
  ): Layer[] => [
    { ...types.layerBase(color), ...paint(color, x, y, w, h), kind: "raster", ...patch },
  ];
  const invert = (patch: Partial<Layer> = {}): Layer[] => [
    {
      ...types.layerBase("Invert"),
      kind: "adjustment",
      adjustment: "invert",
      params: { ...adjustments.ADJUSTMENTS.invert.defaults },
      ...patch,
    } as Layer,
  ];
  const group = (name: string, inside: Layer[][], patch: Partial<GroupLayer> = {}): Layer[] => {
    const g: GroupLayer = { ...types.layerBase(name), kind: "group", through: false, ...patch };
    return [...inside.flat().map((l) => (l.parent ? l : { ...l, parent: g.id })), g];
  };
  /** Shows only the given area, at the given strength. */
  const reveal = ([x, y, w, h]: number[], strength = 1): Mask => ({
    ...paint(`rgba(0,0,0,${1 - strength})`, x, y, w, h),
    enabled: true,
    hideOutside: true,
  });
  const doc = (...layers: Layer[][]): DocState => {
    const all = layers.flat();
    return {
      width: W,
      height: H,
      layers: all,
      activeId: all[all.length - 1].id,
      selection: null,
    };
  };
  /** Colors come back multiplied by alpha, since clear pixels have no color worth comparing. */
  const pixels = (d: DocState) => {
    const p = [...canvas.getPixels(compositor.flatten(d)).data];
    return p.map((v, i) => (i % 4 === 3 ? v : (v * p[i - (i % 4) + 3]) / 255));
  };
  const at = (d: DocState, x: number, y: number) =>
    pixels(d)
      .slice((y * W + x) * 4, (y * W + x) * 4 + 4)
      .map(Math.round);
  const apart = (a: DocState, b: DocState) => {
    const other = pixels(b);
    return pixels(a).reduce((most, v, i) => Math.max(most, Math.abs(v - other[i])), 0);
  };
  const outline = (d: DocState) =>
    d.layers.map((l) => ({
      name: l.name,
      kind: l.kind,
      parent: d.layers.find((g) => g.id === l.parent)?.name ?? null,
    }));
  return {
    box,
    invert,
    group,
    reveal,
    doc,
    at,
    apart,
    outline,
    project,
    psd,
    tree,
    layerBase: types.layerBase,
  };
}
type Kit = ReturnType<typeof makeKit>;

const MODULES = `Promise.all([
  import('/src/engine/types.ts'), import('/src/engine/canvas.ts'),
  import('/src/engine/compositor.ts'), import('/src/engine/adjustments.ts'),
  import('/src/engine/tree.ts'), import('/src/io/project.ts'), import('/src/io/psd.ts'),
])`;

/** Runs a function in the page. It can only use its two arguments. */
const inApp = <T, A = null>(page: Page, fn: (kit: Kit, arg: A) => T | Promise<T>, arg?: A) =>
  page.evaluate(
    `${MODULES}.then((m) => (${fn.toString()})((${makeKit.toString()})(m), ${JSON.stringify(arg ?? null)}))`,
  ) as Promise<T>;

interface Trip {
  /** The biggest change in any channel. */
  apart: number;
  before: ReturnType<Kit["outline"]>;
  after: ReturnType<Kit["outline"]>;
  layers: Pick<GroupLayer, "name" | "opacity" | "visible" | "clipped" | "blend" | "through">[];
  notes: string[];
  bytes: number[];
  composite: number[];
  sample: number[];
}

/** Exports a document as PSD and opens it again. */
async function viaPsd(page: Page, build: (kit: Kit) => DocState, spot = [10, 10]) {
  const trip = (await page.evaluate(`${MODULES}.then(async (m) => {
    const kit = (${makeKit.toString()})(m), before = (${build.toString()})(kit);
    const bytes = await kit.psd.exportPsd(before);
    const { state, notes } = await kit.psd.importPsd(bytes);
    return {
      apart: kit.apart(before, state),
      before: kit.outline(before),
      after: kit.outline(state),
      layers: state.layers.map(({ name, opacity, visible, clipped, blend, through }) =>
        ({ name, opacity, visible, clipped, blend, through })),
      notes,
      bytes: [...bytes],
      composite: [...m[1].getPixels(m[2].flatten(before)).data],
      sample: kit.at(before, ${spot[0]}, ${spot[1]}),
    };
  })`)) as Trip;
  expect(trip.apart).toBeLessThanOrEqual(2);
  const file = readPsd(new Uint8Array(trip.bytes), { useImageData: true });
  // Other apps show the merged picture when they cannot read layers.
  const worst = trip.composite.reduce(
    (most, v, i) => Math.max(most, Math.abs(v - file.imageData!.data[i])),
    0,
  );
  expect(worst).toBeLessThanOrEqual(2);
  return { ...trip, file, layer: (name: string) => trip.layers.find((l) => l.name === name)! };
}

const named = (list: PsdLayer[] | undefined, name: string): PsdLayer | undefined => {
  for (const l of list ?? []) {
    const hit = l.name === name ? l : named(l.children, name);
    if (hit) return hit;
  }
};

test("PSD keeps nested groups, their settings and empty ones", async ({ shop: { page } }) => {
  const trip = await viaPsd(page, ({ box, group, doc }) =>
    doc(
      box("#3366cc"),
      group(
        "Outer",
        [
          box("#ff8800", [2, 2, 20, 20]),
          group("Inner", [box("#22aa55", [8, 8, 20, 12], { opacity: 0.5 })], { blend: "screen" }),
          group("Empty", []),
        ],
        { opacity: 0.6, blend: "color-burn" },
      ),
      group("Hidden", [box("#ffffff")], { visible: false }),
    ),
  );
  expect(trip.after).toEqual(trip.before);
  expect(trip.notes).toEqual([]);
  expect(trip.layer("Outer")).toMatchObject({ blend: "color-burn", through: false });
  expect(trip.layer("Outer").opacity).toBeCloseTo(0.6, 2);
  expect(trip.layer("Inner")).toMatchObject({ blend: "screen", opacity: 1 });
  expect(trip.layer("#22aa55").opacity).toBeCloseTo(0.5, 2);
  expect(trip.layer("Hidden").visible).toBe(false);
  expect(trip.layer("#ffffff").visible).toBe(true);
});

test("PSD keeps the difference between pass-through and isolated groups", async ({
  shop: { page },
}) => {
  const through = await viaPsd(page, ({ box, group, doc }) =>
    doc(
      box("#ff8080"),
      group("G", [box("#8080ff", undefined, { blend: "multiply" })], { through: true }),
    ),
  );
  expect(through.sample).toEqual([128, 64, 128, 255]);
  expect(through.layer("G").through).toBe(true);
  expect(named(through.file.children, "G")!.blendMode).toBe("pass through");
  const isolated = await viaPsd(page, ({ box, group, doc }) =>
    doc(box("#ff8080"), group("G", [box("#8080ff", undefined, { blend: "multiply" })])),
  );
  expect(isolated.sample).toEqual([128, 128, 255, 255]);
  expect(isolated.layer("G").through).toBe(false);
  expect(named(isolated.file.children, "G")!.blendMode).toBe("normal");
});

test("PSD keeps the opacity and mask of groups", async ({ shop: { page } }) => {
  for (const through of [true, false]) {
    const build = `({ box, group, doc, reveal }) => doc(
      box("#ff8080"),
      group("G", [box("#8080ff", [4, 4, 30, 20], { blend: "multiply" }), box("#00ff00", [0, 0, 8, 8])],
        { through: ${through}, opacity: 0.4, mask: reveal([6, 0, 20, 14], 0.7) }),
    )`;
    const trip = await viaPsd(page, build as unknown as (kit: Kit) => DocState);
    expect(trip.after).toEqual(trip.before);
    expect(trip.layer("G").through).toBe(through);
    expect(named(trip.file.children, "G")!.mask).toMatchObject({ defaultColor: 0 });
  }
});

test("PSD bakes an adjustment inside an isolated group into that group only", async ({
  shop: { page },
}) => {
  const trip = await viaPsd(page, ({ box, group, invert, doc }) =>
    doc(
      box("#ff0000"),
      group("G", [
        box("#00ff00", [0, 0, 20, 30]),
        box("#0000ff", [5, 5, 10, 10]),
        invert(),
        box("#123456", [30, 0, 5, 5]),
      ]),
      box("#abcdef", [0, 20, 5, 5]),
    ),
  );
  expect(trip.sample).toEqual([255, 255, 0, 255]);
  expect(trip.after).toEqual([
    { name: "#ff0000", kind: "raster", parent: null },
    { name: "Merged with adjustments", kind: "raster", parent: "G" },
    { name: "#123456", kind: "raster", parent: "G" },
    { name: "G", kind: "group", parent: null },
    { name: "#abcdef", kind: "raster", parent: null },
  ]);
});

test("PSD bakes everything an adjustment in a pass-through group reaches", async ({
  shop: { page },
}) => {
  const trip = await viaPsd(page, ({ box, group, invert, doc }) =>
    doc(
      box("#ff0000"),
      group("Wall", [
        box("#00ff00", [0, 0, 20, 30]),
        group("G", [box("#0000ff", [5, 5, 3, 3]), invert({ opacity: 0.5 })], {
          through: true,
          opacity: 0.8,
        }),
        box("#123456", [30, 0, 5, 5]),
      ]),
    ),
  );
  expect(trip.after.map((l) => [l.name, l.parent])).toEqual([
    ["#ff0000", null],
    ["Merged with adjustments", "Wall"],
    ["#123456", "Wall"],
    ["Wall", null],
  ]);
  const root = await viaPsd(page, ({ box, group, invert, doc }) =>
    doc(
      box("#ff0000"),
      group("G", [group("Deep", [invert()], { through: true })], { through: true }),
      box("#123456", [30, 0, 5, 5]),
    ),
  );
  expect(root.sample).toEqual([0, 255, 255, 255]);
  expect(root.after.map((l) => l.name)).toEqual(["Merged with adjustments", "#123456"]);
});

test("PSD drops adjustments that do nothing", async ({ shop: { page } }) => {
  const trip = await viaPsd(page, ({ box, group, invert, doc }) =>
    doc(
      box("#ff0000", [0, 0, 20, 20]),
      invert({ visible: false }),
      // Not clipped to the red box, because an adjustment sits between them.
      box("#00ff00", undefined, { clipped: true }),
      group("Hidden", [box("#0000ff"), invert()], { visible: false, through: true }),
    ),
  );
  expect(trip.after.map((l) => [l.name, l.parent])).toEqual([
    ["#ff0000", null],
    ["#00ff00", null],
    ["#0000ff", "Hidden"],
    ["Hidden", null],
  ]);
});

test("PSD turns a group with effects into one picture", async ({ shop: { page } }) => {
  const trip = await viaPsd(page, ({ box, group, invert, reveal, doc }) =>
    doc(
      box("#ddeeff"),
      group("G", [box("#ff8800", [8, 8, 12, 12]), invert()], {
        through: true,
        opacity: 0.5,
        blend: "multiply",
        mask: reveal([10, 0, 30, 30]),
        style: { outline: { color: "#000000", opacity: 1, width: 3 } },
      }),
      box("#ffffff", [0, 0, 15, 15], { clipped: true }),
    ),
  );
  expect(trip.after.map((l) => [l.name, l.kind])).toEqual([
    ["#ddeeff", "raster"],
    ["G", "raster"],
    ["#ffffff", "raster"],
  ]);
  expect(trip.layer("G")).toMatchObject({ blend: "normal" });
  expect(trip.layer("G").opacity).toBeCloseTo(0.5, 2);
  expect(named(trip.file.children, "G")!.mask).toBeUndefined();
});

test("PSD keeps clipping on and over groups", async ({ shop: { page } }) => {
  const trip = await viaPsd(page, ({ box, group, doc }) =>
    doc(
      box("#ff8080"),
      group("Base", [box("#8080ff", [5, 5, 20, 20], { blend: "multiply" })], { through: true }),
      box("#00ff00", [0, 0, 15, 30], { clipped: true, opacity: 0.5 }),
      group("Rider", [box("#ffff00", [0, 12, 40, 6], { blend: "multiply" })], {
        through: true,
        clipped: true,
      }),
    ),
  );
  expect(trip.after).toEqual(trip.before);
  // These are drawn as one picture here, so other apps have to do that too.
  for (const name of ["Base", "Rider"])
    expect(named(trip.file.children, name)!.blendMode).toBe("normal");
  expect(trip.layers.map((l) => l.clipped)).toEqual([false, false, false, true, false, true]);
});

test("PSD bakes a clipped adjustment into the layer it is clipped to", async ({
  shop: { page },
}) => {
  const trip = await viaPsd(page, ({ box, group, invert, doc }) =>
    doc(
      box("#ff8080"),
      group("Base", [box("#8080ff", [5, 5, 20, 20])], { opacity: 0.7, blend: "multiply" }),
      invert({ clipped: true }),
      box("#00ff00", [0, 0, 8, 30], { clipped: true }),
      box("#123456", [30, 0, 5, 5]),
    ),
  );
  expect(trip.after.map((l) => [l.name, l.kind])).toEqual([
    ["#ff8080", "raster"],
    ["Base", "raster"],
    ["#123456", "raster"],
  ]);
  expect(trip.layer("Base").blend).toBe("multiply");
});

test("opens PSD files whose groups hold no pixels", async ({ shop: { page } }) => {
  const open = (children: PsdLayer[]) => {
    const data = new Uint8ClampedArray(40 * 30 * 4).fill(255);
    const bytes = writePsd({
      width: 40,
      height: 30,
      children,
      imageData: { width: 40, height: 30, data },
    });
    return inApp(
      page,
      async ({ psd, outline, at }, list) => {
        const { state, notes } = await psd.importPsd(new Uint8Array(list));
        return { layers: outline(state), notes, sample: at(state, 5, 5) };
      },
      [...new Uint8Array(bytes)],
    );
  };
  const adjustment: PsdLayer = { name: "Flip", adjustment: { type: "invert" } };
  expect(await open([{ name: "G", blendMode: "normal", children: [adjustment] }])).toEqual({
    layers: [
      { name: "Background", kind: "raster", parent: null },
      { name: "G", kind: "group", parent: null },
    ],
    notes: [],
    sample: [255, 255, 255, 255],
  });
  const imageData = { width: 1, height: 1, data: new Uint8ClampedArray([0, 0, 0, 255]) };
  expect(
    await open([
      { name: "G", blendMode: "normal", children: [{ name: "Dot", imageData }, adjustment] },
    ]),
  ).toMatchObject({
    layers: [
      { name: "Dot", parent: "G" },
      { name: "G", parent: null },
    ],
    notes: ["1 adjustment or empty layer was left out"],
  });
});

test("projects keep groups", async ({ shop: { page } }) => {
  const trip = await inApp(page, async ({ box, group, invert, reveal, doc, ...kit }) => {
    const before = doc(
      box("#ff8080"),
      group(
        "Outer",
        [
          group("Inner", [box("#8080ff", [5, 5, 20, 20], { blend: "multiply" }), invert()], {
            through: true,
            opacity: 0.5,
          }),
          group("Empty", []),
        ],
        { blend: "screen", mask: reveal([0, 0, 20, 30]) },
      ),
      box("#00ff00", [0, 0, 5, 5], { clipped: true }),
    );
    const active = before.layers.find((l) => l.name === "Inner")!;
    const bytes = await kit.project.encodeProject({ ...before, activeId: active.id });
    const after = await kit.project.decodeProject(bytes);
    const ids = new Set(before.layers.map((l) => l.id));
    return {
      bytes: [...bytes],
      apart: kit.apart(before, after),
      before: kit.outline(before),
      after: kit.outline(after),
      through: after.layers.filter((l) => l.kind === "group").map((l) => [l.name, l.through]),
      active: after.layers.find((l) => l.id === after.activeId)?.name,
      reused: after.layers.some((l) => ids.has(l.id)),
    };
  });
  expect(trip.apart).toBe(0);
  expect(trip.after).toEqual(trip.before);
  expect(trip.through).toEqual([
    ["Inner", true],
    ["Empty", false],
    ["Outer", false],
  ]);
  expect(trip.active).toBe("Inner");
  expect(trip.reused).toBe(false);
  const info = JSON.parse(strFromU8(unzipSync(new Uint8Array(trip.bytes))["project.json"]));
  expect(info.version).toBe(2);
  expect(info.layers.map((l: { parent: unknown }) => l.parent)).toEqual([
    null,
    3,
    3,
    5,
    5,
    null,
    null,
  ]);
});

test("projects without groups still suit older versions", async ({ shop: { page } }) => {
  const bytes = await inApp(page, async ({ box, doc, project }) => [
    ...(await project.encodeProject(doc(box("#ff8080")))),
  ]);
  const info = JSON.parse(strFromU8(unzipSync(new Uint8Array(bytes))["project.json"]));
  expect(info.version).toBe(1);
});

test("opens projects with broken group links", async ({ shop: { page } }) => {
  const open = (layers: object[], active: number) => {
    const info = { format: "willashop-project", version: 2, width: 40, height: 30, active, layers };
    const bytes = zipSync({ "project.json": strToU8(JSON.stringify(info)) });
    return inApp(
      page,
      async ({ project, outline }, list) => {
        const d = await project.decodeProject(new Uint8Array(list));
        return {
          layers: outline(d).map((l) => [l.name, l.parent]),
          active: d.layers.find((l) => l.id === d.activeId)?.name,
        };
      },
      [...bytes],
    );
  };
  const shape = (name: string, parent: unknown) => ({ kind: "shape", name, parent });
  const group = (name: string, parent: unknown) => ({ kind: "group", name, parent });
  const opened = await open(
    [
      shape("early", 7),
      shape("far", 99),
      shape("negative", -1),
      shape("fraction", 6.5),
      shape("text", "7"),
      shape("non-group", 1),
      group("self", 6),
      group("G", 6),
      shape("late", 7),
    ],
    0,
  );
  expect(opened).toEqual({
    layers: [
      ["far", null],
      ["negative", null],
      ["fraction", null],
      ["text", null],
      ["non-group", null],
      ["self", null],
      ["early", "G"],
      ["G", null],
      ["late", null],
    ],
    active: "early",
  });
  expect(await open([group("A", 1), group("B", null)], 5)).toEqual({
    layers: [
      ["A", "B"],
      ["B", null],
    ],
    active: "B",
  });
});

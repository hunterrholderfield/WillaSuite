// @vitest-environment node
import { PDFDocument, PDFName, PDFTextField, rgb, StandardFonts } from "@cantoo/pdf-lib";
import { beforeAll, describe, expect, test } from "vitest";
import type { Mark, Redaction, TextBox } from "../src/model/types";
import { blockText, findBlocks } from "../src/pdf/blocks";
import { openPdf } from "../src/pdf/build";
import { readContent } from "../src/pdf/content";
import { createId, openId, WrongPassword } from "../src/pdf/digitalId";
import { loadTextFaces } from "../src/pdf/fontFiles";
import { signPdf } from "../src/pdf/sign";
import { num, parseOps, patch } from "../src/pdf/tokens";
import { checkSignatures } from "../src/pdf/verify";
import { docOf, insides, make, openWithPdfjs, page, pixels, textOf } from "./setup";

const VIEW = { x: 0, y: 0, w: 400, h: 400 };
const LONG =
  "The garden club met on Tuesday to discuss the spring planting and the members agreed that tomatoes go in early.";
/** Three pages, the first with a title, a paragraph, a blue bar and white words on it. */
const sample = async (form = false) => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica),
    bold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const p = pdf.addPage([400, 400]);
  p.drawText("Account 12345", { x: 40, y: 350, size: 20, font: bold });
  const words = LONG.split(" ");
  let line = "",
    y = 300;
  for (const w of words) {
    if (font.widthOfTextAtSize(`${line} ${w}`, 12) > 300) {
      p.drawText(line, { x: 40, y, size: 12, font });
      y -= 15;
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  p.drawText(line, { x: 40, y, size: 12, font });
  p.drawRectangle({ x: 40, y: 180, width: 200, height: 30, color: rgb(0, 0, 1) });
  p.drawText("Secret plan", { x: 50, y: 190, size: 12, font, color: rgb(1, 1, 1) });
  for (const t of ["Second page", "Third page"])
    pdf.addPage([400, 400]).drawText(t, { x: 40, y: 350, font });
  if (form) {
    const f = pdf.getForm();
    f.createTextField("name").addToPage(p, { x: 40, y: 100, width: 150, height: 20 });
    f.createCheckBox("agree").addToPage(p, { x: 40, y: 60, width: 14, height: 14 });
    const d = f.createDropdown("size");
    d.addOptions(["Small", "Large"]);
    d.addToPage(pdf.getPage(1), { x: 40, y: 100, width: 90, height: 20 });
  }
  pdf.setTitle("Sample");
  return pdf.save();
};
let file: Uint8Array, formFile: Uint8Array;
const blocksOf = async (bytes: Uint8Array) =>
  findBlocks(readContent((await openPdf({ bytes })).getPage(0)), VIEW);
const blockWith = async (bytes: Uint8Array, text: string) => {
  const b = (await blocksOf(bytes)).find((x) => blockText(x).includes(text));
  if (!b) throw new Error(`No block with ${text}`);
  return b;
};
const base = { id: "m", made: 1e12, changed: 1e12 };
const comment = { ...base, author: "Ann", note: "Look", color: "#ffd400" };
const redact = (x: number, y: number, w: number, h: number): Redaction => ({
  ...base,
  kind: "redact",
  rect: { x, y, w, h },
});

beforeAll(async () => {
  await loadTextFaces();
  file = await sample();
  formFile = await sample(true);
});

describe("instructions", () => {
  test("reads strings, pictures in the page and odd numbers, and knows where each one was", () => {
    const text = "q 1 0 0 1 --5 .5 cm [(a\\)b) -20 <4a4B>] TJ BI /W 1 ID \x00EI\xff EI Q";
    const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
    const ops = parseOps(bytes);
    expect(ops.map((o) => o.op)).toEqual(["q", "cm", "TJ", "BI", "Q"]);
    expect(ops[1].args).toEqual([1, 0, 0, 1, -5, 0.5]);
    expect(text.slice(ops[2].start, ops[2].end)).toBe("[(a\\)b) -20 <4a4B>] TJ");
    const out = new TextDecoder("latin1").decode(
      patch(bytes, [{ start: ops[2].start, end: ops[2].end, text: "n" }]),
    );
    expect(parseOps(Uint8Array.from(out, (c) => c.charCodeAt(0))).map((o) => o.op)).toEqual([
      "q",
      "cm",
      "n",
      "BI",
      "Q",
    ]);
    expect([num(1e-7), num(-0.5), num(100)]).toEqual(["0", "-0.5", "100"]);
  });
});

describe("changing text", () => {
  test("finds the paragraph as one piece", async () => {
    expect((await blocksOf(file)).map(blockText)).toEqual(["Account 12345", LONG, "Secret plan"]);
  });
  test("puts in words, wraps the lines again, and keeps the font of the file", async () => {
    const b = await blockWith(file, "garden");
    const text = LONG.replace("spring planting", "spring and summer planting of beans");
    const { bytes } = await make(docOf([page({ blocks: { [b.id]: { text } } })]), { a: file });
    const [out] = await textOf(bytes);
    expect(out.replace(/\s+/g, " ")).toContain(text);
    expect(out).toContain("Account 12345");
    expect(await insides(bytes)).not.toContain("LiberationSans");
    const lines = (await blocksOf(bytes)).find((x) => blockText(x).includes("garden"))!.lines;
    expect(Math.max(...lines.map((l) => l.u1))).toBeLessThan(b.limit + 8);
  });
  test("uses a similar font for letters that the file's font lacks", async () => {
    const b = await blockWith(file, "Account");
    const { bytes } = await make(
      docOf([page({ blocks: { [b.id]: { text: "Account Ωλ 12345" } } })]),
      {
        a: file,
      },
    );
    expect((await textOf(bytes))[0]).toContain("Account Ωλ 12345");
    expect(await insides(bytes)).toContain("LiberationSerif-Bold");
  });
  test("removes, moves and recolors text", async () => {
    const [a, s] = [await blockWith(file, "Account"), await blockWith(file, "Secret")];
    const { bytes } = await make(
      docOf([
        page({
          blocks: {
            [a.id]: { text: "" },
            [s.id]: { dx: 20, dy: -100, color: "#ff0000", size: 24 },
          },
        }),
      ]),
      { a: file },
    );
    expect((await textOf(bytes))[0]).not.toContain("Account");
    const moved = (await blocksOf(bytes)).find((x) => blockText(x) === "Secret plan")!;
    expect(moved.lines[0].u0).toBeCloseTo(70, 0);
    expect(moved.size).toBeCloseTo(24, 0);
    expect(moved.lines[0].chars[0].style.color).toBe("#ff0000");
  });
});

describe("pictures", () => {
  const PNG =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  test("a moved picture stays behind the text, and gets out of a clip that is too small", async () => {
    const pdf = await PDFDocument.create();
    const p = pdf.addPage([400, 400]);
    p.node.setXObject(PDFName.of("Im"), (await pdf.embedPng(PNG)).ref);
    const stream = (s: string) => pdf.context.register(pdf.context.stream(s));
    p.node.addContentStream(
      stream("q 20 20 200 200 re W n q 100 0 0 100 50 50 cm /Im Do Q Q q 0 0 9 9 re f Q"),
    );
    const bytes = await pdf.save();
    for (const [to, room] of [
      [{ x: 100, y: 100, w: 50, h: 50 }, true],
      [{ x: 300, y: 300, w: 50, h: 50 }, false],
    ] as const) {
      const out = await make(docOf([page({ images: { 0: { to } } })]), { a: bytes });
      const read = readContent((await openPdf({ bytes: out.bytes })).getPage(0));
      expect(read.images).toHaveLength(1);
      for (const k of ["x", "y", "w", "h"] as const)
        expect(read.images[0].rect[k]).toBeCloseTo(to[k], 1);
      expect(!!read.images[0].clip).toBe(room);
      expect(read.images[0].op.start).toBeLessThan(read.paths[0].start);
    }
  });
});

describe("pages", () => {
  test("reorders, repeats, turns, adds and removes pages, and leaves nothing of removed ones", async () => {
    const doc = docOf([
      page({ index: 2 }),
      page({ index: 0, turn: 90 }),
      page({ index: 2 }),
      page({ src: null, view: { x: 0, y: 0, w: 200, h: 300 } }),
      page({ src: "b", index: 1 }),
    ]);
    const { bytes } = await make(doc, { a: formFile, b: formFile });
    const text = await textOf(bytes);
    expect(text.map((t) => t.split("\n")[0].slice(0, 12))).toEqual([
      "Third page",
      "Account 1234",
      "Third page",
      "",
      "Second page",
    ]);
    const pdf = await openPdf({ bytes });
    expect(pdf.getPage(1).getRotation().angle).toBe(90);
    expect(pdf.getPage(3).getSize()).toEqual({ width: 200, height: 300 });
    expect(
      pdf
        .getForm()
        .getFields()
        .map((f) => f.getName()),
    ).toEqual(["name", "agree"]);
    const alone = await make(docOf([page({ index: 0 })]), { a: formFile });
    expect(await insides(alone.bytes)).not.toMatch(/Second page|5365636F6E642070616765|Small/);
  });
  test("opens and keeps a password", async () => {
    const { bytes } = await make(docOf([page()], { lock: "walk" }), { a: file });
    await expect(openWithPdfjs(bytes)).rejects.toThrow(/password/i);
    expect((await textOf(bytes, "walk"))[0]).toContain("Account");
    const again = await make(docOf([page()]), { a: { bytes, password: "walk" } });
    expect((await textOf(again.bytes))[0]).toContain("Account");
  });
});

describe("marks", () => {
  const marks: Mark[] = [
    {
      ...comment,
      id: "h",
      kind: "highlight",
      quote: "x",
      quads: [
        [
          [40, 312],
          [200, 312],
          [40, 297],
          [200, 297],
        ],
      ],
    },
    { ...comment, id: "n", kind: "note", at: [300, 350], turn: 0 },
    {
      ...comment,
      id: "i",
      kind: "ink",
      width: 2,
      strokes: [
        [
          [10, 10],
          [20, 30],
          [40, 10],
        ],
      ],
    },
    {
      ...comment,
      id: "r",
      kind: "rect",
      from: [300, 100],
      to: [350, 150],
      width: 2,
      fill: "#00ff00",
    },
    { ...comment, id: "l", kind: "arrow", from: [300, 50], to: [350, 80], width: 2, fill: null },
    {
      ...comment,
      id: "s",
      kind: "stamp",
      label: "APPROVED",
      box: { cx: 300, cy: 250, w: 120, h: 40, turn: 0 },
    },
  ];
  test("comments become annotations that other apps can read", async () => {
    const { bytes } = await make(docOf([page({ marks })]), { a: file });
    const p = await (await openWithPdfjs(bytes)).getPage(1);
    const list = await p.getAnnotations();
    expect(list.map((a) => a.subtype)).toEqual([
      "Highlight",
      "Text",
      "Ink",
      "Square",
      "Line",
      "Stamp",
    ]);
    expect(list[0].contentsObj.str).toBe("Look");
    expect(list[0].titleObj.str).toBe("Ann");
    expect((await pixels(bytes)).at(325, 275)).toEqual([0, 255, 0]);
  });
  test("added text, ticks and fields become part of the page", async () => {
    const text: TextBox = {
      ...base,
      kind: "text",
      text: "Żółw says hi",
      family: "serif",
      bold: false,
      italic: true,
      size: 14,
      color: "#112233",
      align: "right",
      box: { cx: 200, cy: 100, w: 200, h: 40, turn: 0 },
    };
    const { bytes } = await make(
      docOf([
        page({
          marks: [
            text,
            {
              ...base,
              kind: "drawing",
              d: "M0 0L10 0L10 10L0 10Z",
              vw: 10,
              vh: 10,
              stroke: 0,
              color: "#ff0000",
              label: "",
              box: { cx: 350, cy: 30, w: 20, h: 20, turn: 0 },
            },
            {
              ...base,
              kind: "field",
              type: "text",
              name: "Your.name",
              options: [],
              multiline: false,
              required: true,
              box: { cx: 100, cy: 40, w: 100, h: 20, turn: 0 },
            },
          ],
        }),
      ]),
      { a: file },
    );
    expect((await textOf(bytes))[0]).toContain("Żółw says hi");
    expect((await pixels(bytes)).at(350, 370)).toEqual([255, 0, 0]);
    const field = (await openPdf({ bytes })).getForm().getField("Your name");
    expect(field).toBeInstanceOf(PDFTextField);
    expect(field.isRequired()).toBe(true);
  });
  test("fills in a form, and can lock it", async () => {
    const doc = docOf([page(), page({ index: 1 })], {
      fields: { a: { name: "Żaneta", agree: "Yes", size: "Large" } },
    });
    const probe = await openPdf({ bytes: formFile });
    const on = probe
      .getForm()
      .getCheckBox("agree")
      .acroField.getWidgets()[0]
      .getOnValue()!
      .decodeText();
    doc.fields.a.agree = on;
    const { bytes } = await make(doc, { a: formFile });
    const form = (await openPdf({ bytes })).getForm();
    expect(form.getTextField("name").getText()).toBe("Żaneta");
    expect(form.getCheckBox("agree").isChecked()).toBe(true);
    expect(form.getDropdown("size").getSelected()).toEqual(["Large"]);
    const flat = await make(doc, { a: formFile }, { flat: true });
    const pdf = await openPdf({ bytes: flat.bytes });
    expect(pdf.catalog.has(PDFName.of("AcroForm"))).toBe(false);
    expect((await textOf(flat.bytes))[0]).toContain("Żaneta");
  });
});

describe("blacking out", () => {
  test("takes the letters out of the file and leaves the rest as text", async () => {
    // The number in the title, but not the word before it.
    const { bytes, pictures } = await make(docOf([page({ marks: [redact(122, 340, 120, 30)] })]), {
      a: file,
    });
    expect(pictures).toEqual([]);
    const [out] = await textOf(bytes);
    expect(out).toContain("Account");
    expect(out).toContain("garden club");
    expect(out).not.toMatch(/[1-5]/);
    expect(await insides(bytes)).not.toMatch(/12345|3132333435/);
    expect((await pixels(bytes)).at(150, 45)).toEqual([0, 0, 0]);
  });
  test("removes answers and comments under the box", async () => {
    const note: Mark = { ...comment, kind: "note", note: "Hidden remark", at: [60, 110], turn: 0 };
    const doc = docOf([page({ marks: [note, redact(30, 90, 200, 40)] })], {
      fields: { a: { name: "Zebra" } },
    });
    const { bytes } = await make(doc, { a: formFile });
    const raw = await insides(bytes);
    expect(raw).not.toMatch(/Zebra|Hidden remark/);
    expect(raw).not.toContain("005A0065006200720061");
    expect(
      (await openPdf({ bytes }))
        .getForm()
        .getFields()
        .map((f) => f.getName()),
    ).toEqual(["agree"]);
  });
  test("turns the page into a picture when a drawing is only partly covered", async () => {
    const pdf = await PDFDocument.load(file);
    pdf.getPage(0).drawCircle({ x: 300, y: 100, size: 40, color: rgb(1, 0, 0) });
    const { bytes, pictures } = await make(docOf([page({ marks: [redact(300, 60, 60, 80)] })]), {
      a: await pdf.save(),
    });
    expect(pictures).toEqual([1]);
    expect((await textOf(bytes))[0].trim()).toBe("");
    const { at } = await pixels(bytes);
    expect(at(320, 300)).toEqual([0, 0, 0]);
    expect(at(280, 300)[0]).toBeGreaterThan(230);
  });
});

describe("digital signatures", () => {
  test("signs, checks, and notices changes", async () => {
    const p12 = await createId(
      { name: "Zoë Hund", email: "zoe@example.com", organization: "" },
      "bone",
    );
    expect(() => openId(p12, "cat")).toThrow(WrongPassword);
    const id = openId(p12, "bone");
    expect(id.name).toBe("Zoë Hund");
    const check = async (b: Uint8Array) => checkSignatures(await openPdf({ bytes: b }), b);
    const place = { page: 0, box: { cx: 200, cy: 50, w: 100, h: 40, turn: 0 } };
    const once = await signPdf(file, id, { reason: "I agree", location: "", place });
    const [r] = await check(once);
    expect(r).toMatchObject({
      name: "Zoë Hund",
      selfMade: true,
      verdict: "intact",
      reason: "I agree",
    });
    expect(Math.abs((r.time ?? 0) - Date.now())).toBeLessThan(60_000);

    const twice = await signPdf(once, id, { reason: "", location: "", place: null });
    expect((await check(twice)).map((x) => x.verdict)).toEqual(["added", "intact"]);
    expect((await textOf(twice))[0]).toContain("Account");

    const broken = once.slice();
    broken[Math.floor(file.length / 2)] ^= 1;
    expect((await check(broken).catch(() => [{ verdict: "changed" }]))[0].verdict).toBe("changed");

    // Saving changes through the editor cannot keep the signature, so it must not pretend to.
    const { bytes } = await make(docOf([page()]), { a: once });
    expect(await check(bytes)).toEqual([]);
  }, 60_000);
});

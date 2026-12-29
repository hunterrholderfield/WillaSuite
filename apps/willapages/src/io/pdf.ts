/** Print and screen PDFs. Text stays text, in the places the layout engine gave it. */
import { type PDFDict, PDFDocument, PDFHexString, PDFName, type PDFRef, PDFString } from "pdf-lib";
import type { Profile } from "../color/icc";
import { inksOf, screenRgb } from "../color/manage";
import { loadProfile } from "../color/profiles";
import { pageLabel, spreads, storiesOf } from "../model/doc";
import { boundsOf, overlaps, toPage } from "../model/geometry";
import { paraText } from "../model/story";
import { DEFAULT_CHAR, swatchOf } from "../model/style";
import type { Doc, Id, Item, Paint, ProfileId, Pt, Rect, Stroke } from "../model/types";
import {
  type Drawn,
  dashOf,
  drawList,
  lineParts,
  outlineOf,
  paintedBounds,
  type Seg,
  tableFills,
  tableLines,
} from "../render/outline";
import { paintItem, whenImagesReady } from "../render/paint";
import { ensureFonts, faceFor } from "../text/fonts";
import { layoutStory } from "../text/layout";
import type { Face, FrameLayout, GlyphRun } from "../text/types";
import { isSafeLink } from "./document";
import { type Heading, headings } from "./headings";
import { canEmbed, PdfFont, utf16 } from "./pdfFonts";
import { embedAsset, embedMask } from "./pdfImages";
import { deflate, f, utf8 } from "./pdfStreams";
import { describe, iccSpace, outputIntent, screenProfile } from "./pdfx";

export interface PdfOptions {
  /** Indexes of pages, or null for all. */
  pages: number[] | null;
  /** Facing pages side by side on one sheet. */
  spreads: boolean;
  bleed: boolean;
  /** Crop marks and a line with the name of the document and page. */
  marks: boolean;
  /** Inks for print, or the colors of the screen. */
  color: "cmyk" | "rgb";
  /** Keeps to PDF/X-4, which print shops ask for. Only for inks. Links are left out then. */
  standard: "x4" | null;
  /** Inks for this kind of print instead of the document's. Needed for documents made for screens. */
  profile?: ProfileId;
  /** Pictures sharper than this many pixels per inch are made smaller. */
  imageDpi: number | null;
  title: string;
  bookmarks: boolean;
}

const MARK_LENGTH = 15,
  MARK_GAP = 3,
  MARK_ROOM = MARK_GAP + MARK_LENGTH + 6;

const path = (segs: Seg[]) =>
  segs
    .map((s) =>
      s[0] === "Z"
        ? "h"
        : `${s
            .slice(1)
            .map((n) => f(n as number))
            .join(" ")} ${{ M: "m", L: "l", C: "c" }[s[0]]}`,
    )
    .join("\n");
const rect = (r: Rect) => `${f(r.x)} ${f(r.y)} ${f(r.w)} ${f(r.h)} re`;

/** Names end up in PDF syntax, where # has a meaning of its own. */
const colorant = (name: string) => {
  // These two would print on every plate or on none.
  const own = /^(All|None)$/.test(name) ? `${name} ink` : name;
  return PDFName.of(own.replace(/#/g, "#23") || "Spot");
};
/** Black lines up to this width, in points, are printed on top of what is under them. */
const THIN = 2;

/** The document as it will be printed, with the profile to do it with. */
const forPrint = async (doc: Doc, wanted?: ProfileId): Promise<{ doc: Doc; profile: Profile }> => {
  const id = wanted ?? doc.setup.profile ?? "coated-eu";
  const out = id === doc.setup.profile ? doc : { ...doc, setup: { ...doc.setup, profile: id } };
  const profile = await loadProfile(out);
  if (!profile) throw new Error("The color profile for print could not be read.");
  return { doc: out, profile };
};

export const exportPdf = async (made: Doc, opts: PdfOptions): Promise<Uint8Array> => {
  await ensureFonts(made);
  const print = opts.color === "cmyk" ? await forPrint(made, opts.profile) : null;
  if (!print) await loadProfile(made);
  const doc = print?.doc ?? made,
    x4 = !!print && opts.standard === "x4";
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const ctx = pdf.context;
  const { w: pageW, h: pageH } = doc.setup;
  const cmyk = !!print;
  const bleed = opts.bleed ? doc.setup.bleed : 0;
  const room = bleed + (opts.marks ? MARK_ROOM : 0);

  const chosen = new Set(
    (opts.pages ?? doc.pages.map((_, i) => i)).map((i) => doc.pages[i]?.id).filter(Boolean),
  );
  const sheets = opts.spreads
    ? spreads(doc)
        .map((s) =>
          s.pages
            .filter((p) => chosen.has(p.id))
            .sort((a, b) => a.x - b.x)
            .map((p) => p.id),
        )
        .filter((s) => s.length)
    : doc.pages.filter((p) => chosen.has(p.id)).map((p) => [p.id]);
  if (!sheets.length) throw new Error("There are no pages to export.");

  /* ---------- things all pages share ---------- */

  const res = {
    Font: ctx.obj({}),
    XObject: ctx.obj({}),
    ExtGState: ctx.obj({}),
    ColorSpace: ctx.obj({}),
  };
  const resources = ctx.register(ctx.obj({ ...res, ProcSet: ["PDF", "Text", "ImageB", "ImageC"] }));
  const device = cmyk ? "DeviceCMYK" : "DeviceRGB";
  // Without this, each viewer has its own idea of what red is.
  if (!cmyk) res.ColorSpace.set(PDFName.of("DefaultRGB"), await iccSpace(ctx, screenProfile(3), 3));
  let names = 0;
  const put = (kind: PDFDict, prefix: string, value: Parameters<PDFDict["set"]>[1]) => {
    const name = `${prefix}${names++}`;
    kind.set(PDFName.of(name), value);
    return name;
  };
  const memo = <K, V>(make: (key: K) => V) => {
    const made = new Map<K, V>();
    return (key: K): V => {
      let v = made.get(key);
      if (v === undefined) {
        v = make(key);
        made.set(key, v);
      }
      return v;
    };
  };

  /* colors */
  /** Parts from 0 to 1 of the inks, or of red, green and blue. */
  const partsOf = (swatch: Id, tint: number): number[] => {
    // A swatch that is gone shows as black.
    const color = swatchOf(doc, swatch)?.color ?? { space: "cmyk", c: 0, m: 0, y: 0, k: 100 };
    return print
      ? inksOf(doc, color, tint, print.profile).map((v) => v / 100)
      : screenRgb(doc, color, tint).map((v) => v / 255);
  };
  /** By name, because two swatches with one name share a plate and must look the same. */
  const spotSpace = memo((name: string) => {
    const s = doc.swatches.find((x) => x.spot && x.name === name);
    const steps = 32;
    // Tints of an RGB color are not in step with its inks, so they are noted one by one.
    const table = Array.from({ length: steps + 1 }, (_, i) =>
      partsOf(s?.id ?? "", (i * 100) / steps).map((v) => Math.round(v * 255)),
    );
    const tint =
      s?.color.space === "rgb"
        ? ctx.register(
            ctx.stream(new Uint8Array(table.flat()), {
              FunctionType: 0,
              Domain: [0, 1],
              Range: [0, 1, 0, 1, 0, 1, 0, 1],
              Size: [steps + 1],
              BitsPerSample: 8,
            }),
          )
        : ctx.obj({
            FunctionType: 2,
            Domain: [0, 1],
            C0: [0, 0, 0, 0],
            C1: partsOf(s?.id ?? "", 100),
            N: 1,
          });
    return ctx.register(ctx.obj(["Separation", colorant(name), "DeviceCMYK", tint]));
  });
  const spotName = memo((name: string) => put(res.ColorSpace, "CS", spotSpace(name)));
  /** The name of a paint's own ink. It only makes sense in print, elsewhere it is converted. */
  const spotOf = (p: Paint) => {
    const s = swatchOf(doc, p.swatch);
    return cmyk && s?.spot ? s.name : null;
  };
  const setColor = (p: Paint, stroke = false): string => {
    const spot = spotOf(p);
    if (spot !== null)
      return stroke
        ? `/${spotName(spot)} CS ${f(p.tint / 100)} SCN`
        : `/${spotName(spot)} cs ${f(p.tint / 100)} scn`;
    const c = partsOf(p.swatch, p.tint);
    const op = cmyk ? "k" : "rg";
    return `${c.map(f).join(" ")} ${stroke ? op.toUpperCase() : op}`;
  };
  const setStroke = (s: Stroke): string => {
    const { dash, round } = dashOf(s);
    return `${setColor(s.paint, true)}\n${f(s.width)} w ${round ? 1 : 0} J 0 j 10 M [${dash.map(f).join(" ")}] 0 d`;
  };
  const opacity = memo((n: number) =>
    put(
      res.ExtGState,
      "GS",
      ctx.register(ctx.obj({ Type: "ExtGState", ca: n, CA: n, AIS: false })),
    ),
  );

  /**
   * Black text and thin black lines go on top of the colors under them, so that no paper shows at
   * their edges when the plates are a hair off. Everything else, white above all, must knock out.
   */
  const isBlack = (p: Paint) => {
    if (!cmyk || spotOf(p) !== null) return false;
    const [c, m, y, k] = partsOf(p.swatch, p.tint);
    return k === 1 && !c && !m && !y;
  };
  const overprint = memo((on: boolean) =>
    put(
      res.ExtGState,
      "GS",
      ctx.register(ctx.obj({ Type: "ExtGState", OP: on, op: on, ...(on ? { OPM: 1 } : {}) })),
    ),
  );
  const onTop = (ops: string[]) => [`/${overprint(true)} gs`, ...ops, `/${overprint(false)} gs`];
  const line = (s: Stroke, ops: string[]) => {
    const out = [setStroke(s), ...ops];
    return s.width <= THIN && isBlack(s.paint) ? onTop(out) : out;
  };

  /* fonts */
  const fonts = new Map<string, PdfFont | null>();
  const fontFor = (face: Face): PdfFont | null => {
    let font = fonts.get(face.id);
    if (font === undefined) {
      font = canEmbed(face) ? new PdfFont(`F${fonts.size}`, face, ctx) : null;
      if (font) res.Font.set(PDFName.of(font.name), font.ref);
      fonts.set(face.id, font);
    }
    return font;
  };

  /* pictures: found first, so that each is put in once, at the size its largest use needs */
  const lists = new Map<Id, Drawn[]>(sheets.flat().map((id) => [id, drawList(doc, id)]));
  const drawn = [...lists.values()].flat();
  const largest = new Map<Id, number>();
  for (const { item } of drawn)
    if (item.type === "image" && item.asset && doc.assets[item.asset] && item.opacity > 0)
      largest.set(item.asset, Math.max(largest.get(item.asset) ?? 0, item.content.scale));
  const pictures = new Map<Id, string>();
  for (const [id, scale] of largest)
    pictures.set(
      id,
      put(
        res.XObject,
        "Im",
        await embedAsset(ctx, doc.assets[id], scale, {
          doc,
          profile: print?.profile ?? null,
          dpi: opts.imageDpi,
        }),
      ),
    );
  if (drawn.some((d) => d.item.shadow)) await whenImagesReady(doc);

  /* ---------- drawing, in points with y going down ---------- */

  const glyphShape = (run: GlyphRun) => {
    const k = run.size / run.face.unitsPerEm;
    return run.glyphs
      .map((g) => {
        const { path: p } = run.face.font.getGlyph(g.id) as unknown as {
          path: { commands: { command: string; args: number[] }[] };
        };
        let x = 0,
          y = 0;
        const steps = p.commands.map(({ command, args }) => {
          const a = args.map((v, i) => (i % 2 ? g.y - v * k : g.x + v * k));
          let out = "h";
          if (command === "moveTo") out = `${a.map(f).join(" ")} m`;
          if (command === "lineTo") out = `${a.map(f).join(" ")} l`;
          if (command === "bezierCurveTo") out = `${a.map(f).join(" ")} c`;
          if (command === "quadraticCurveTo") {
            const [cx, cy, ex, ey] = a;
            const mid = (from: number, to: number) => f(from + ((to - from) * 2) / 3);
            out = `${mid(x, cx)} ${mid(y, cy)} ${mid(ex, cx)} ${mid(ey, cy)} ${f(ex)} ${f(ey)} c`;
          }
          if (a.length) [x, y] = a.slice(-2);
          return out;
        });
        return steps.length ? `${steps.join("\n")}\nf` : "";
      })
      .filter(Boolean)
      .join("\n");
  };

  /** Glyphs of a run as text. Moves inside a line are written as kerning, so words stay whole. */
  const textRun = (run: GlyphRun, font: PdfFont): string => {
    const out: string[] = [`/${font.name} ${f(run.size)} Tf`];
    let pen = 0,
      line: number | null = null,
      codes = "",
      parts: string[] = [];
    const flush = () => {
      if (codes) parts.push(`<${codes}>`);
      if (parts.length) out.push(`[${parts.join("")}] TJ`);
      codes = "";
      parts = [];
    };
    const marked = spacedWords(run, font);
    const tracking = trackingOf(run, font);
    if (tracking) out.push(`${f(tracking)} Tc`);
    for (const [i, g] of run.glyphs.entries()) {
      const words = marked.get(i);
      if (words !== undefined) {
        flush();
        if (words) out.push(`/Span << /ActualText <FEFF${utf16(words)}> >> BDC`);
        else out.push("EMC");
      }
      if (line === null || Math.abs(g.y - line) > 1e-3) {
        flush();
        out.push(`1 0 0 -1 ${f(g.x)} ${f(g.y)} Tm`);
        pen = Number(f(g.x));
        line = g.y;
      } else {
        const by = Math.round(((pen - g.x) * 1000) / run.size);
        if (by) {
          if (codes) parts.push(`<${codes}>`);
          codes = "";
          parts.push(String(by));
          pen -= (by * run.size) / 1000;
        }
      }
      codes += font.code(g.id, g.text).toString(16).padStart(4, "0").toUpperCase();
      pen += (font.width(g.id) * run.size) / 1000 + tracking;
    }
    flush();
    if (tracking) out.push("0 Tc");
    if (marked.has(run.glyphs.length)) out.push("EMC");
    return out.join("\n");
  };

  const textFrame = (frame: FrameLayout): string[] => {
    const out = frame.rules.flatMap((r) => {
      const ops = [setColor(r.paint), `${rect(r)} f`];
      return Math.min(r.w, r.h) <= THIN && isBlack(r.paint) ? onTop(ops) : ops;
    });
    let color = "",
      top = false;
    for (const line of frame.lines)
      for (const run of line.runs) {
        if (!run.glyphs.length || run.size <= 0) continue;
        const font = fontFor(run.face);
        const c = setColor(run.paint);
        if (c !== color) out.push(c);
        color = c;
        if (isBlack(run.paint) !== top) {
          top = !top;
          out.push(`/${overprint(top)} gs`);
        }
        out.push(font ? `BT\n${textRun(run, font)}\nET` : glyphShape(run));
      }
    if (top) out.push(`/${overprint(false)} gs`);
    return out;
  };
  const framesOf = (d: Drawn): FrameLayout[] =>
    storiesOf(d.item).flatMap((s) =>
      layoutStory(doc, s, d.base ? d.surface : undefined).frames.filter(
        (x) => x.key === d.item.id || x.key.startsWith(`${d.item.id}/`),
      ),
    );

  /** Everything of an item at 0, 0, unturned. In the same order as on the canvas. */
  const body = (d: Drawn): string[] => {
    const { item } = d,
      out: string[] = [];
    if (item.type === "line") {
      if (!item.stroke?.width) return out;
      const { from, to, ends } = lineParts(item);
      return line(item.stroke, [
        `${f(from)} 0 m ${f(to)} 0 l S`,
        ...(ends.length ? [setColor(item.stroke.paint)] : []),
        ...ends.flatMap((e) => [path(e), "f"]),
      ]);
    }
    const edge = path(outlineOf(item));
    if (item.fill) out.push(setColor(item.fill), edge, "f");
    const picture = item.type === "image" && item.asset ? pictures.get(item.asset) : null;
    if (item.type === "image" && item.asset && picture) {
      const { x, y, scale } = item.content,
        asset = doc.assets[item.asset];
      const w = asset.w * scale,
        h = asset.h * scale;
      out.push(
        "q",
        edge,
        "W n",
        `${f(w)} 0 0 ${f(-h)} ${f(x)} ${f(y + h)} cm`,
        `/${picture} Do`,
        "Q",
      );
    }
    if (item.type === "table") {
      for (const c of tableFills(item)) out.push(setColor(c.paint), `${rect(c.box)} f`);
      if (item.border?.width)
        out.push(
          ...line(item.border, [
            ...tableLines(item).map(([a, b, c, e]) => `${f(a)} ${f(b)} m ${f(c)} ${f(e)} l`),
            "S",
          ]),
        );
    }
    if (item.stroke?.width) out.push(...line(item.stroke, [edge, "S"]));
    for (const frame of framesOf(d)) out.push(...textFrame(frame));
    return out;
  };

  const place = (d: Drawn): string => {
    const { item } = d;
    const a = (item.rot * Math.PI) / 180,
      c = Math.cos(a),
      s = Math.sin(a),
      hw = item.w / 2,
      hh = item.h / 2;
    const cx = d.x + item.x + hw,
      cy = d.y + item.y + hh;
    const m = [c, s, -s, c].map((n) => f(Math.round(n * 1e6) / 1e6)).join(" ");
    return `${item.rot ? m : "1 0 0 1"} ${f(cx - c * hw + s * hh)} ${f(cy - s * hw - c * hh)} cm`;
  };

  /** The shadow as one flat color seen through a soft picture of the item's shape. */
  const shadow = async (d: Drawn): Promise<string[]> => {
    const { item } = d,
      s = item.shadow;
    if (!s?.opacity || !item.opacity) return [];
    const soft = s.blur,
      ppi = soft ? Math.min(300, Math.max(72, 600 / soft)) : 300;
    const bare: Drawn = { ...d, x: 0, y: 0, item: { ...item, shadow: null, opacity: 100 } };
    const b = paintedBounds(bare.item);
    const box = { x: b.x - soft, y: b.y - soft, w: b.w + soft * 2, h: b.h + soft * 2 };
    const k = Math.min(ppi / 72, 6000 / Math.max(box.w, box.h));
    const w = Math.ceil(box.w * k),
      h = Math.ceil(box.h * k);
    const make = () => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const c = canvas.getContext("2d");
      if (!c) throw new Error("There is not enough memory for the shadows in this document.");
      return { canvas, c };
    };
    const shape = make();
    shape.c.setTransform(k, 0, 0, k, -box.x * k, -box.y * k);
    paintItem(shape.c, doc, bare, { scale: k, preview: true });
    const cast = make();
    cast.c.shadowColor = "#000";
    cast.c.shadowBlur = soft * k;
    // Drawn from outside the picture, so that only the shadow lands in it.
    cast.c.shadowOffsetX = w * 2;
    cast.c.drawImage(shape.canvas, -w * 2, 0);
    const { data } = cast.c.getImageData(0, 0, w, h);
    const alpha = new Uint8Array(w * h);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
    const spot = spotOf(s.paint);
    const pixel = (
      spot !== null ? [s.paint.tint / 100] : partsOf(s.paint.swatch, s.paint.tint)
    ).map((v) => Math.round(v * 255));
    const image = put(
      res.XObject,
      "Sh",
      ctx.register(
        ctx.stream(new Uint8Array(pixel), {
          Type: "XObject",
          Subtype: "Image",
          Width: 1,
          Height: 1,
          BitsPerComponent: 8,
          ColorSpace: spot !== null ? spotSpace(spot) : device,
          SMask: await embedMask(ctx, alpha, w, h),
        }),
      ),
    );
    const x = d.x + box.x + s.x,
      y = d.y + box.y + s.y,
      dw = w / k,
      dh = h / k;
    return [
      "q",
      `/${opacity((s.opacity / 100) * (item.opacity / 100))} gs`,
      `${f(dw)} 0 0 ${f(-dh)} ${f(x)} ${f(y + dh)} cm`,
      `/${image} Do`,
      "Q",
    ];
  };

  const itemOps = async (d: Drawn): Promise<string[]> => {
    const { item } = d;
    if (item.opacity <= 0) return [];
    const out = item.shadow ? await shadow(d) : [];
    const content = body(d);
    if (!content.length) return out;
    const ops = ["q", place(d), ...content, "Q"];
    if (item.opacity >= 100) return [...out, ...ops];
    // Blended as a whole, so that the fill does not show through the stroke or text.
    const b = paintedBounds(item);
    const form = ctx.register(
      await deflate(ctx, utf8(ops.join("\n")), {
        Type: "XObject",
        Subtype: "Form",
        BBox: [b.x + d.x, b.y + d.y, b.x + b.w + d.x, b.y + b.h + d.y],
        Resources: resources,
        Group: { Type: "Group", S: "Transparency", CS: device, I: true, K: false },
      }),
    );
    out.push("q", `/${opacity(item.opacity / 100)} gs`, `/${put(res.XObject, "Fm", form)} Do`, "Q");
    return out;
  };

  /**
   * What is on a sheet, bottom to top. An item that reaches over the fold is drawn once and as a
   * whole, so that no hairline shows in it.
   */
  const onSheet = (sheet: Id[]): Drawn[] => {
    const all = sheet.flatMap((id, i) =>
      (lists.get(id) as Drawn[])
        .filter((d) => d.surface === id || !sheet.includes(d.surface))
        .map((d) => ({ ...d, x: d.x + i * pageW })),
    );
    if (sheet.length < 2) return all;
    const layer = new Map(doc.layers.map((l, i) => [l.id, i]));
    const rank = (d: Drawn) => (d.base ? 0 : 1000) + (layer.get(d.item.layer) ?? 0);
    return all.sort((a, b) => rank(a) - rank(b) || a.x - b.x);
  };

  /* ---------- crop marks ---------- */

  const allInks = memo((_: string) =>
    put(
      res.ColorSpace,
      "CS",
      ctx.obj([
        "Separation",
        "All",
        "DeviceCMYK",
        { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [1, 1, 1, 1], N: 1 },
      ]),
    ),
  );
  const markOps = (sheet: Id[]): string[] => {
    const w = sheet.length * pageW;
    const a = bleed + MARK_GAP,
      b = a + MARK_LENGTH;
    const lines: string[] = [];
    for (let i = 0; i <= sheet.length; i++) {
      const x = f(i * pageW);
      lines.push(
        `${x} ${f(-b)} m ${x} ${f(-a)} l`,
        `${x} ${f(pageH + a)} m ${x} ${f(pageH + b)} l`,
      );
    }
    for (const y of [0, pageH])
      lines.push(
        `${f(-b)} ${f(y)} m ${f(-a)} ${f(y)} l`,
        `${f(w + a)} ${f(y)} m ${f(w + b)} ${f(y)} l`,
      );
    const out = [
      "q",
      cmyk ? `/${allInks("")} CS 1 SCN` : "0 0 0 RG",
      "0.25 w 0 J [] 0 d",
      ...lines,
      "S",
      "Q",
    ];
    const face = faceFor(DEFAULT_CHAR.family, 400, false),
      font = face && fontFor(face);
    if (face && font) {
      const label = `${sheet.length > 1 ? "Pages" : "Page"} ${sheet.map((p) => pageLabel(doc, p)).join(" and ")}`;
      const { glyphs, positions } = face.font.layout(
        `${opts.title ? `${opts.title}   ` : ""}${label}   ${new Date().toLocaleDateString("en-CA")}`,
      );
      const size = 6;
      let x = 12;
      const placed = glyphs.map((g, i) => {
        const at = x;
        x += (positions[i].xAdvance * size) / face.unitsPerEm;
        return { id: g.id, x: at, y: pageH + b - 4, text: String.fromCodePoint(...g.codePoints) };
      });
      const run: GlyphRun = { face, size, paint: { swatch: "", tint: 100 }, glyphs: placed };
      if (x < w - 12)
        out.push("q", cmyk ? "0 0 0 1 k" : "0 0 0 rg", "BT", textRun(run, font), "ET", "Q");
    }
    return out;
  };

  /* ---------- pages ---------- */

  const toc: Heading[] = headings(doc);
  const pageRef = new Map<Id, { ref: PDFRef; x: number }>();
  const pages = sheets.map((sheet) => {
    const page = pdf.addPage([sheet.length * pageW + room * 2, pageH + room * 2]);
    sheet.forEach((id, i) => {
      pageRef.set(id, { ref: page.ref, x: room + i * pageW });
    });
    return page;
  });
  const goTo = (h: Heading) => {
    const to = pageRef.get(h.page);
    return to ? ctx.obj([to.ref, "XYZ", to.x, room + pageH - Math.max(0, h.y - 12), null]) : null;
  };

  /** Clickable areas of the text on a page, as addresses or as places in this document. */
  const linksOf = (d: Drawn): { box: Rect; url?: string; to?: Heading }[] =>
    framesOf(d).flatMap((frame) => {
      const out: { box: Rect; url?: string; to?: Heading }[] = frame.links
        .filter((l) => isSafeLink(l.url))
        .map((l) => ({ box: l, url: l.url }));
      const story = d.item.type === "text" ? doc.stories[d.item.story] : null;
      for (const line of frame.lines) {
        const para = story?.paras[line.para];
        if (!para || !/^toc\d$/.test(para.style)) continue;
        const [text, label] = paraText(para).split("\t");
        const to = toc.find((h) => h.text === text && pageLabel(doc, h.page) === label);
        const pad = d.item.type === "text" ? d.item.inset : { l: 0, r: 0 };
        if (to)
          out.push({
            box: { x: pad.l, y: line.top, w: d.item.w - pad.l - pad.r, h: line.bottom - line.top },
            to,
          });
      }
      return out;
    });

  for (const [n, sheet] of sheets.entries()) {
    const page = pages[n],
      width = sheet.length * pageW,
      height = pageH + room * 2;
    const ops: string[] = [`1 0 0 -1 ${f(room)} ${f(room + pageH)} cm`];
    const annots: PDFRef[] = [];
    const area = { x: -bleed, y: -bleed, w: width + bleed * 2, h: pageH + bleed * 2 };
    ops.push("q", `${rect(area)} W n`);
    for (const d of onSheet(sheet)) {
      const b = paintedBounds(d.item);
      if (!overlaps({ ...b, x: b.x + d.x, y: b.y + d.y }, area)) continue;
      ops.push(...(await itemOps(d)));
      if (d.item.opacity <= 0 || x4) continue;
      for (const link of linksOf(d)) {
        const at = (p: Pt) => {
          const q = toPage(d.item as Item, p);
          return { x: room + d.x + q.x, y: room + pageH - d.y - q.y };
        };
        const { x, y, w, h } = link.box;
        const c = [
          { x, y: y + h },
          { x: x + w, y: y + h },
          { x, y },
          { x: x + w, y },
        ].map(at);
        const r = boundsOf(c);
        const visible = { x: room, y: room, w: width, h: pageH };
        const dest = link.to && goTo(link.to);
        if (!overlaps(r, visible) || (link.to && !dest)) continue;
        annots.push(
          ctx.register(
            ctx.obj({
              Type: "Annot",
              Subtype: "Link",
              Rect: [r.x, r.y, r.x + r.w, r.y + r.h],
              Border: [0, 0, 0],
              F: 4,
              ...(d.item.rot
                ? { QuadPoints: [c[0], c[1], c[3], c[2]].flatMap((p) => [p.x, p.y]) }
                : {}),
              ...(link.url
                ? {
                    A: {
                      S: "URI",
                      URI: PDFString.of(
                        encodeURI(decodeSafe(link.url)).replace(/[()]/g, (ch) => `\\${ch}`),
                      ),
                    },
                  }
                : { Dest: dest }),
            }),
          ),
        );
      }
    }
    ops.push("Q");
    if (opts.marks) ops.push(...markOps(sheet));
    const box = (by: number) => [room - by, room - by, room + width + by, room + pageH + by];
    const { node } = page;
    node.set(PDFName.of("MediaBox"), ctx.obj([0, 0, width + room * 2, height]));
    node.set(PDFName.of("CropBox"), ctx.obj([0, 0, width + room * 2, height]));
    node.set(PDFName.of("BleedBox"), ctx.obj(box(bleed)));
    node.set(PDFName.of("TrimBox"), ctx.obj(box(0)));
    node.set(PDFName.of("Resources"), resources);
    node.set(PDFName.of("Group"), ctx.obj({ Type: "Group", S: "Transparency", CS: device }));
    node.set(PDFName.of("Contents"), ctx.register(await deflate(ctx, utf8(ops.join("\n")), {})));
    if (annots.length) node.set(PDFName.of("Annots"), ctx.obj(annots));
    // Lets the window breathe between the pages of a long document.
    await new Promise((next) => setTimeout(next, 0));
  }
  for (const font of fonts.values()) await font?.write(ctx);

  /* ---------- the document ---------- */

  const { catalog } = pdf;
  if (opts.bookmarks) {
    const outline = bookmarks(toc.filter((h) => pageRef.has(h.page)));
    if (outline.length) {
      const root = ctx.nextRef();
      const write = (
        nodes: Bookmark[],
        parent: PDFRef,
      ): { first: PDFRef; last: PDFRef; count: number } => {
        const refs = nodes.map(() => ctx.nextRef());
        let count = nodes.length;
        nodes.forEach((b, i) => {
          const kids = b.children.length ? write(b.children, refs[i]) : null;
          count += kids?.count ?? 0;
          ctx.assign(
            refs[i],
            ctx.obj({
              Title: PDFHexString.fromText(b.heading.text),
              Parent: parent,
              Dest: goTo(b.heading),
              ...(i ? { Prev: refs[i - 1] } : {}),
              ...(i < refs.length - 1 ? { Next: refs[i + 1] } : {}),
              ...(kids ? { First: kids.first, Last: kids.last, Count: kids.count } : {}),
            }),
          );
        });
        return { first: refs[0], last: refs[refs.length - 1], count };
      };
      const { first, last, count } = write(outline, root);
      ctx.assign(root, ctx.obj({ Type: "Outlines", First: first, Last: last, Count: count }));
      catalog.set(PDFName.of("Outlines"), root);
      catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));
    }
  }
  catalog.set(
    PDFName.of("PageLabels"),
    ctx.obj({
      Nums: sheets.flatMap((sheet, i) => [
        i,
        { P: PDFHexString.fromText(sheet.map((p) => pageLabel(doc, p)).join("-")) },
      ]),
    }),
  );
  if (doc.setup.facing && !opts.spreads)
    catalog.set(PDFName.of("PageLayout"), PDFName.of("TwoPageRight"));
  const [lang, region] = doc.setup.language.split(/[-_]/);
  catalog.set(
    PDFName.of("Lang"),
    PDFString.of(region ? `${lang}-${region.toUpperCase()}` : lang || "en"),
  );
  catalog.set(PDFName.of("ViewerPreferences"), ctx.obj({ DisplayDocTitle: true }));
  if (print)
    catalog.set(
      PDFName.of("OutputIntents"),
      ctx.obj([await outputIntent(ctx, doc, print.profile)]),
    );
  catalog.set(PDFName.of("Metadata"), describe(ctx, opts.title || "Untitled", x4));
  const bytes = await pdf.save({
    useObjectStreams: true,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });
  // The library always writes "%PDF-1.7". Nothing newer than 1.6 is used, which PDF/X-4 is based on.
  bytes[7] = "6".charCodeAt(0);
  return bytes;
};

/** The space most glyphs of a run have after them, so that it is written as tracking and not as gaps. */
const trackingOf = (run: GlyphRun, font: PdfFont): number => {
  const gaps = run.glyphs
    .slice(1)
    .map((g, i) => g.x - run.glyphs[i].x - (font.width(run.glyphs[i].id) * run.size) / 1000)
    .sort((a, b) => a - b);
  const middle = gaps[gaps.length >> 1] ?? 0;
  return middle > run.size * 0.03 ? Number(f(middle)) : 0;
};
/**
 * Words set with wide tracking look like loose letters to a reader that goes by distance, and later
 * glyphs of a cluster have no text of their own. Such words get their text noted beside them.
 * Gives the text at the glyph where a note starts, and "" where one ends.
 */
const spacedWords = (run: GlyphRun, font: PdfFont): Map<number, string> => {
  const out = new Map<number, string>(),
    all = run.glyphs;
  for (let from = 0; from < all.length; ) {
    let to = from;
    while (to < all.length && all[to].text.trim() + (all[to].text ? "" : "x")) to++;
    const word = all.slice(from, to);
    const loose = word.some(
      (g, i) =>
        !g.text ||
        (i > 0 &&
          g.x - word[i - 1].x - (font.width(word[i - 1].id) * run.size) / 1000 > run.size * 0.07),
    );
    const text = word.map((g) => g.text).join("");
    if (loose && text) {
      out.set(from, text);
      if (!out.get(to)) out.set(to, "");
    }
    from = to + 1;
  }
  return out;
};

const decodeSafe = (url: string) => {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
};

interface Bookmark {
  heading: Heading;
  children: Bookmark[];
}
/** Nests headings by level. A level that is skipped does not leave a gap. */
const bookmarks = (all: Heading[]): Bookmark[] => {
  const top: Bookmark[] = [],
    open: Bookmark[] = [];
  for (const heading of all) {
    while (open.length && open[open.length - 1].heading.level >= heading.level) open.pop();
    const b = { heading, children: [] };
    (open[open.length - 1]?.children ?? top).push(b);
    open.push(b);
  }
  return top;
};

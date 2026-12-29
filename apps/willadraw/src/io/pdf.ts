/**
 * PDF export. Shapes stay shapes and text stays text. The look follows the SVG export, which is
 * what the canvas shows.
 */
import { type PDFDict, PDFDocument, PDFHexString, PDFName, type PDFRef, PDFString } from "pdf-lib";
import { boundsOf, subsOf } from "../model/geometry";
import { det, ID, intersects, invert, mul, union } from "../model/matrix";
import { segments } from "../model/pathData";
import {
  type Blend,
  type Box,
  type Doc,
  type Gradient,
  type GradientStop,
  type GroupNode,
  isShape,
  type Leaf,
  type Matrix,
  NONE,
  type Node,
  newLayer,
  type Paint,
  type Sub,
  solid,
  type TextNode,
} from "../model/types";
import { toDataUrl } from "./files";
import { PdfFont, utf16 } from "./pdfFonts";
import { embedImage } from "./pdfImages";
import { deflate, f, utf8 } from "./pdfStreams";
import { type PlacedGlyph, type SetText, setText } from "./pdfText";
import { MAX_PNG_SIDE, paintBox, pick, svgToPng, toSvg } from "./svgExport";

export interface PdfPage {
  name: string;
  /** The part of the drawing that is on the page. */
  box: Box;
  background: string | null;
  only?: Set<string>;
}
export interface PdfResult {
  bytes: Uint8Array;
  /** Fonts of the text that had to go in as a picture. */
  pictured: string[];
}

/** Drawings count 96 units to the inch, and PDF 72. */
const UNIT = 0.75;
/** Readers refuse larger pages, unless they are told that each unit stands for more. */
const MAX_PAGE = 14400;
/** Readers may refuse smaller pages too, such as one around a single line. */
const MIN_PAGE = 3;
/** Pixels per unit for text that goes in as a picture. */
const PICTURE_SCALE = 4;

const nums = (list: number[]) => list.map(f).join(" ");
/** Matrices need more digits than points, because they are multiplied by them. */
const round = (m: Matrix) => m.map((v) => +v.toFixed(8) || 0) as Matrix;
const cm = (m: Matrix) =>
  // Not `String`, which writes small numbers with an exponent. PDF has none.
  `${round(m)
    .map((v) => v.toFixed(8).replace(/\.?0+$/, ""))
    .join(" ")} cm`;
/** Whether a matrix squeezes everything into a line, once it is rounded. */
const isFlat = (m: Matrix) => det(round(m)) === 0;
const rgb = (color: string) =>
  [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16) / 255 || 0);
const rect = (b: Box) => `${nums([b.x, b.y, b.w, b.h])} re`;
const modeName = (b: Blend) => b.replace(/(^|-)(.)/g, (_, _dash, c: string) => c.toUpperCase());
const grow = (b: Box, d: number): Box => ({
  x: b.x - d,
  y: b.y - d,
  w: b.w + 2 * d,
  h: b.h + 2 * d,
});
const atLeast = ({ x, y, w, h }: Box, side: number): Box => {
  const dx = Math.max(0, side - w),
    dy = Math.max(0, side - h);
  return { x: x - dx / 2, y: y - dy / 2, w: w + dx, h: h + dy };
};
const overlap = (a: Box, b: Box): Box | null => {
  if (!intersects(a, b)) return null;
  const x = Math.max(a.x, b.x),
    y = Math.max(a.y, b.y);
  return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y };
};

/** Whether a fill or clip would show anything. PDF paints a hairline where SVG paints nothing. */
const hasArea = (s: Sub): boolean => {
  const pts = s.nodes.flatMap((a) => [a, a.hi ?? a, a.ho ?? a]),
    o = pts[0];
  let far = o,
    length = 0;
  for (const p of pts) {
    const d = Math.hypot(p.x - o.x, p.y - o.y);
    if (d > length) [far, length] = [p, d];
  }
  return pts.some(
    (p) => Math.abs((p.x - o.x) * (far.y - o.y) - (p.y - o.y) * (far.x - o.x)) > length * 1e-4,
  );
};

/** `dots` keeps lines without length, which show when they have round or square ends. */
const outline = (subs: Sub[], dots = false): string => {
  const out: string[] = [];
  for (const s of subs) {
    if (!s.nodes.length) continue;
    const { x, y } = s.nodes[0];
    if (s.nodes.every((a) => [a, a.hi, a.ho].every((p) => !p || (p.x === x && p.y === y)))) {
      // PDF readers leave these out, but not when they have a little length.
      if (dots && (s.closed || s.nodes.length > 1))
        out.push(`${nums([x - 0.005, y])} m`, `${nums([x + 0.005, y])} l`);
      continue;
    }
    out.push(`${nums([s.nodes[0].x, s.nodes[0].y])} m`);
    for (const [i, j] of segments(s)) {
      const a = s.nodes[i],
        b = s.nodes[j];
      if (a.ho || b.hi) {
        const c1 = a.ho ?? a,
          c2 = b.hi ?? b;
        out.push(`${nums([c1.x, c1.y, c2.x, c2.y, b.x, b.y])} c`);
      } else if (j) out.push(`${nums([b.x, b.y])} l`);
    }
    if (s.closed) out.push("h");
  }
  return out.join("\n");
};

const glyphOutline = ({ face, size, lines }: SetText): string => {
  const k = size / face.unitsPerEm,
    out: string[] = [];
  for (const g of lines.flat()) {
    let x = 0,
      y = 0;
    for (const { command, args } of face.font.getGlyph(g.id).path.commands) {
      const a = args.map((v, i) => (i % 2 ? g.y - v * k : g.x + v * k));
      if (command === "moveTo") out.push(`${nums(a)} m`);
      else if (command === "lineTo") out.push(`${nums(a)} l`);
      else if (command === "bezierCurveTo") out.push(`${nums(a)} c`);
      else if (command === "quadraticCurveTo") {
        const [cx, cy, ex, ey] = a;
        const c = [x + ((cx - x) * 2) / 3, y + ((cy - y) * 2) / 3];
        out.push(`${nums([...c, ex + ((cx - ex) * 2) / 3, ey + ((cy - ey) * 2) / 3, ex, ey])} c`);
      } else out.push("h");
      if (a.length) [x, y] = a.slice(-2);
    }
  }
  return out.join("\n");
};

/** Everything a node may touch, generously: miter corners and letters reach outside their box. */
const reach = (n: Node): Box | null => {
  if (n.type === "group") {
    const kids = n.clip ? n.children.slice(0, 1) : n.children.filter((c) => c.visible);
    return union(kids.map(reach));
  }
  const b = boundsOf(n);
  if (!b || n.type === "image") return b;
  let d = n.style.stroke.type === "none" ? 0 : n.style.strokeWidth * 2;
  if (n.type === "text") d = (d + n.size) * Math.max(...n.m.slice(0, 4).map(Math.abs)) * 1.5;
  return grow(b, d + 1);
};

/** Whether anything in here blends with what is below it. */
const blends = (list: Node[]): boolean =>
  list.some(
    (n) => n.visible && (n.blend !== "normal" || (n.type === "group" && blends(n.children))),
  );

/** A gradient as SVG means it, or the solid paint that it comes down to. */
const settle = (p: Paint, box: Box): Paint => {
  if (p.type !== "linear" && p.type !== "radial") return p;
  const stops = [...p.stops].sort((a, b) => a.offset - b.offset),
    last = stops[stops.length - 1];
  if (!last) return NONE;
  const flat = !((p.to.x - p.from.x) * box.w || (p.to.y - p.from.y) * box.h);
  return flat || stops.length < 2 ? solid(last.color, last.alpha) : { ...p, stops };
};
const isPainted = (p: Paint) =>
  p.type === "solid" ? p.alpha > 0 : p.type !== "none" && p.stops.some((s) => s.alpha > 0);

export const exportPdf = async (doc: Doc, pages: PdfPage[], title: string): Promise<PdfResult> => {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const ctx = pdf.context;

  /* ---------- things all pages share ---------- */

  const res = {
    Font: ctx.obj({}),
    XObject: ctx.obj({}),
    ExtGState: ctx.obj({}),
    Pattern: ctx.obj({}),
    Shading: ctx.obj({}),
  };
  const resources = ctx.register(ctx.obj({ ...res, ProcSet: ["PDF", "Text", "ImageB", "ImageC"] }));
  const named = new Map<string, string>();
  /** The name of a resource, made only once for each key. */
  const once = (
    kind: PDFDict,
    prefix: string,
    key: string,
    make: () => Parameters<PDFDict["set"]>[1],
  ) => {
    const full = `${prefix}/${key}`;
    let name = named.get(full);
    if (!name) {
      name = `${prefix}${named.size}`;
      named.set(full, name);
      kind.set(PDFName.of(name), make());
    }
    return name;
  };

  const forms: Promise<unknown>[] = [];
  /** A part drawn as one picture. Groups are put together first and then laid on what is below. */
  const form = (ops: string[], box: Box, space = "DeviceRGB"): PDFRef => {
    const ref = ctx.nextRef();
    forms.push(
      deflate(ctx, utf8(ops.join("\n")), {
        Type: "XObject",
        Subtype: "Form",
        BBox: [box.x, box.y, box.x + box.w, box.y + box.h],
        Resources: resources,
        Group: { Type: "Group", S: "Transparency", CS: space, I: true, K: false },
      }).then((stream) => ctx.assign(ref, stream)),
    );
    return ref;
  };
  const doForm = (ops: string[], box: Box) =>
    `/${once(res.XObject, "Fm", String(forms.length), () => form(ops, box))} Do`;

  interface Look {
    fill?: number;
    stroke?: number;
    blend?: Blend;
    mask?: PDFRef;
  }
  /** Nothing when the look is the plain one. */
  const look = ({ fill = 1, stroke = 1, blend = "normal", mask }: Look): string[] => {
    if (fill === 1 && stroke === 1 && blend === "normal" && !mask) return [];
    const key = [fill, stroke, blend, mask?.toString()].join("/");
    const name = once(res.ExtGState, "GS", key, () =>
      ctx.register(
        ctx.obj({
          Type: "ExtGState",
          ca: fill,
          CA: stroke,
          BM: modeName(blend),
          AIS: false,
          ...(mask ? { SMask: { Type: "Mask", S: "Luminosity", G: mask } } : {}),
        }),
      ),
    );
    return [`/${name} gs`];
  };

  /* ---------- paint ---------- */

  const shading = (g: Gradient, box: Box, gray: boolean) => {
    const color = (s: GradientStop) => (gray ? [s.alpha] : rgb(s.color));
    const first = g.stops[0],
      last = g.stops[g.stops.length - 1];
    // Where two stops share an end, the outer one colors everything beyond it. Making the gradient a
    // little longer gives that color a place of its own.
    const from = first.offset === 0 && g.stops[1].offset === 0 && g.type === "linear" ? -0.01 : 0,
      to = last.offset === 1 && g.stops[g.stops.length - 2].offset === 1 ? 1.01 : 1;
    const knots = [{ ...first, offset: from }, ...g.stops, { ...last, offset: to }];
    const parts = knots
      .slice(1)
      .map((s, i) => [knots[i], s])
      .filter(([a, b]) => b.offset > a.offset);
    const at = (t: number) => [
      box.x + (g.from.x + (g.to.x - g.from.x) * t) * box.w,
      box.y + (g.from.y + (g.to.y - g.from.y) * t) * box.h,
    ];
    const [x1, y1] = at(from),
      [x2, y2] = at(to);
    const pos = (t: number) => (t - from) / (to - from);
    return ctx.register(
      ctx.obj({
        ShadingType: g.type === "linear" ? 2 : 3,
        ColorSpace: gray ? "DeviceGray" : "DeviceRGB",
        Coords:
          g.type === "linear"
            ? [x1, y1, x2, y2]
            : [x1, y1, 0, x1, y1, Math.max(0.001, Math.hypot(x2 - x1, y2 - y1))],
        Extend: [true, true],
        Function: {
          FunctionType: 3,
          Domain: [0, 1],
          Bounds: parts.slice(1).map(([a]) => pos(a.offset)),
          Encode: parts.flatMap(() => [0, 1]),
          Functions: parts.map(([a, b]) => ({
            FunctionType: 2,
            Domain: [0, 1],
            C0: color(a),
            C1: color(b),
            N: 1,
          })),
        },
      }),
    );
  };

  interface Ink {
    /** How much of the paint shows, 0 to 1. */
    alpha: number;
    /** For gradients whose stops differ in how much they show. */
    mask?: PDFRef;
    set: (stroke: boolean) => string;
  }
  /**
   * `m` leads from the space the paint is measured in to the drawing, and `base` from the drawing
   * to the page or form that is being written. Patterns are placed by the latter.
   */
  const ink = (p: Paint, box: Box, m: Matrix, base: Matrix, within: Box): Ink => {
    if (p.type === "none") return { alpha: 0, set: () => "" };
    if (p.type === "solid") {
      const c = nums(rgb(p.color));
      return { alpha: p.alpha, set: (stroke) => `${c} ${stroke ? "RG" : "rg"}` };
    }
    const key = JSON.stringify([p, box]);
    const matrix = mul(base, m);
    const name = once(res.Pattern, "P", key + matrix, () =>
      ctx.register(
        ctx.obj({
          Type: "Pattern",
          PatternType: 2,
          Shading: shading(p, box, false),
          Matrix: matrix,
        }),
      ),
    );
    const set = (stroke: boolean) =>
      `/Pattern ${stroke ? "CS" : "cs"} /${name} ${stroke ? "SCN" : "scn"}`;
    const { alpha } = p.stops[0];
    if (p.stops.every((s) => s.alpha === alpha)) return { alpha, set };
    const sh = once(res.Shading, "Sh", key, () => shading(p, box, true));
    return { alpha: 1, mask: form([cm(m), `/${sh} sh`], within, "DeviceGray"), set };
  };

  /* ---------- what has to be read first: fonts and pictures ---------- */

  const sets = new Map<Node, SetText | null>(),
    images = new Map<string, string | null>(),
    textPictures = new Map<Node, { name: string; box: Box }>(),
    pictured = new Set<string>();
  const imageName = async (href: string) => {
    let name = images.get(href);
    if (name === undefined) {
      const ref = await embedImage(ctx, href);
      name = ref && once(res.XObject, "Im", String(images.size), () => ref);
      images.set(href, name);
    }
    return name;
  };
  /** Text that can't be set from its font file is drawn by the webview, which can show anything. */
  const picture = async (n: TextNode, asClip: boolean, region: Box) => {
    const box = overlap(reach(n) ?? region, region);
    if (!box?.w || !box.h) return;
    const plain: TextNode = { ...n, visible: true, opacity: 1, blend: "normal" };
    if (asClip) plain.style = { ...n.style, fill: solid("#ffffff"), stroke: NONE };
    const scale = Math.min(PICTURE_SCALE, MAX_PNG_SIDE / Math.max(box.w, box.h));
    const svg = toSvg({ ...doc, layers: [newLayer("", [plain])] }, { region: box, scale });
    const png = await svgToPng(svg, box.w * scale, box.h * scale);
    const ref = await embedImage(
      ctx,
      await toDataUrl(new Blob([png as BlobPart], { type: "image/png" })),
    );
    if (!ref) return;
    textPictures.set(n, { name: once(res.XObject, "Tx", ref.toString(), () => ref), box });
    pictured.add(n.font);
  };
  const prepare = async (list: Node[], region: Box): Promise<void> => {
    for (const n of list) {
      const r = n.visible && reach(n);
      if (!r || !intersects(r, region)) continue;
      if (n.type === "image") await imageName(n.href);
      else if (n.type === "text") await prepareText(n, false, region);
      else if (n.type === "group") {
        const clip = n.clip ? n.children[0] : null;
        if (clip?.type === "text") await prepareText(clip, true, region);
        await prepare(clip ? n.children.slice(1) : n.children, region);
      }
    }
  };
  const prepareText = async (n: TextNode, asClip: boolean, region: Box) => {
    if (!n.text.trim()) return;
    if (!sets.has(n)) sets.set(n, await setText(n));
    if (!sets.get(n)) await picture(n, asClip, region);
  };

  /* ---------- drawing, in units of the drawing with y going down ---------- */

  const fonts = new Map<string, PdfFont>();
  /** Glyphs of a line. Moves between them are written as kerning, so that words stay whole. */
  const lineOps = (line: PlacedGlyph[], font: PdfFont, size: number, tracking: number) => {
    const parts: string[] = [];
    let pen = 0,
      codes = "",
      start = line[0];
    const out: string[] = [];
    const flush = () => {
      if (codes) parts.push(`<${codes}>`);
      codes = "";
    };
    const show = () => {
      flush();
      if (parts.length)
        out.push(`1 0 0 -1 ${nums([start.x, start.y])} Tm`, `[${parts.join("")}] TJ`);
      parts.length = 0;
    };
    for (const g of line) {
      if (g === line[0] || Math.abs(g.y - start.y) > 1e-3) {
        show();
        start = g;
        pen = g.x;
      }
      const by = Math.round(((pen - g.x) * 1000) / size);
      if (by) {
        flush();
        parts.push(String(by));
        pen -= (by * size) / 1000;
      }
      codes += font.code(g.id, g.text).toString(16).padStart(4, "0").toUpperCase();
      pen += (font.width(g.id) * size) / 1000 + tracking;
    }
    show();
    // Readers take widely spaced letters for words of their own, so the real text is noted.
    if (tracking > size * 0.07) {
      const words = utf16(line.map((g) => g.text).join(""));
      return [`/Span << /ActualText <FEFF${words}> >> BDC`, ...out, "EMC"];
    }
    return out;
  };
  /** Text from its font. `mode` is 0 to fill it and 1 to stroke it. */
  const textOps = (n: TextNode, set: SetText, mode: 0 | 1): string[] => {
    if (!set.face.embed) return [glyphOutline(set), mode ? "S" : "f"];
    let font = fonts.get(set.face.id);
    if (!font) {
      font = new PdfFont(`F${fonts.size}`, set.face, ctx);
      res.Font.set(PDFName.of(font.name), font.ref);
      fonts.set(set.face.id, font);
    }
    const { name } = font;
    const lines = set.lines.filter((l) => l.length);
    return [
      "BT",
      `/${name} ${f(set.size)} Tf ${f(n.tracking)} Tc ${mode} Tr`,
      ...lines.flatMap((l) => lineOps(l, font, set.size, n.tracking)),
      "ET",
    ];
  };

  const drawLeaf = (n: Leaf, base: Matrix, within: Box): string[] => {
    const whole: Look = { fill: n.opacity, stroke: n.opacity, blend: n.blend };
    const place = (name: string, m: Matrix, b: Box) => [
      "q",
      ...look(whole),
      cm(mul(m, [b.w, 0, 0, -b.h, b.x, b.y + b.h])),
      `/${name} Do`,
      "Q",
    ];
    if (n.type === "image") {
      const name = images.get(n.href);
      return name && n.w && n.h && !isFlat(n.m)
        ? place(name, n.m, { x: 0, y: 0, w: n.w, h: n.h })
        : [];
    }
    if (n.type === "text" && !n.text.trim()) return [];
    const drawn = textPictures.get(n);
    if (drawn) return place(drawn.name, ID, drawn.box);
    const set = sets.get(n);
    if (n.type === "text" && (!set || isFlat(n.m))) return [];

    const { style } = n,
      box = paintBox(n),
      m = n.type === "text" ? n.m : ID;
    const fill = settle(style.fill, box),
      stroke = f(style.strokeWidth) !== "0" ? settle(style.stroke, box) : NONE;
    const subs = isShape(n) ? subsOf(n) : [],
      solids = subs.filter(hasArea);
    const area = outline(solids),
      edge = outline(subs, style.cap !== "butt");
    const filled = isPainted(fill) && (!isShape(n) || !!area),
      stroked = isPainted(stroke) && (!isShape(n) || !!edge);
    if (!filled && !stroked) return [];
    const star = n.type === "path" && n.rule === "evenodd" ? "*" : "";
    const into = isShape(n) ? [] : [cm(m)];
    const pen = () => [
      `${f(style.strokeWidth)} w ${{ butt: 0, round: 1, square: 2 }[style.cap]} J ${{ miter: 0, round: 1, bevel: 2 }[style.join]} j 4 M`,
      // Only zeros mean a solid line in SVG and are an error in PDF.
      ...(style.dash.some((d) => f(d) !== "0") ? [`[${nums(style.dash)}] 0 d`] : []),
    ];

    /** The fill or the stroke. `more` is what the node adds when it has only one of the two. */
    const pass = (isStroke: boolean, more: Look, space: Matrix): string[] => {
      const i = ink(isStroke ? stroke : fill, box, m, space, within);
      const a = i.alpha * (isStroke ? (more.stroke ?? 1) : (more.fill ?? 1));
      const how = look({ [isStroke ? "stroke" : "fill"]: a, blend: more.blend, mask: i.mask });
      let shape: string[];
      if (set && n.type === "text")
        // Real text once is enough: a second copy would be found twice in a search. Some readers
        // can't stroke letters with a gradient.
        shape =
          isStroke && (filled || stroke.type !== "solid")
            ? [glyphOutline(set), "S"]
            : textOps(n, set, isStroke ? 1 : 0);
      else shape = isStroke ? [edge, "S"] : [area, `f${star}`];
      if (i.mask && !isShape(n) && !isStroke) {
        // Chrome fades letters twice when they carry the mask themselves.
        const paint = ink(fill, box, m, ID, within).set(false);
        return ["q", ...how, doForm([...into, paint, ...shape], within), "Q"];
      }
      return ["q", ...how, ...into, i.set(isStroke), ...(isStroke ? pen() : []), ...shape, "Q"];
    };

    if (!filled || !stroked) return pass(stroked, whole, base);
    const isPlain = n.opacity === 1 && n.blend === "normal";
    const both = (space: Matrix) =>
      area &&
      solids.length === subs.length &&
      fill.type === "solid" &&
      stroke.type === "solid" &&
      fill.alpha === 1 &&
      stroke.alpha === 1
        ? // One object instead of two, which is easier to edit in other programs.
          [
            "q",
            ink(fill, box, m, space, within).set(false),
            ink(stroke, box, m, space, within).set(true),
            ...pen(),
            edge,
            `B${star}`,
            "Q",
          ]
        : [...pass(false, {}, space), ...pass(true, {}, space)];
    if (isPlain) return both(base);
    return ["q", ...look(whole), doForm(both(ID), within), "Q"];
  };

  const drawGroup = (n: GroupNode, base: Matrix, within: Box): string[] => {
    const clip = n.clip ? n.children[0] : undefined,
      kids = clip ? n.children.slice(1) : n.children;
    const content = (space: Matrix) => kids.flatMap((k) => draw(k, space, within));
    let edge: string[] = [],
      mask: PDFRef | undefined;
    if (clip) {
      const set = sets.get(clip),
        drawn = textPictures.get(clip);
      if (isShape(clip)) {
        const d = outline(subsOf(clip).filter(hasArea));
        if (d) edge = [d, clip.type === "path" && clip.rule === "evenodd" ? "W* n" : "W n"];
      } else if (clip.type === "text" && set && !isFlat(clip.m)) {
        const d = glyphOutline(set);
        // The clip stays when the matrix is taken back, which `Q` would not allow.
        if (d) edge = [cm(clip.m), d, "W n", cm(invert(clip.m))];
      } else if (drawn) {
        const { box: b, name } = drawn;
        mask = form([cm([b.w, 0, 0, -b.h, b.x, b.y + b.h]), `/${name} Do`], b);
      }
      // As in SVG, an empty shape hides everything.
      if (!edge.length && !mask) return [];
    }
    const alone = n.opacity < 1 || n.blend !== "normal" || mask || (clip && blends(kids));
    const ops = content(alone ? ID : base);
    if (!ops.length) return [];
    if (!alone) return edge.length ? ["q", ...edge, ...ops, "Q"] : ops;
    const whole = look({ fill: n.opacity, stroke: n.opacity, blend: n.blend, mask });
    return ["q", ...whole, ...edge, doForm(ops, within), "Q"];
  };

  /** `region` is what can be seen where this is drawn. */
  const draw = (n: Node, base: Matrix, region: Box): string[] => {
    if (!n.visible || n.opacity <= 0) return [];
    const r = reach(n),
      within = r && overlap(r, region);
    if (!within) return [];
    return n.type === "group" ? drawGroup(n, base, within) : drawLeaf(n, base, within);
  };

  /* ---------- pages ---------- */

  for (const p of pages) {
    const big = Math.max(1, Math.ceil((Math.max(p.box.w, p.box.h) * UNIT) / MAX_PAGE)),
      k = UNIT / big;
    const box = atLeast(p.box, MIN_PAGE / k),
      { x, y, w, h } = box;
    const page = pdf.addPage([w * k, h * k]);
    const base: Matrix = [k, 0, 0, -k, -x * k, (y + h) * k];
    const nodes = pick(doc.layers, p.only);
    // Pictures of text only show the part that is on their page.
    textPictures.clear();
    await prepare(nodes, box);
    const ops = [cm(base)];
    if (p.background) ops.push(`${nums(rgb(p.background))} rg`, `${rect(p.box)} f`);
    // One by one, because a call can't take as many arguments as a large drawing has operators.
    for (const n of nodes) for (const op of draw(n, base, box)) ops.push(op);
    const { node } = page;
    if (big > 1) node.set(PDFName.of("UserUnit"), ctx.obj(big));
    node.set(PDFName.of("Resources"), resources);
    node.set(
      PDFName.of("Group"),
      ctx.obj({ Type: "Group", S: "Transparency", CS: "DeviceRGB", I: true }),
    );
    node.set(PDFName.of("Contents"), ctx.register(await deflate(ctx, utf8(ops.join("\n")), {})));
  }
  await Promise.all(forms);
  for (const font of fonts.values()) await font.write(ctx);

  /* ---------- the document ---------- */

  const { catalog } = pdf;
  catalog.set(
    PDFName.of("PageLabels"),
    ctx.obj({ Nums: pages.flatMap((p, i) => [i, { P: PDFHexString.fromText(p.name) }]) }),
  );
  catalog.set(PDFName.of("ViewerPreferences"), ctx.obj({ DisplayDocTitle: true }));
  const now = PDFString.of(`D:${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}Z`);
  ctx.trailerInfo.Info = ctx.register(
    ctx.obj({
      Title: PDFHexString.fromText(title),
      Creator: PDFString.of("WillaDraw"),
      Producer: PDFString.of("WillaDraw"),
      CreationDate: now,
      ModDate: now,
    }),
  );
  const bytes = await pdf.save({
    useObjectStreams: true,
    addDefaultPage: false,
    updateFieldAppearances: false,
  });
  return { bytes, pictured: [...pictured].sort() };
};

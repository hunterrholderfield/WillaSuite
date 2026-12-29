/** Paints what is on top of the pages and never printed: guides, frames, handles and the caret. */
import {
  baseOfSurface,
  columnEdges,
  containers,
  findItem,
  layerOf,
  marginBox,
  pageLabel,
  storiesOf,
  surfaceOf,
} from "../model/doc";
import { overlaps } from "../model/geometry";
import type { Doc, Id, Item, Pt } from "../model/types";
import { picture } from "../render/images";
import { drawList, paintedBounds } from "../render/outline";
import { pathOf } from "../render/paint";
import { selected } from "../state/actions";
import { get } from "../state/store";
import { caretAt, selectionRects } from "../text/caret";
import { layoutStory } from "../text/layout";
import type { Colors } from "./colors";
import { type Frame, frameAround, framePoint } from "./frame";
import {
  boardItem,
  CORNERS,
  cropped,
  gripped,
  links,
  ports,
  rotatePoint,
  visibleHandles,
} from "./grips";
import { live, onBoard, type Place, pageRect, places, toScreen, toWorld } from "./live";
import { fitCanvas } from "./stage";

type Ctx = CanvasRenderingContext2D;
let dpr = 1;
const plain = (ctx: Ctx) => ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
/** Goes to the item's own coordinates, in points. */
const into = (ctx: Ctx, on: Item) => {
  const { x, y, z } = get().view;
  ctx.setTransform(z * dpr, 0, 0, z * dpr, x * dpr, y * dpr);
  ctx.translate(on.x + on.w / 2, on.y + on.h / 2);
  ctx.rotate((on.rot * Math.PI) / 180);
  ctx.translate(-on.w / 2, -on.h / 2);
};
const alpha = (color: string, a: number) =>
  `color-mix(in srgb, ${color} ${Math.round(a * 100)}%, transparent)`;
const line = (ctx: Ctx, a: Pt, b: Pt) => {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
};
/** Hairlines are sharp when they are in the middle of a pixel. */
const sharp = (v: number) => Math.round(v) + 0.5;

const strokeFrame = (ctx: Ctx, on: Item, color: string, width: number, dash: number[] = []) => {
  const { z } = get().view;
  into(ctx, on);
  ctx.strokeStyle = color;
  ctx.lineWidth = width / z;
  ctx.setLineDash(dash.map((d) => d / z));
  ctx.stroke(pathOf(on));
  ctx.setLineDash([]);
  plain(ctx);
};

const pageMarks = (ctx: Ctx, doc: Doc, p: Place, c: Colors) => {
  const { view, baselineGrid } = get(),
    { w, h, bleed, baseline } = doc.setup;
  const a = toScreen(p),
    b = toScreen({ x: p.x + w, y: p.y + h });
  const v = (x: number, y0: number, y1: number) => {
    const at = sharp(a.x + x * view.z);
    line(ctx, { x: at, y: y0 }, { x: at, y: y1 });
  };
  const hz = (y: number, x0: number, x1: number) => {
    const at = sharp(a.y + y * view.z);
    line(ctx, { x: x0, y: at }, { x: x1, y: at });
  };
  ctx.lineWidth = 1;
  if (baselineGrid && baseline.step * view.z >= 4) {
    ctx.strokeStyle = alpha(c.grid, 0.45);
    const from = Math.max(0, Math.ceil((-a.y / view.z - baseline.start) / baseline.step));
    for (let y = baseline.start + from * baseline.step; y < h; y += baseline.step) {
      if (a.y + y * view.z > get().viewport.h) break;
      hz(y, a.x, b.x);
    }
  }
  const m = marginBox(doc, p.id),
    cols = columnEdges(doc, p.id);
  const top = a.y + m.y * view.z,
    bottom = a.y + (m.y + m.h) * view.z;
  ctx.strokeStyle = alpha(c.margin, 0.75);
  ctx.strokeRect(
    sharp(a.x + m.x * view.z),
    sharp(top),
    Math.round(m.w * view.z),
    Math.round(m.h * view.z),
  );
  ctx.strokeStyle = alpha(c.margin, 0.45);
  cols.forEach(([l, r], i) => {
    if (i) v(l, top, bottom);
    if (i < cols.length - 1) v(r, top, bottom);
  });
  ctx.strokeStyle = c.guide;
  for (const g of doc.pages.find((q) => q.id === p.id)?.guides ?? [])
    if (g.axis === "x") v(g.pos, a.y - bleed * view.z, b.y + bleed * view.z);
    else hz(g.pos, a.x, b.x);
};
const label = (ctx: Ctx, doc: Doc, p: Place, c: Colors) => {
  const { view, page } = get();
  if (doc.setup.h * view.z < 60) return;
  const base = baseOfSurface(p.id),
    name = doc.bases.find((b) => b.id === base)?.name;
  const text = !base
    ? pageLabel(doc, p.id)
    : doc.setup.facing
      ? `${name}, ${p.id.endsWith("/left") ? "left" : "right"}`
      : (name ?? "");
  const at = toScreen({
    x: p.x + doc.setup.w / 2,
    y: p.y + doc.setup.h + doc.setup.bleed,
  });
  ctx.font = `${page === p.id ? 700 : 400} 12px "Atkinson Hyperlegible Next Variable", sans-serif`;
  ctx.fillStyle = page === p.id ? c.ink : c.inkSoft;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText(text, at.x, at.y + 7);
};

/** The resting outline of an item, for things that would be hard to find without one. */
const needsEdge = (i: Item) =>
  i.type !== "line" && (i.type !== "shape" || (!i.fill && !i.stroke?.width));

/** Accent lines with a halo, so that they show on any artwork. */
const both = (ctx: Ctx, c: Colors, width: number, stroke: () => void) => {
  ctx.strokeStyle = c.halo;
  ctx.lineWidth = width + 1.5;
  stroke();
  ctx.strokeStyle = c.accent;
  ctx.lineWidth = width;
  stroke();
};
const polyline = (ctx: Ctx, points: Pt[], close = false) => {
  ctx.beginPath();
  for (const p of points) ctx.lineTo(p.x, p.y);
  if (close) ctx.closePath();
};
const box = (ctx: Ctx, f: Frame, c: Colors) => {
  polyline(
    ctx,
    CORNERS.map((h) => toScreen(framePoint(f, h))),
    true,
  );
  both(ctx, c, 1.25, () => ctx.stroke());
};
const knob = (ctx: Ctx, p: Pt, f: Frame, c: Colors, round = false) => {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate((f.rot * Math.PI) / 180);
  ctx.beginPath();
  if (round) ctx.arc(0, 0, 5, 0, 7);
  else ctx.roundRect(-4, -4, 8, 8, 2);
  ctx.strokeStyle = c.halo;
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.fillStyle = "#fff";
  ctx.fill();
  ctx.strokeStyle = c.accent;
  ctx.lineWidth = 1.75;
  ctx.stroke();
  ctx.restore();
};
/** A plus on red: there is more text than fits. */
const overset = (ctx: Ctx, p: Pt, r = 7) => {
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, 7);
  ctx.fillStyle = "#c62a1f";
  ctx.fill();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1.75;
  ctx.stroke();
  const k = r * 0.5;
  line(ctx, { x: p.x - k, y: p.y }, { x: p.x + k, y: p.y });
  line(ctx, { x: p.x, y: p.y - k }, { x: p.x, y: p.y + k });
};
const drawPorts = (ctx: Ctx, c: Colors) => {
  const { threading } = get();
  for (const p of ports()) {
    if (p.overset && threading !== p.item.id) {
      overset(ctx, p.at);
      continue;
    }
    const on = threading === p.item.id && p.side === "out";
    ctx.beginPath();
    ctx.arc(p.at.x, p.at.y, 6, 0, 7);
    ctx.fillStyle = p.linked || on ? c.accent : "#fff";
    ctx.strokeStyle = c.halo;
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.fill();
    ctx.strokeStyle = c.accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    if (p.linked || on) {
      ctx.strokeStyle = c.accent;
      ctx.save();
      ctx.translate(p.at.x, p.at.y);
      ctx.rotate((p.item.rot * Math.PI) / 180);
      ctx.strokeStyle = c.halo;
      polyline(ctx, [
        { x: -1.5, y: -3 },
        { x: 1.5, y: 0 },
        { x: -1.5, y: 3 },
      ]);
      ctx.stroke();
      ctx.restore();
    }
  }
};
const drawLinks = (ctx: Ctx, c: Colors) => {
  ctx.setLineDash([]);
  for (const [a, b] of links()) {
    const bend = Math.max(24, Math.min(90, Math.abs(b.x - a.x) / 2));
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.bezierCurveTo(a.x + bend, a.y, b.x - bend, b.y, b.x, b.y);
    both(ctx, c, 1.25, () => ctx.stroke());
    ctx.fillStyle = c.accent;
    for (const p of [a, b]) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, 7);
      ctx.fill();
    }
  }
};

const drawText = (ctx: Ctx, doc: Doc, c: Colors, caretOn: boolean) => {
  const { text, view } = get();
  if (!text || !doc.stories[text.story]) return;
  const layout = layoutStory(doc, text.story);
  const item = (key: string) => {
    const i = findItem(doc, key.split("/")[0]);
    return i && boardItem(i);
  };
  const strip = (
    from: number,
    to: number,
    fn: (r: { x: number; y: number; w: number; h: number }) => void,
  ) => {
    for (const r of selectionRects(layout, Math.min(from, to), Math.max(from, to))) {
      const on = item(r.key);
      if (!on) continue;
      into(ctx, on);
      fn(r);
    }
  };
  ctx.fillStyle = alpha(c.accent, 0.3);
  if (text.anchor !== text.focus)
    strip(text.anchor, text.focus, (r) => ctx.fillRect(r.x, r.y, r.w, r.h));
  if (live.composing) {
    ctx.fillStyle = c.accent;
    strip(...live.composing, (r) => ctx.fillRect(r.x, r.y + r.h, r.w, 1.5 / view.z));
  }
  const at = caretAt(layout, text.focus),
    on = at && item(at.key);
  if (at && on && caretOn && text.anchor === text.focus) {
    into(ctx, on);
    const w = 1.5 / view.z;
    ctx.fillStyle = c.halo;
    ctx.fillRect(at.x - w * 1.3, at.top, w * 2.6, at.bottom - at.top);
    ctx.fillStyle = c.accent;
    ctx.fillRect(at.x - w / 2, at.top, w, at.bottom - at.top);
  }
  plain(ctx);
};

const drawCrop = (ctx: Ctx, doc: Doc, c: Colors) => {
  const crop = cropped();
  if (!crop) return;
  const { on, frame, item } = crop,
    asset = doc.assets[item.asset as Id],
    { x, y } = item.content;
  const img = picture(doc, asset, frame.w * get().view.z * dpr, get().proof);
  ctx.save();
  into(ctx, on);
  // Only around the frame: inside it the picture shows as it is.
  const around = new Path2D();
  around.rect(
    Math.min(x, 0) - 1,
    Math.min(y, 0) - 1,
    Math.max(x + frame.w, item.w) - Math.min(x, 0) + 2,
    Math.max(y + frame.h, item.h) - Math.min(y, 0) + 2,
  );
  around.addPath(pathOf(item));
  ctx.clip(around, "evenodd");
  ctx.globalAlpha = 0.32;
  if (img) ctx.drawImage(img, x, y, frame.w, frame.h);
  ctx.restore();
  plain(ctx);
  strokeFrame(ctx, on, c.halo, 3.5);
  strokeFrame(ctx, on, c.accent, 1.5, [5, 3]);
  box(ctx, frame, c);
  for (const h of CORNERS) knob(ctx, toScreen(framePoint(frame, h)), frame, c);
};

export const paintOverlay = (el: HTMLCanvasElement, c: Colors, caretOn: boolean) => {
  dpr = window.devicePixelRatio || 1;
  const ctx = fitCanvas(el);
  if (!ctx) return;
  plain(ctx);
  const s = get(),
    { doc, guides, viewport: v, sel } = s;
  const a = toWorld({ x: 0, y: 0 }),
    seen = { ...a, w: v.w / s.view.z, h: v.h / s.view.z };
  const b = doc.setup.bleed;
  const shown = places().filter((p) => {
    const r = pageRect(p);
    // Room for the page number too.
    return overlaps({ x: r.x - b, y: r.y - b, w: r.w + b * 2, h: r.h + b * 2 + 60 }, seen);
  });
  const onSpread = new Set(shown.map((p) => p.y));
  if (guides && b)
    for (const y of onSpread) {
      const ps = shown.filter((p) => p.y === y),
        left = Math.min(...ps.map((p) => p.x)),
        right = Math.max(...ps.map((p) => p.x)) + doc.setup.w;
      const p = toScreen({ x: left - b, y: y - b }),
        q = toScreen({ x: right + b, y: y + doc.setup.h + b });
      ctx.strokeStyle = alpha(c.bleed, 0.7);
      ctx.lineWidth = 1;
      ctx.strokeRect(sharp(p.x), sharp(p.y), Math.round(q.x - p.x), Math.round(q.y - p.y));
    }
  for (const p of shown) {
    label(ctx, doc, p, c);
    if (guides) pageMarks(ctx, doc, p, c);
  }
  if (guides)
    for (const p of places())
      for (const d of drawList(doc, p.id)) {
        if (d.surface !== p.id || !needsEdge(d.item) || sel.includes(d.item.id)) continue;
        const r = paintedBounds(d.item);
        if (!overlaps({ ...r, x: r.x + p.x, y: r.y + p.y }, seen)) continue;
        const on = onBoard(d.item, p),
          color = layerOf(doc, d.item)?.color ?? c.ink;
        strokeFrame(ctx, on, alpha(color, d.base ? 0.4 : 0.55), 1, d.base ? [2, 3] : []);
      }

  // Overset marks show without a selection, since the text would be missed in print.
  if (guides)
    for (const p of shown)
      for (const d of drawList(doc, p.id)) {
        if (d.surface !== p.id || d.base) continue;
        for (const story of storiesOf(d.item)) {
          if (d.item.type === "text") {
            const frames = doc.stories[story]?.frames ?? [];
            if (frames.at(-1) !== d.item.id || sel.includes(d.item.id)) continue;
          }
          if (layoutStory(doc, story).overset === null) continue;
          const box = containers(doc, story).at(-1)?.box;
          if (!box) continue;
          into(ctx, onBoard(d.item, p));
          const m = ctx.getTransform().transformPoint({ x: box.x + box.w, y: box.y + box.h });
          plain(ctx);
          if (box.h * s.view.z > 9) overset(ctx, { x: m.x / dpr, y: m.y / dpr }, 5);
        }
      }

  const hover = live.hover && !sel.includes(live.hover) ? findItem(doc, live.hover) : null;
  if (hover) {
    const at = live.hoverOn ?? surfaceOf(doc, hover.id),
      place = places().find((p) => p.id === at);
    if (place) {
      const on = onBoard(hover, place);
      strokeFrame(ctx, on, c.halo, 4);
      strokeFrame(ctx, on, layerOf(doc, hover)?.color ?? c.accent, 2);
    }
  }

  if (s.cropping) drawCrop(ctx, doc, c);
  else {
    const items = selected(s).map(boardItem),
      grips = gripped(),
      frame = frameAround(grips);
    for (const i of items)
      strokeFrame(ctx, i, layerOf(doc, i)?.color ?? c.accent, items.length > 1 ? 1.5 : 1);
    drawLinks(ctx, c);
    if (frame) {
      const isLine = grips.length === 1 && grips[0].type === "line";
      if (!isLine) {
        box(ctx, frame, c);
        const r = rotatePoint(frame);
        both(ctx, c, 1.25, () => line(ctx, r.from, r.at));
        knob(ctx, r.at, frame, c, true);
      }
      for (const h of visibleHandles(frame, isLine))
        knob(ctx, toScreen(framePoint(frame, h)), frame, c, isLine);
    } else
      for (const i of items) {
        // Dashed for what is locked. Text being edited has no handles either.
        if (s.text) strokeFrame(ctx, i, c.accent, 1.25);
        else strokeFrame(ctx, i, c.inkSoft, 1.5, [4, 3]);
      }
    drawPorts(ctx, c);
  }
  drawText(ctx, doc, c, caretOn);

  ctx.strokeStyle = c.snap;
  ctx.lineWidth = 1;
  for (const l of live.snapLines) {
    const p = toScreen(l.axis === "x" ? { x: l.pos, y: l.from } : { x: l.from, y: l.pos }),
      q = toScreen(l.axis === "x" ? { x: l.pos, y: l.to } : { x: l.to, y: l.pos });
    if (l.axis === "x") line(ctx, { x: sharp(p.x), y: p.y - 6 }, { x: sharp(p.x), y: q.y + 6 });
    else line(ctx, { x: p.x - 6, y: sharp(p.y) }, { x: q.x + 6, y: sharp(p.y) });
  }
  if (live.marquee) {
    const p = toScreen(live.marquee);
    ctx.fillStyle = alpha(c.accent, 0.1);
    ctx.strokeStyle = c.accent;
    const w = live.marquee.w * s.view.z,
      h = live.marquee.h * s.view.z;
    ctx.fillRect(p.x, p.y, w, h);
    ctx.strokeRect(sharp(p.x), sharp(p.y), w, h);
  }
};

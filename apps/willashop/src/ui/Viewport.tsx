import { useEffect, useRef } from "react";
import { type Canvas, type Ctx, createCanvas, ctxOf } from "../engine/canvas";
import { renderInto, stylePadding } from "../engine/compositor";
import {
  apply,
  inflate,
  intersect,
  isEmpty,
  type Matrix,
  type Point,
  type Rect,
  roundOut,
  transformRect,
  union,
} from "../engine/geometry";
import { ancestors } from "../engine/tree";
import type { Layer, Selection } from "../engine/types";
import { finishText } from "../state/actions";
import {
  type BrushTool,
  fitView,
  get,
  onInvalidate,
  panBy,
  patchSession,
  type Session,
  session,
  set,
  type Tool,
  useEditor,
  useSession,
  zoomTo,
} from "../state/store";
import {
  beginDrag,
  clone,
  closePolygon,
  cropQuad,
  type Drag,
  HANDLES,
  handlePoint,
  hints,
  hitGrip,
  pickLayerAt,
  polygon,
  startCrop,
  toDoc,
  transformBox,
  viewMatrix,
} from "./interactions";
import { TextEditor } from "./TextEditor";

const ACCENT = "#f2745d";
const isBrush = (t: Tool): t is BrushTool =>
  ["brush", "eraser", "clone", "heal", "retouch"].includes(t);
const calm = matchMedia("(prefers-reduced-motion: reduce)");

function checker(ctx: Ctx, dpr: number): CanvasPattern {
  const n = Math.round(8 * dpr),
    c = createCanvas(n * 2, n * 2),
    x = ctxOf(c);
  x.fillStyle = "#d2d2d2";
  x.fillRect(0, 0, n * 2, n * 2);
  x.fillStyle = "#f0f0f0";
  x.fillRect(0, 0, n, n);
  x.fillRect(n, n, n, n);
  return ctx.createPattern(c, "repeat")!;
}

/** Owns the two on-screen canvases and draws them only when something changed. */
class Painter {
  private comp = createCanvas(1, 1);
  private compKey = "";
  private dirty: Rect | null = null;
  private full = true;
  private frame = 0;
  private pattern: CanvasPattern | null = null;
  private patternDpr = 0;
  private ants: {
    key: string;
    sel: Selection;
    canvas: Canvas;
    image: ImageData;
    edge: Int32Array;
  } | null = null;
  pointer: Point | null = null;
  space = false;

  constructor(
    private main: Canvas,
    private over: Canvas,
  ) {}

  request(area: Rect | null) {
    if (area) this.dirty = union(this.dirty, area);
    else this.full = true;
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }
  stop() {
    cancelAnimationFrame(this.frame);
  }

  private draw() {
    const { viewport: v } = get(),
      dpr = devicePixelRatio || 1,
      W = Math.round(v.w * dpr),
      H = Math.round(v.h * dpr);
    for (const c of [this.main, this.over])
      if (c.width !== W || c.height !== H) {
        c.width = W;
        c.height = H;
        this.full = true;
      }
    const s = session();
    if (s && (this.full || this.dirty)) this.drawImage(s, W, H, dpr);
    if (!s) ctxOf(this.main).clearRect(0, 0, W, H);
    this.full = false;
    this.dirty = null;
    this.drawOverlay();
  }

  private drawImage(s: Session, W: number, H: number, dpr: number) {
    const d = s.live ?? s.state,
      z = s.view.zoom * dpr,
      ox = Math.round(s.view.x * dpr),
      oy = Math.round(s.view.y * dpr);
    const page = intersect(
      { x: ox, y: oy, w: Math.round(d.width * z), h: Math.round(d.height * z) },
      { x: 0, y: 0, w: W, h: H },
    );
    const ctx = ctxOf(this.main);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (isEmpty(page)) {
      this.compKey = "";
      return;
    }
    // Zoomed out, layers are composited at screen size. Zoomed in, at document size and then enlarged.
    let m: Matrix,
      clip: Rect,
      region: Rect | null = null,
      size = { w: W, h: H };
    if (z <= 1) {
      m = [z, 0, 0, z, ox, oy];
      clip = page;
    } else {
      region = intersect(roundOut({ x: -ox / z, y: -oy / z, w: W / z, h: H / z }), {
        x: 0,
        y: 0,
        w: d.width,
        h: d.height,
      });
      m = [1, 0, 0, 1, -region.x, -region.y];
      clip = { x: 0, y: 0, w: region.w, h: region.h };
      size = region;
    }
    const key = [s.id, z, ox, oy, W, H].join();
    if (this.comp.width !== size.w || this.comp.height !== size.h) {
      this.comp.width = size.w;
      this.comp.height = size.h;
      this.full = true;
    }
    const cc = ctxOf(this.comp);
    if (this.full || key !== this.compKey) {
      cc.clearRect(0, 0, size.w, size.h);
      renderInto(cc, d.layers, m, clip);
    } else if (this.dirty && !isEmpty(this.dirty)) {
      // A group's shadow spreads the shadows inside it further.
      const spread = (l: Layer) =>
        [l, ...ancestors(d.layers, l)].reduce((sum, x) => sum + stylePadding(x.style), 0);
      const pad = Math.max(0, ...d.layers.map(spread));
      renderInto(
        cc,
        d.layers,
        m,
        intersect(roundOut(inflate(transformRect(m, inflate(this.dirty, pad)), 2)), clip),
      );
    }
    this.compKey = key;
    if (this.patternDpr !== dpr) {
      this.pattern = checker(ctx, dpr);
      this.patternDpr = dpr;
    }
    ctx.save();
    ctx.translate(ox, oy);
    ctx.fillStyle = this.pattern!;
    ctx.fillRect(page.x - ox, page.y - oy, page.w, page.h);
    ctx.restore();
    if (region) {
      ctx.imageSmoothingEnabled = z < 2;
      ctx.drawImage(this.comp, ox + region.x * z, oy + region.y * z, region.w * z, region.h * z);
    } else ctx.drawImage(this.comp, 0, 0);
  }

  drawOverlay() {
    const s = session(),
      dpr = devicePixelRatio || 1,
      c = ctxOf(this.over),
      { viewport: v, tool, brushes, dialog, editingText } = get();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.over.width, this.over.height);
    if (!s) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const z = s.view.zoom,
      d = s.live ?? s.state,
      m = viewMatrix(s),
      scr = (p: Point) => apply(m, p);
    if (z >= 10) this.pixelGrid(c, s, v);
    if (d.selection && !s.crop) this.marchingAnts(c, s, d.selection, v);
    const h = hints.current;
    if (h.outline) {
      const p = new Path2D(),
        o = h.outline;
      if (o.kind === "path") {
        o.points.forEach((q, i) => {
          const a = scr(q);
          if (i) p.lineTo(a.x, a.y);
          else p.moveTo(a.x, a.y);
        });
        if (polygon.points.length && this.pointer) p.lineTo(this.pointer.x, this.pointer.y);
      } else {
        const r = transformRect(m, o.rect);
        if (o.kind === "rect")
          p.rect(Math.round(r.x) + 0.5, Math.round(r.y) + 0.5, Math.round(r.w), Math.round(r.h));
        else p.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
      }
      this.twoTone(c, p, [4, 4]);
    }
    if (h.line) {
      const [a, b] = h.line.map(scr),
        p = new Path2D();
      p.moveTo(a.x, a.y);
      p.lineTo(b.x, b.y);
      this.twoTone(c, p);
      for (const q of [a, b]) this.knob(c, q, true);
    }
    c.strokeStyle = ACCENT;
    c.lineWidth = 1;
    if (h.snapX !== undefined) {
      const x = Math.round(scr({ x: h.snapX, y: 0 }).x) + 0.5;
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, v.h);
      c.stroke();
    }
    if (h.snapY !== undefined) {
      const y = Math.round(scr({ x: 0, y: h.snapY }).y) + 0.5;
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(v.w, y);
      c.stroke();
    }
    if (dialog?.type === "filter") return;
    if (s.crop) this.cropFrame(c, cropQuad(s, s.crop), v);
    if (tool === "move" && !d.selection && !editingText) {
      const b = transformBox(s);
      if (b) {
        const p = new Path2D(),
          top = handlePoint(b.quad, [0.5, 0]);
        b.quad.forEach((q, i) => (i ? p.lineTo(q.x, q.y) : p.moveTo(q.x, q.y)));
        p.closePath();
        p.moveTo(top.x, top.y);
        p.lineTo(b.knob.x, b.knob.y);
        this.twoTone(c, p);
        HANDLES.forEach((q) => this.knob(c, handlePoint(b.quad, q)));
        this.knob(c, b.knob, true);
      }
    }
    if (isBrush(tool) && this.pointer && !this.space) {
      const r = (brushes[tool].size * z) / 2,
        p = new Path2D();
      if (r < 2) {
        p.moveTo(this.pointer.x - 5, this.pointer.y);
        p.lineTo(this.pointer.x + 5, this.pointer.y);
        p.moveTo(this.pointer.x, this.pointer.y - 5);
        p.lineTo(this.pointer.x, this.pointer.y + 5);
      } else p.arc(this.pointer.x, this.pointer.y, r, 0, Math.PI * 2);
      this.twoTone(c, p);
      if (tool === "clone" && clone.source) {
        const at = toDoc(s, this.pointer.x, this.pointer.y),
          q = scr(
            clone.offset ? { x: at.x + clone.offset.x, y: at.y + clone.offset.y } : clone.source,
          ),
          x = new Path2D();
        x.moveTo(q.x - 7, q.y);
        x.lineTo(q.x + 7, q.y);
        x.moveTo(q.x, q.y - 7);
        x.lineTo(q.x, q.y + 7);
        this.twoTone(c, x);
      }
    }
  }

  /** Dark under light, so lines show on any picture. */
  private twoTone(c: Ctx, p: Path2D, dash: number[] = []) {
    c.lineWidth = 1;
    c.setLineDash([]);
    c.strokeStyle = "rgba(0,0,0,.75)";
    if (!dash.length) c.lineWidth = 3;
    c.globalAlpha = dash.length ? 1 : 0.45;
    c.stroke(p);
    c.globalAlpha = 1;
    c.lineWidth = 1;
    c.setLineDash(dash);
    c.strokeStyle = "#fff";
    c.stroke(p);
    c.setLineDash([]);
  }
  private knob(c: Ctx, p: Point, round = false) {
    c.beginPath();
    if (round) c.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
    else c.rect(p.x - 4, p.y - 4, 8, 8);
    c.fillStyle = "#fff";
    c.fill();
    c.lineWidth = 1.5;
    c.strokeStyle = ACCENT;
    c.stroke();
  }
  private cropFrame(c: Ctx, q: Point[], v: { w: number; h: number }) {
    const [a, , b] = q,
      w = b.x - a.x,
      h = b.y - a.y;
    c.fillStyle = "rgba(16,16,16,.62)";
    c.beginPath();
    c.rect(0, 0, v.w, v.h);
    c.rect(a.x, a.y, w, h);
    c.fill("evenodd");
    c.strokeStyle = "rgba(255,255,255,.35)";
    c.lineWidth = 1;
    c.beginPath();
    for (const f of [1 / 3, 2 / 3]) {
      c.moveTo(a.x + w * f, a.y);
      c.lineTo(a.x + w * f, b.y);
      c.moveTo(a.x, a.y + h * f);
      c.lineTo(b.x, a.y + h * f);
    }
    c.stroke();
    const p = new Path2D();
    p.rect(a.x, a.y, w, h);
    this.twoTone(c, p);
    HANDLES.forEach((k) => this.knob(c, handlePoint(q, k)));
  }
  private pixelGrid(c: Ctx, s: Session, v: { w: number; h: number }) {
    const { zoom: z, x: ox, y: oy } = s.view,
      r = intersect(
        { x: ox, y: oy, w: s.state.width * z, h: s.state.height * z },
        { x: 0, y: 0, w: v.w, h: v.h },
      );
    c.strokeStyle = "rgba(128,128,128,.35)";
    c.lineWidth = 1;
    c.beginPath();
    for (let x = ox + Math.ceil((r.x - ox) / z) * z; x <= r.x + r.w; x += z) {
      c.moveTo(Math.round(x) + 0.5, r.y);
      c.lineTo(Math.round(x) + 0.5, r.y + r.h);
    }
    for (let y = oy + Math.ceil((r.y - oy) / z) * z; y <= r.y + r.h; y += z) {
      c.moveTo(r.x, Math.round(y) + 0.5);
      c.lineTo(r.x + r.w, Math.round(y) + 0.5);
    }
    c.stroke();
  }

  /** Finds the selection's edge in screen pixels once per view, then animates stripes along it. */
  private marchingAnts(c: Ctx, s: Session, sel: Selection, v: { w: number; h: number }) {
    const w = Math.ceil(v.w),
      h = Math.ceil(v.h),
      key = [s.view.zoom, s.view.x, s.view.y, w, h].join();
    if (this.ants?.sel !== sel || this.ants.key !== key) {
      const canvas = createCanvas(w, h),
        x = ctxOf(canvas, true),
        { zoom, x: ox, y: oy } = s.view,
        edge: number[] = [];
      x.setTransform(zoom, 0, 0, zoom, Math.round(ox), Math.round(oy));
      x.imageSmoothingEnabled = zoom < 1;
      x.drawImage(sel.canvas, 0, 0);
      const a = x.getImageData(0, 0, w, h).data,
        on = (i: number) => a[i * 4 + 3] > 127;
      for (let y = 0; y < h; y++)
        for (let q = 0; q < w; q++) {
          const i = y * w + q;
          if (
            on(i) &&
            (!q ||
              !y ||
              q === w - 1 ||
              y === h - 1 ||
              !on(i - 1) ||
              !on(i + 1) ||
              !on(i - w) ||
              !on(i + w))
          )
            edge.push(i);
        }
      this.ants = { key, sel, canvas, image: new ImageData(w, h), edge: Int32Array.from(edge) };
    }
    const { image, edge, canvas } = this.ants,
      px = new Uint32Array(image.data.buffer),
      t = calm.matches ? 0 : Math.floor(performance.now() / 90);
    for (const i of edge)
      px[i] = (((i % w) + Math.floor(i / w) + t) & 7) < 4 ? 0xffffffff : 0xff000000;
    const x = ctxOf(canvas, true);
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.putImageData(image, 0, 0);
    c.imageSmoothingEnabled = false;
    c.drawImage(canvas, 0, 0);
  }
}

export function Viewport() {
  const host = useRef<HTMLDivElement>(null),
    main = useRef<Canvas>(null),
    over = useRef<Canvas>(null);
  const editing = useEditor((s) => s.editingText),
    tool = useEditor((s) => s.tool),
    id = useEditor((s) => s.activeId),
    placed = useSession((s) => s.placed);

  useEffect(() => {
    if (id && !placed) fitView(1);
  }, [id, placed]);
  useEffect(() => {
    if (tool === "crop") {
      startCrop();
      return () => {
        if (session()?.crop) {
          patchSession({ crop: null, live: null });
        }
      };
    }
    return () => {
      polygon.points = [];
      hints.current = {};
    };
  }, [tool, id]);

  useEffect(() => {
    const el = host.current!,
      painter = new Painter(main.current!, over.current!);
    let drag: Drag | null = null,
      active: number | null = null;
    const offs = [
      onInvalidate((a) => painter.request(a)),
      useEditor.subscribe((s, p) => {
        if (p.editingText && s.editingText !== p.editingText) finishText(p.editingText);
        if (
          s.tool !== p.tool ||
          s.brushes !== p.brushes ||
          s.sessions !== p.sessions ||
          s.dialog !== p.dialog ||
          s.editingText !== p.editingText
        )
          painter.request({ x: 0, y: 0, w: 0, h: 0 });
      }),
    ];
    const local = (e: { clientX: number; clientY: number }): Point => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const docPoint = (e: PointerEvent) => {
      const p = local(e),
        s = session()!;
      return toDoc(s, p.x, p.y);
    };

    const cursor = () => {
      const s = session(),
        { tool: t } = get();
      let c = "crosshair";
      if (painter.space || t === "hand") c = active !== null ? "grabbing" : "grab";
      else if (t === "zoom") c = "zoom-in";
      else if (t === "text") c = "text";
      else if (isBrush(t)) c = "none";
      else if ((t === "move" || t === "crop") && s && painter.pointer) {
        c = t === "move" ? "move" : "crosshair";
        const b = t === "move" ? (s.state.selection ? null : transformBox(s)) : null,
          quad = b?.quad ?? (s.crop && t === "crop" ? cropQuad(s, s.crop) : null);
        const g = quad && hitGrip(quad, b?.knob ?? null, painter.pointer);
        if (g?.type === "rotate") c = "grab";
        else if (g && quad) {
          const mid = handlePoint(quad, [0.5, 0.5]),
            h = handlePoint(quad, g.at),
            a = ((Math.atan2(h.y - mid.y, h.x - mid.x) * 180) / Math.PI + 360) % 180;
          // Side handles pull along the box axis, which wide boxes would hide behind the raw angle.
          const [u, w2] = g.at,
            side = u === 0.5 || w2 === 0.5;
          const flip = (h.x - mid.x) * (h.y - mid.y) >= 0;
          c = side
            ? a < 45 || a > 135
              ? "ew-resize"
              : "ns-resize"
            : flip
              ? "nwse-resize"
              : "nesw-resize";
        }
      }
      if (get().dialog?.type === "filter" && !painter.space) c = "default";
      el.style.cursor = c;
    };

    const down = (e: PointerEvent) => {
      if (
        active !== null ||
        !session() ||
        get().busy ||
        (e.target as HTMLElement).closest("textarea")
      )
        return;
      // preventDefault below keeps focus where it is, so let go of text boxes here.
      (document.activeElement as HTMLElement | null)?.blur();
      if (get().editingText) set({ editingText: null });
      const pan = e.button === 1 || painter.space,
        filtering = get().dialog?.type === "filter";
      if (!pan && e.button !== 0) return;
      e.preventDefault();
      painter.pointer = local(e);
      active = e.pointerId;
      el.setPointerCapture(e.pointerId);
      drag = beginDrag(pan ? "hand" : filtering ? "hand" : get().tool, docPoint(e), e);
      cursor();
    };
    const move = (e: PointerEvent) => {
      painter.pointer = local(e);
      if (drag && e.pointerId === active && session()) {
        const list = isBrush(get().tool) ? (e.getCoalescedEvents?.() ?? []) : [];
        for (const q of list.length ? list : [e])
          drag.move(docPoint(q), q.shiftKey === e.shiftKey ? q : e);
      } else cursor();
      painter.request({ x: 0, y: 0, w: 0, h: 0 });
    };
    const end = (e: PointerEvent) => {
      if (e.pointerId !== active) return;
      const d = drag;
      drag = null;
      active = null;
      if (session()) {
        if (e.type === "pointerup") d?.up(docPoint(e), e);
        else d?.cancel?.();
      }
      cursor();
    };
    const leave = () => {
      painter.pointer = null;
      painter.request({ x: 0, y: 0, w: 0, h: 0 });
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = session();
      if (!s) return;
      const unit = e.deltaMode === 1 ? 32 : 1;
      if (e.ctrlKey || e.metaKey)
        zoomTo(
          s.view.zoom * Math.exp(-Math.max(-120, Math.min(120, e.deltaY * unit)) * 0.0045),
          local(e),
        );
      else if (e.shiftKey && !e.deltaX) panBy(-e.deltaY * unit, 0);
      else panBy(-e.deltaX * unit, -e.deltaY * unit);
    };
    const typing = (t: EventTarget | null) =>
      t instanceof HTMLElement &&
      !!t.closest(
        "input:not([type=range]):not([type=checkbox]), textarea, select, button, [role=menu], dialog",
      );
    const key = (e: KeyboardEvent) => {
      if (e.code === "Space" && !typing(e.target)) {
        painter.space = e.type === "keydown";
        e.preventDefault();
        cursor();
      }
      if (e.type === "keydown" && e.key === "Escape" && drag) {
        drag.cancel?.();
        drag = null;
        e.stopImmediatePropagation();
      }
    };
    const blur = () => {
      painter.space = false;
      cursor();
    };
    const dbl = (e: MouseEvent) => {
      const s = session(),
        { tool } = get();
      if (tool === "lasso" && polygon.points.length) closePolygon();
      else if (s && tool === "move") {
        const r = el.getBoundingClientRect();
        pickLayerAt(s, toDoc(s, e.clientX - r.left, e.clientY - r.top));
      }
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("dblclick", dbl);
    addEventListener("keydown", key, true);
    addEventListener("keyup", key, true);
    addEventListener("blur", blur);
    const resize = new ResizeObserver(() => {
      set({ viewport: { w: el.clientWidth, h: el.clientHeight } });
      painter.request(null);
    });
    resize.observe(el);
    const march = setInterval(() => {
      if (session()?.state.selection && !calm.matches && !document.hidden) painter.drawOverlay();
    }, 90);
    painter.request(null);
    return () => {
      offs.forEach((f) => f());
      clearInterval(march);
      resize.disconnect();
      painter.stop();
      removeEventListener("keydown", key, true);
      removeEventListener("keyup", key, true);
      removeEventListener("blur", blur);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("dblclick", dbl);
    };
  }, []);

  return (
    <div ref={host} className="viewport" data-testid="viewport">
      <canvas ref={main} role="img" aria-label="Your image" />
      {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: a canvas without tabindex takes no focus. */}
      <canvas ref={over} aria-hidden="true" />
      {editing && <TextEditor key={editing} id={editing} />}
    </div>
  );
}

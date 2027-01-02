import { useEffect, useRef, useState } from "react";
import {
  apply,
  type Box,
  bend,
  bounds,
  boundsOf,
  invert,
  mul,
  overlaps,
  poseMatrix,
  scaleOf,
} from "../core/geom";
import { makeArea, makeStroke } from "../core/make";
import { indexAt } from "../core/timeline";
import { viewAt } from "../core/tween";
import type { Matrix, Paint, Point, Shape } from "../core/types";
import { media } from "../engine/media";
import { cameraMatrix, type Live, Painter, pathOf, ruleOf } from "../engine/render";
import {
  addShapes,
  changePose,
  changeShapes,
  chosenShapes,
  eraseWith,
  fillAt,
  importFiles,
  onPaper,
  poseNow,
  readyToDraw,
  transformChosen,
} from "../state/actions";
import { endGesture, get, layerOf, type State, set, type Tool, useStore } from "../state/store";
import { IconButton, type IconName } from "./controls";
import {
  cursorOf,
  dragPose,
  dragShapes,
  type Gizmo,
  type Handle,
  hitGizmo,
  paintGizmo,
} from "./gizmo";
import { forceOf, inkPoints, type Sample, Steady } from "./pen";
import { fit, panBy, space, useView, viewMatrix, zoomBy } from "./view";

export const TOOLS: [Tool, string, string, IconName][] = [
  ["select", "Select shapes", "V", "select"],
  ["pose", "Move the whole drawing", "M", "pose"],
  ["brush", "Brush", "B", "brush"],
  ["eraser", "Eraser", "E", "eraser"],
  ["fill", "Fill", "G", "fill"],
  ["bend", "Bend lines", "W", "bend"],
  ["line", "Line", "L", "line"],
  ["rect", "Rectangle", "R", "rect"],
  ["ellipse", "Ellipse", "C", "ellipse"],
  ["pick", "Pick a color", "I", "pick"],
  ["hand", "Move the view", "H", "hand"],
];

const probe = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
/** The topmost shape under a point. `slack` makes thin lines easier to hit. */
function hitShape(shapes: readonly Shape[], x: number, y: number, slack: number) {
  probe.lineWidth = slack * 2;
  return shapes.findLast((s) => {
    const path = pathOf(s);
    return (
      probe.isPointInPath(path, x, y, ruleOf(s)) ||
      (s.kind === "stroke" && probe.isPointInStroke(path, x, y))
    );
  });
}

/** The color at a point on the stage, looking at every visible layer from the top. */
function pickAt(s: State, x: number, y: number): Paint | null {
  for (const layer of s.project.layers) {
    if (!layer.visible) continue;
    const v = viewAt(s.project, layer, s.frame);
    const at = apply(invert(poseMatrix(v.pose)), x, y);
    const hit = hitShape(
      (v.drawing?.shapes ?? []).filter((o) => o.kind !== "picture"),
      ...at,
      1,
    );
    if (hit && hit.kind !== "picture") return hit.paint;
  }
  return null;
}

/** What the handles are around right now, if anything. */
function gizmoOf(s: State): Gizmo | null {
  const view = viewMatrix();
  if (s.playing || s.lookThrough) return null;
  if (s.tool === "select" && s.shapes.length) {
    const box = boundsOf(chosenShapes(s));
    return box && { box, m: mul(view, onPaper(s).m), pivot: null };
  }
  if (s.tool !== "pose") return null;
  const p = s.project;
  if (p.camera?.id === s.active)
    return p.camera.cells.length
      ? {
          box: [0, 0, p.width, p.height],
          m: mul(view, cameraMatrix(p, p.camera, s.frame)),
          pivot: null,
        }
      : null;
  const layer = layerOf(p, s.active);
  if (!layer || layer.locked || !layer.visible) return null;
  const pose = poseNow(s);
  const box = boundsOf(viewAt(p, layer, s.frame, false).drawing?.shapes ?? []);
  return pose && box && { box, m: mul(view, poseMatrix(pose)), pivot: [pose.px, pose.py] };
}

interface Drag {
  move: (e: PointerEvent, x: number, y: number) => void;
  up?: () => void;
}

/** Everything that changes with the pointer and does not need React. */
const hand = {
  live: null as Live | null,
  marquee: null as Box | null,
  at: null as Point | null,
};
let redraw = () => {};

export function Stage() {
  const box = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const [drop, setDrop] = useState(false);
  const tool = useStore((s) => s.tool);

  useEffect(() => {
    const painter = new Painter(media);
    const a = picture.current?.getContext("2d");
    const b = over.current?.getContext("2d");
    const el = box.current;
    if (!a || !b || !el) return;
    let raf = 0;
    const paint = () => {
      raf = 0;
      const dpr = window.devicePixelRatio || 1;
      paintStage(a, painter, dpr, getComputedStyle(el).backgroundColor);
      paintOverlay(b, dpr);
    };
    redraw = () => {
      raf ||= requestAnimationFrame(paint);
    };
    const size = new ResizeObserver(() => {
      const dpr = window.devicePixelRatio || 1;
      const { clientWidth: width, clientHeight: height } = el;
      if (!width || !height) return;
      for (const c of [a.canvas, b.canvas]) {
        c.width = Math.round(width * dpr);
        c.height = Math.round(height * dpr);
      }
      useView.setState({ width, height });
      if (useView.getState().fitted) fit();
      redraw();
    });
    size.observe(el);
    const offs = [
      useStore.subscribe((s, old) => {
        const p = s.project;
        if (p.width !== old.project.width || p.height !== old.project.height) fit();
        redraw();
      }),
      useView.subscribe(() => redraw()),
    ];
    const theme = new MutationObserver(() => redraw());
    theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    // React listens to the wheel passively, and then the page would zoom too.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const unit = e.deltaMode ? 30 : 1;
      if (e.ctrlKey || e.metaKey)
        zoomBy(Math.exp(-e.deltaY * unit * 0.0035), e.clientX - r.left, e.clientY - r.top);
      else if (e.shiftKey && !e.deltaX) panBy(-e.deltaY * unit, 0);
      else panBy(-e.deltaX * unit, -e.deltaY * unit);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    redraw();
    return () => {
      cancelAnimationFrame(raf);
      size.disconnect();
      theme.disconnect();
      for (const off of offs) off();
      el.removeEventListener("wheel", wheel);
    };
  }, []);

  const place = (e: { clientX: number; clientY: number }): Point => {
    const r = over.current?.getBoundingClientRect();
    return [e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0)];
  };

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (drag.current || e.button === 2) return;
    const [x, y] = place(e);
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    (document.activeElement as HTMLElement | null)?.blur?.();
    drag.current = begin(e.nativeEvent, x, y);
    redraw();
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const [x, y] = place(e);
    hand.at = [x, y];
    if (drag.current) {
      const all = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const one of all.length ? all : [e.nativeEvent]) drag.current.move(one, ...place(one));
    } else {
      const g = gizmoOf(get());
      e.currentTarget.style.cursor = space.held
        ? "grab"
        : g
          ? cursorOf(hitGizmo(g, x, y, e.altKey), g)
          : "";
    }
    redraw();
  };
  const up = () => {
    drag.current?.up?.();
    drag.current = null;
    hand.live = null;
    hand.marquee = null;
    endGesture();
    redraw();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Takes files dropped from the desktop.
    <div
      className={`stage${drop ? " drop" : ""}`}
      ref={box}
      onDragOver={(e) => {
        e.preventDefault();
        setDrop(true);
      }}
      onDragLeave={() => setDrop(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrop(false);
        void importFiles([...e.dataTransfer.files].map((f) => ({ name: f.name, blob: f })));
      }}
    >
      <canvas ref={picture} />
      <canvas
        ref={over}
        className={`over ${tool}`}
        aria-label="Stage"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={() => {
          hand.at = null;
          redraw();
        }}
        onContextMenu={(e) => e.preventDefault()}
      />
      <ViewBar />
    </div>
  );
}

/* ---- Pointer ---- */

function begin(e: PointerEvent, x: number, y: number): Drag | null {
  const s = get();
  if (s.playing) set({ playing: false });
  const view = viewMatrix();
  const toStage = invert(view);
  const stage = (px: number, py: number) => apply(toStage, px, py);

  if (e.button === 1 || space.held || s.tool === "hand") {
    let [lx, ly] = [x, y];
    return {
      move: (_e, nx, ny) => {
        space.used = true;
        panBy(nx - lx, ny - ly);
        [lx, ly] = [nx, ny];
      },
    };
  }
  if (s.lookThrough) set({ lookThrough: false });
  const at = stage(x, y);
  const drawing = ["brush", "fill", "line", "rect", "ellipse"].includes(s.tool);
  if (s.tool === "pick" || (e.altKey && drawing)) {
    const pick = (px: number, py: number) => {
      const paint = pickAt(get(), ...stage(px, py));
      if (paint) set({ paint });
    };
    pick(x, y);
    return { move: (_e, px, py) => pick(px, py) };
  }
  if (s.tool === "select") return beginSelect(e, x, y, view);
  if (s.tool === "pose") return beginPose(x, y, at, stage, e.altKey);

  if (!readyToDraw()) return null;
  const back = invert(mul(view, onPaper().m));
  const paper = (px: number, py: number) => apply(back, px, py);
  const scale = scaleOf(back);

  if (s.tool === "fill") {
    fillAt(...at);
    return null;
  }
  if (s.tool === "bend") {
    const from = paper(x, y);
    const before = onPaper().drawing?.shapes ?? [];
    return {
      move: (_e, px, py) => {
        const to = paper(px, py);
        changeShapes(
          () =>
            before.map((o) =>
              bend(
                o,
                ...from,
                to[0] - from[0],
                to[1] - from[1],
                get().bend * scaleOf(onPaper().m) ** -1,
              ),
            ),
          "bend",
        );
      },
    };
  }
  // A pen's own eraser end works with any drawing tool.
  if (s.tool === "eraser" || (e.pointerType === "pen" && (e.buttons & 32) !== 0))
    return beginInk(e, x, y, paper, scale, true);
  if (s.tool === "brush") return beginInk(e, x, y, paper, scale, false);
  return beginForm(paper(x, y), paper);
}

/** Brush and eraser. */
function beginInk(
  e: PointerEvent,
  x: number,
  y: number,
  paper: (x: number, y: number) => Point,
  scale: number,
  rub: boolean,
): Drag {
  const s = get();
  const { brush } = s;
  // Sizes are in stage pixels, whatever the pose of the drawing underneath.
  const size = (rub ? s.eraser : brush.size) * scale * useView.getState().zoom;
  const steady = new Steady(rub ? 0 : brush.smooth);
  const samples: Sample[] = [];
  let last: Sample | null = null;
  const add = (ev: PointerEvent, px: number, py: number) => {
    const [sx, sy] = paper(px, py);
    last = { x: sx, y: sy, force: rub ? 1 : forceOf(ev, brush.pressure) };
    samples.push(steady.next(last));
  };
  const show = () => {
    const pts = inkPoints(samples, size, rub ? 0 : brush.taper, Math.min(0.5, 0.3 * scale));
    const stroke = makeStroke(pts, rub ? "#000000" : s.paint);
    hand.live = { shapes: [stroke], mode: rub ? "erase" : brush.behind ? "behind" : "over" };
    return stroke;
  };
  add(e, x, y);
  show();
  return {
    move: (ev, px, py) => {
      add(ev, px, py);
      show();
    },
    up: () => {
      // The line trails the pen, so let it catch up.
      if (last) for (let i = 0; i < brush.smooth * 12 && !rub; i++) samples.push(steady.next(last));
      const stroke = show();
      if (rub) eraseWith(stroke);
      else addShapes([stroke], brush.behind);
    },
  };
}

/** Lines, rectangles and ellipses. Shift keeps them even, Alt draws from the middle. */
function beginForm(from: Point, paper: (x: number, y: number) => Point): Drag {
  const s = get();
  const size = s.lineSize;
  const mode = s.brush.behind ? "behind" : "over";
  return {
    move: (e, px, py) => {
      let [dx, dy] = paper(px, py).map((v, i) => v - from[i]);
      if (s.tool === "line" && e.shiftKey) {
        const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
        const d = Math.hypot(dx, dy);
        [dx, dy] = [Math.cos(a) * d, Math.sin(a) * d];
      } else if (e.shiftKey) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        [dx, dy] = [Math.sign(dx) * d || d, Math.sign(dy) * d || d];
      }
      const [x0, y0] = e.altKey ? [from[0] - dx, from[1] - dy] : from;
      const [x1, y1] = [from[0] + dx, from[1] + dy];
      if (Math.hypot(x1 - x0, y1 - y0) < 1) {
        hand.live = null;
        return;
      }
      let outline: Point[] = [
        [x0, y0],
        [x1, y1],
      ];
      if (s.tool === "rect")
        outline = [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
          [x0, y0],
        ];
      if (s.tool === "ellipse")
        outline = Array.from({ length: 49 }, (_, i) => {
          const a = ((i % 48) / 48) * Math.PI * 2;
          return [
            (x0 + x1) / 2 + (Math.cos(a) * (x1 - x0)) / 2,
            (y0 + y1) / 2 + (Math.sin(a) * (y1 - y0)) / 2,
          ];
        });
      const shapes: Shape[] = [];
      if (s.tool !== "line" && s.shapeFill)
        shapes.push(makeArea([outline.slice(0, -1).flat()], s.paint));
      // With both on, the line is in ink, or it would vanish into its own filling.
      const ink = shapes.length && s.shapeLine ? "#26222b" : s.paint;
      if (s.tool === "line" || s.shapeLine || !s.shapeFill)
        shapes.push(
          makeStroke(
            outline.flatMap(([ox, oy]) => [ox, oy, size]),
            ink,
            s.tool !== "ellipse",
          ),
        );
      hand.live = { shapes, mode };
    },
    up: () => {
      if (hand.live) addShapes(hand.live.shapes, mode === "behind");
    },
  };
}

function beginSelect(e: PointerEvent, x: number, y: number, view: Matrix): Drag | null {
  const s = get();
  const g = gizmoOf(s);
  const handle = g && hitGizmo(g, x, y);
  const spotOn = () => apply(invert(mul(view, onPaper().m)), x, y);
  const slack = 5 / useView.getState().zoom;

  const transform = (h: Handle): Drag | null => {
    const shapes = chosenShapes();
    const box = boundsOf(shapes);
    if (!box || !readyToDraw()) return null;
    const back = invert(mul(view, onPaper().m));
    const from = apply(back, x, y);
    let moved = false;
    return {
      move: (ev, px, py) => {
        if (!moved && Math.hypot(px - x, py - y) < 3) return;
        moved = true;
        transformChosen(shapes, dragShapes(h, box, from, apply(back, px, py), ev.shiftKey), "drag");
      },
    };
  };
  if (handle && handle !== "move") return transform(handle);

  const hit = hitShape(onPaper().drawing?.shapes ?? [], ...spotOn(), slack);
  if (hit) {
    const on = s.shapes.includes(hit.id);
    if (e.shiftKey) {
      set({ shapes: on ? s.shapes.filter((id) => id !== hit.id) : [...s.shapes, hit.id] });
      return null;
    }
    if (!on) set({ shapes: [hit.id] });
    return transform("move");
  }
  if (handle === "move") return transform("move");
  // Nothing here on this layer, so look at the others.
  for (const layer of s.project.layers) {
    if (layer.id === s.active || !layer.visible || layer.locked) continue;
    const v = viewAt(s.project, layer, s.frame);
    if (v.t > 0) continue;
    const at = apply(invert(mul(view, poseMatrix(v.pose))), x, y);
    const other = hitShape(v.drawing?.shapes ?? [], ...at, slack);
    if (!other) continue;
    set({ active: layer.id, cells: [], shapes: [other.id] });
    return transform("move");
  }
  if (!e.shiftKey) set({ shapes: [] });
  const kept = get().shapes;
  const back = invert(mul(view, onPaper().m));
  return {
    move: (_e, px, py) => {
      hand.marquee = [Math.min(x, px), Math.min(y, py), Math.max(x, px), Math.max(y, py)];
      const corners = [
        apply(back, x, y),
        apply(back, px, py),
        apply(back, x, py),
        apply(back, px, y),
      ];
      const xs = corners.map((c) => c[0]);
      const ys = corners.map((c) => c[1]);
      const area: Box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      const inside = (onPaper().drawing?.shapes ?? [])
        .filter((o) => {
          const b = bounds(o);
          // Big backgrounds only count when all of them is inside, lines when any part is.
          return o.kind === "stroke"
            ? overlaps(b, area)
            : b[0] >= area[0] && b[1] >= area[1] && b[2] <= area[2] && b[3] <= area[3];
        })
        .map((o) => o.id);
      set({ shapes: [...new Set([...kept, ...inside])] });
    },
  };
}

function beginPose(
  x: number,
  y: number,
  from: Point,
  stage: (x: number, y: number) => Point,
  alt: boolean,
): Drag | null {
  const s = get();
  const g = gizmoOf(s);
  const start = poseNow(s);
  const camera = s.project.camera?.id === s.active;
  if (!g || !start) return null;
  const h = hitGizmo(g, x, y, alt) ?? "move";
  let moved = false;
  return {
    move: (e, px, py) => {
      if (!moved && Math.hypot(px - x, py - y) < 3) return;
      moved = true;
      changePose(() => dragPose(h, g.box, start, from, stage(px, py), e.shiftKey, camera), "pose");
    },
  };
}

/* ---- Painting ---- */

function paintStage(ctx: CanvasRenderingContext2D, painter: Painter, dpr: number, desk: string) {
  const s = get();
  const p = s.project;
  const m = mul([dpr, 0, 0, dpr, 0, 0], viewMatrix());
  const { width, height } = ctx.canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const sheet = new Path2D();
  sheet.rect(0, 0, p.width, p.height);

  // The sheet lies on pegs, like paper on an animator's desk.
  ctx.setTransform(...m);
  const u = p.height * 0.045;
  ctx.fillStyle = "rgb(128 128 140 / 0.28)";
  ctx.beginPath();
  ctx.roundRect(0, p.height, p.width, u * 1.9, [0, 0, u * 0.4, u * 0.4]);
  ctx.fill();
  ctx.fillStyle = desk;
  ctx.beginPath();
  ctx.arc(p.width / 2, p.height + u, u * 0.34, 0, Math.PI * 2);
  for (const side of [-1, 1])
    ctx.roundRect(
      p.width / 2 + side * u * 6 - u * 0.75,
      p.height + u * 0.72,
      u * 1.5,
      u * 0.56,
      u * 0.15,
    );
  ctx.fill();
  ctx.fillStyle = p.background;
  ctx.fill(sheet);

  ctx.save();
  if (s.playing || s.lookThrough) {
    ctx.clip(sheet);
    painter.frame(ctx, p, s.frame, m);
  } else {
    painter.editing(ctx, p, s.frame, m, s.active, s.onion, hand.live);
    // Anything past the edge of the sheet will not be in the picture, so it is dimmed.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const outside = new Path2D();
    outside.rect(0, 0, width, height);
    outside.addPath(sheet, new DOMMatrix([...m]));
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = desk;
    if (spills(s)) ctx.fill(outside, "evenodd");
  }
  ctx.restore();
}

/** Dimming also dims the pegs, so it is only done when there is something out there. */
function spills(s: State): boolean {
  if (hand.live) return true;
  const p = s.project;
  return p.layers.some((l) => {
    const v = viewAt(p, l, s.frame, false);
    const b = l.visible && v.drawing && boundsOf(v.drawing.shapes);
    if (!b) return false;
    const m = poseMatrix(v.pose);
    return [
      [b[0], b[1]],
      [b[2], b[1]],
      [b[2], b[3]],
      [b[0], b[3]],
    ].some(([x, y]) => {
      const q = apply(m, x, y);
      return q[0] < 0 || q[1] < 0 || q[0] > p.width || q[1] > p.height;
    });
  });
}

const MINT = "#35b48d";

function paintOverlay(ctx: CanvasRenderingContext2D, dpr: number) {
  const s = get();
  const p = s.project;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (s.playing) return;
  const view = viewMatrix();

  if (p.camera?.on && !s.lookThrough && p.camera.cells.length) {
    const m = mul(view, cameraMatrix(p, p.camera, s.frame));
    ctx.beginPath();
    for (const [x, y] of [
      [0, 0],
      [p.width, 0],
      [p.width, p.height],
      [0, p.height],
    ])
      ctx.lineTo(...apply(m, x, y));
    ctx.closePath();
    ctx.setLineDash([7, 5]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#e4563f";
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (s.tool === "pose") paintPath(ctx, s, view);
  const g = gizmoOf(s);
  if (g) paintGizmo(ctx, g, MINT);

  if (hand.marquee) {
    const [x0, y0, x1, y1] = hand.marquee;
    ctx.fillStyle = "rgb(53 180 141 / 0.14)";
    ctx.strokeStyle = MINT;
    ctx.lineWidth = 1;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  }

  const reach =
    s.tool === "brush"
      ? s.brush.size / 2
      : s.tool === "eraser"
        ? s.eraser / 2
        : s.tool === "bend"
          ? s.bend
          : 0;
  if (reach && hand.at && !space.held) {
    const r = Math.max(1.5, reach * useView.getState().zoom);
    // Two rings, so that one of them shows on any color.
    for (const [d, color] of [
      [0.75, "#000a"],
      [-0.5, "#fffc"],
    ] as const) {
      ctx.beginPath();
      ctx.arc(...hand.at, Math.max(0.5, r + d), 0, Math.PI * 2);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  }
}

/** The way a moving drawing takes, with a dot for every frame. */
function paintPath(ctx: CanvasRenderingContext2D, s: State, view: Matrix) {
  const p = s.project;
  const t = layerOf(p, s.active);
  if (!t) return;
  const i = indexAt(t, s.frame);
  let a = i;
  while (a > 0 && t.cells[a - 1].tween) a--;
  let b = i;
  while (b >= 0 && t.cells[b]?.tween && t.cells[b + 1]) b++;
  if (a < 0 || a === b) return;
  const dots: Point[] = [];
  for (let f = t.cells[a].at; f <= t.cells[b].at; f++) {
    const q = viewAt(p, t, f, false).pose;
    dots.push(apply(view, q.px + q.x, q.py + q.y));
  }
  ctx.strokeStyle = MINT;
  ctx.fillStyle = MINT;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (const d of dots) ctx.lineTo(...d);
  ctx.stroke();
  for (const d of dots) {
    ctx.beginPath();
    ctx.arc(...d, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

/* ---- View buttons ---- */

function ViewBar() {
  const zoom = useView((v) => v.zoom);
  const mirror = useView((v) => v.mirror);
  const camera = useStore((s) => !!s.project.camera?.on);
  const through = useStore((s) => s.lookThrough);
  const turn = (by: number) => useView.setState((v) => ({ turn: (v.turn + by) % 360 }));
  return (
    <div className="viewbar">
      <IconButton icon="minus" label="Zoom out" onClick={() => zoomBy(1 / 1.25)} />
      <button type="button" className="fit" title="Fit the stage (0)" onClick={fit}>
        {Math.round(zoom * 100)}%
      </button>
      <IconButton icon="plus" label="Zoom in" onClick={() => zoomBy(1.25)} />
      <i />
      <IconButton icon="turnLeft" label="Turn the paper left" onClick={() => turn(-15)} />
      <IconButton icon="turnRight" label="Turn the paper right" onClick={() => turn(15)} />
      <IconButton
        icon="mirror"
        label="Mirror the view to check a drawing"
        on={mirror}
        onClick={() => useView.setState({ mirror: !mirror })}
      />
      {camera && (
        <IconButton
          icon="camera"
          label="Look through the camera"
          on={through}
          onClick={() => set({ lookThrough: !through })}
        />
      )}
    </div>
  );
}

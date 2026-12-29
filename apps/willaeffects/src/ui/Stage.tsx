import {
  type PointerEvent as RPointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { findProp, reader, sampleKeys } from "../engine/anim";
import { apply, invert, type Mat, type Pt } from "../engine/matrix";
import { media } from "../engine/media";
import {
  ellipsePath,
  fromPoints,
  type PathPoint,
  pathBounds,
  polygonPath,
  rectPath,
  toPoints,
} from "../engine/path";
import {
  evalCtx,
  hitTest,
  isVisual,
  layerBounds,
  layerReader,
  parentMatrix,
  Renderer,
  type RenderOptions,
  worldMatrix,
} from "../engine/render";
import type { Layer, Project, Scene } from "../engine/types";
import {
  addKind,
  addMask,
  importFiles,
  movePivot,
  patchLayers,
  setProp,
  writeProp,
} from "../state/actions";
import { message } from "../state/document";
import { activeScene, edit, get, notify, select, set, type Tool, useStore } from "../state/store";
import { IconButton, type IconName, Select, startDrag } from "./controls";

export const renderer = new Renderer(media);

const TOOLS: [Tool, IconName, string, string][] = [
  ["select", "select", "Select and move", "V"],
  ["hand", "hand", "Pan the view", "H"],
  ["pivot", "pivot", "Move the pivot", "Y"],
  ["rect", "rect", "Rectangle", "R"],
  ["ellipse", "ellipse", "Ellipse", "E"],
  ["polygon", "polygon", "Polygon", "G"],
  ["star", "star", "Star", "S"],
  ["pen", "pen", "Pen", "P"],
  ["text", "text", "Text", "T"],
];
export const TOOL_KEYS = Object.fromEntries(TOOLS.map(([t, , , k]) => [k.toLowerCase(), t]));
const DRAWS: Tool[] = ["rect", "ellipse", "polygon", "star", "pen"];

interface View {
  zoom: number;
  x: number;
  y: number;
}
const toLocal = (m: Mat, p: Pt): Pt | null => {
  const i = invert(m);
  return i && apply(i, p);
};

/** Rendered frames kept for smooth looping. Emptied as soon as the picture would differ. */
class FrameCache {
  private frames = new Map<number, ImageBitmap>();
  private stamp: unknown[] = [];
  private generation = 0;
  check(...stamp: unknown[]) {
    if (stamp.length === this.stamp.length && stamp.every((v, i) => v === this.stamp[i])) return;
    this.clear();
    this.stamp = stamp;
  }
  clear() {
    this.generation++;
    for (const f of this.frames.values()) f.close();
    this.frames.clear();
  }
  get(f: number) {
    return this.frames.get(f);
  }
  add(f: number, canvas: HTMLCanvasElement) {
    if ((this.frames.size + 1) * canvas.width * canvas.height * 4 > 600e6) return;
    const g = this.generation;
    void createImageBitmap(canvas).then(
      (b) => {
        if (g === this.generation && !this.frames.has(f)) this.frames.set(f, b);
        else b.close();
      },
      () => {},
    );
  }
}
const cache = new FrameCache();

export function Stage() {
  const {
    project,
    frame,
    playing,
    selection,
    tool,
    guides,
    motionPaths,
    quality,
    redraw,
    activeMask,
    drawAs,
  } = useStore();
  const scene = activeScene(project);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<Pt>([0, 0]);
  const [view, setView] = useState<View>({ zoom: 0.5, x: 0, y: 0 });
  const [fit, setFit] = useState(true);
  const [space, setSpace] = useState(false);
  const [draft, setDraft] = useState<{ tool: Tool; a: Pt; b: Pt } | null>(null);
  const [pen, setPen] = useState<PathPoint[]>([]);
  const [snap, setSnap] = useState<{ x: boolean; y: boolean }>({ x: false, y: false });
  const complained = useRef("");

  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize([el.clientWidth, el.clientHeight]));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitView = (): View => {
    const zoom = Math.max(
      0.02,
      Math.min((size[0] - 56) / scene.width, (size[1] - 56) / scene.height),
    );
    return { zoom, x: (size[0] - scene.width * zoom) / 2, y: (size[1] - scene.height * zoom) / 2 };
  };
  const v = fit ? fitView() : view;

  /* ---- drawing the frame ---- */
  const scale = Math.max(0.05, Math.min(1, v.zoom * window.devicePixelRatio) * quality);
  useEffect(() => {
    if (!size[0]) return;
    let live = true;
    const opts: RenderOptions = { scale, blurSamples: playing ? 4 : 8 };
    const draw = () => {
      try {
        renderer.render(canvas.current!, project, scene, frame, opts);
        complained.current = "";
      } catch (e) {
        if (complained.current !== message(e)) {
          complained.current = message(e);
          notify(`This frame could not be drawn. ${message(e)}`, true);
        }
      }
    };
    if (renderer.hasVideo(project, scene)) {
      if (playing) {
        renderer.follow(project, scene, frame);
        draw();
      } else
        void renderer.prepare(project, scene, frame).then(() => {
          if (live) draw();
        });
    } else {
      cache.check(project, scale, redraw);
      const hit = playing ? cache.get(frame) : undefined;
      if (hit) {
        const ctx = canvas.current!.getContext("2d")!;
        ctx.globalCompositeOperation = "copy";
        ctx.drawImage(hit, 0, 0);
        ctx.globalCompositeOperation = "source-over";
      } else {
        draw();
        if (playing) cache.add(frame, canvas.current!);
      }
    }
    return () => {
      live = false;
    };
  }, [project, scene, frame, scale, playing, redraw, !size[0]]);
  useEffect(() => {
    if (!playing) renderer.pauseVideos();
  }, [playing]);
  useEffect(() => {
    const bump = () => set((s) => ({ redraw: s.redraw + 1 }));
    document.fonts.addEventListener("loadingdone", bump);
    return () => document.fonts.removeEventListener("loadingdone", bump);
  }, []);

  /* ---- view ---- */
  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = box.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const toScene = (e: { clientX: number; clientY: number }): Pt => {
    const [x, y] = local(e);
    return [(x - v.x) / v.zoom, (y - v.y) / v.zoom];
  };
  const toScreen = (p: Pt): Pt => [p[0] * v.zoom + v.x, p[1] * v.zoom + v.y];

  const zoomAt = (factor: number, at: Pt) => {
    const zoom = Math.min(16, Math.max(0.02, v.zoom * factor));
    setFit(false);
    setView({
      zoom,
      x: at[0] - ((at[0] - v.x) * zoom) / v.zoom,
      y: at[1] - ((at[1] - v.y) * zoom) / v.zoom,
    });
  };
  const wheel = useRef<(e: WheelEvent) => void>(() => {});
  wheel.current = (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.004), local(e));
    else {
      setFit(false);
      setView({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY });
    }
  };
  useEffect(() => {
    const el = box.current!;
    const onWheel = (e: WheelEvent) => wheel.current(e);
    el.addEventListener("wheel", onWheel, { passive: false });
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" && el.matches(":hover")) setSpace(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpace(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      el.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  /* ---- pen ---- */
  const finishPen = (points: PathPoint[], closed: boolean) => {
    setPen([]);
    if (points.length < 2) return;
    commitPath(fromPoints(points, closed), closed);
  };
  const commitPath = (path: number[], closed: boolean) => {
    if (drawAs === "mask" && maskTarget) {
      const inv = invert(worldMatrix(scene, maskTarget, frame));
      if (inv) addMask(maskTarget.id, mapPath(path, inv, true));
    } else {
      const [x, y, w, h] = pathBounds(path);
      const c: Pt = [x + w / 2, y + h / 2];
      addKind(
        "shape",
        {
          path: mapPath(path, [1, 0, 0, 1, -c[0], -c[1]]),
          position: c,
          ...(closed ? {} : { strokeWidth: 10 }),
        },
        { shape: "path", fillMode: closed ? "solid" : "none" },
        "Path",
      );
    }
    set({ tool: "select" });
  };
  const penKeys = useRef<(e: KeyboardEvent) => void>(() => {});
  penKeys.current = (e) => {
    if (!pen.length) return;
    if (e.key === "Enter" || e.key === "Escape") {
      e.stopPropagation();
      finishPen(pen, false);
    }
    if (e.key === "Backspace") {
      e.stopPropagation();
      e.preventDefault();
      setPen(pen.slice(0, -1));
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => penKeys.current(e);
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, []);
  useEffect(() => {
    if (tool !== "pen") setPen([]);
  }, [tool]);

  /* ---- pointer ---- */
  const chosen = scene.layers.filter((l) => selection.includes(l.id));
  const single = chosen.length === 1 ? chosen[0] : null;
  const maskTarget = single && isVisual(single) && !single.locked ? single : null;

  const pan = (e: RPointerEvent) => {
    setFit(false);
    setView(v);
    startDrag(e, (_e, dx, dy) => setView({ ...v, x: v.x + dx, y: v.y + dy }));
  };

  const onPointerDown = (e: RPointerEvent) => {
    if (e.button === 1 || space || tool === "hand") return pan(e);
    if (e.button) return;
    (document.activeElement as HTMLElement | null)?.blur();
    const p = toScene(e);
    if (tool === "select" || tool === "pivot") {
      const hit = hitTest(project, scene, frame, p, toLocal);
      if (!hit) {
        if (!e.shiftKey) select([]);
        return;
      }
      if (e.shiftKey) return select([hit.id], true);
      if (!selection.includes(hit.id)) select([hit.id]);
      if (tool === "select") dragLayers(e);
      return;
    }
    if (tool === "text") {
      addKind("text", { position: [Math.round(p[0]), Math.round(p[1])], text: "Your text" });
      set({ tool: "select" });
      requestAnimationFrame(() => {
        const field = document.querySelector<HTMLTextAreaElement>('[data-prop="text"] textarea');
        field?.focus();
        field?.select();
      });
      return;
    }
    if (tool === "pen") {
      if (pen.length > 1 && Math.hypot(...sub(toScreen([pen[0].x, pen[0].y]), local(e))) < 9)
        return finishPen(pen, true);
      const points = [...pen, { x: p[0], y: p[1], ix: 0, iy: 0, ox: 0, oy: 0 }];
      setPen(points);
      startDrag(e, (ev) => {
        const q = toScene(ev);
        const o = sub(q, p);
        setPen([
          ...points.slice(0, -1),
          { x: p[0], y: p[1], ix: -o[0], iy: -o[1], ox: o[0], oy: o[1] },
        ]);
      });
      return;
    }
    // Drag out a shape.
    const corner = (ev: PointerEvent): Pt => {
      const q = toScene(ev);
      if (!ev.shiftKey) return q;
      const d = Math.max(Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1]));
      return [p[0] + d * Math.sign(q[0] - p[0] || 1), p[1] + d * Math.sign(q[1] - p[1] || 1)];
    };
    startDrag(
      e,
      (ev) => setDraft({ tool, a: p, b: corner(ev) }),
      (ev, moved) => {
        setDraft(null);
        const q = moved ? corner(ev) : ([p[0] + 300, p[1] + 300] as Pt);
        const mid: Pt = moved ? [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] : p;
        const c: Pt = [Math.round(mid[0]), Math.round(mid[1])];
        const s: Pt = [
          Math.max(2, Math.round(Math.abs(q[0] - p[0]))),
          Math.max(2, Math.round(Math.abs(q[1] - p[1]))),
        ];
        const names: Record<string, string> = {
          rect: "Rectangle",
          ellipse: "Ellipse",
          polygon: "Polygon",
          star: "Star",
        };
        if (drawAs === "mask" && maskTarget) {
          const inv = invert(worldMatrix(scene, maskTarget, frame));
          if (inv) addMask(maskTarget.id, mapPath(shapeOutline(tool, s, c), inv, true));
        } else addKind("shape", { size: s, position: c }, { shape: tool }, names[tool]);
        set({ tool: "select" });
      },
    );
  };

  const dragLayers = (e: RPointerEvent) => {
    const { selection: ids } = get();
    const all = new Set(ids);
    // A follower already moves with its parent.
    const movers = scene.layers
      .filter(
        (l) =>
          all.has(l.id) && !l.locked && l.props.position && !(l.parentId && all.has(l.parentId)),
      )
      .map((l) => ({
        id: l.id,
        from: layerReader(scene, l, frame).vec("position"),
        inv: invert(parentMatrix(scene, l, frame)),
        world: apply(parentMatrix(scene, l, frame), layerReader(scene, l, frame).vec("position")),
      }));
    if (!movers.length) return;
    startDrag(
      e,
      (ev, dx, dy) => {
        let mx = dx / v.zoom;
        let my = dy / v.zoom;
        if (ev.shiftKey) {
          if (Math.abs(mx) > Math.abs(my)) my = 0;
          else mx = 0;
        }
        const near = 7 / v.zoom;
        const lead = movers[0].world;
        const sx = !ev.ctrlKey && Math.abs(lead[0] + mx - scene.width / 2) < near;
        const sy = !ev.ctrlKey && Math.abs(lead[1] + my - scene.height / 2) < near;
        if (sx) mx = scene.width / 2 - lead[0];
        if (sy) my = scene.height / 2 - lead[1];
        setSnap({ x: sx, y: sy });
        edit((_p, s) => {
          for (const m of movers) {
            const l = s.layers.find((x) => x.id === m.id);
            if (!l || !m.inv) continue;
            writeProp(
              l,
              "position",
              [
                round(m.from[0] + m.inv[0] * mx + m.inv[2] * my),
                round(m.from[1] + m.inv[1] * mx + m.inv[3] * my),
              ],
              frame,
            );
          }
        }, "move-layers");
      },
      () => setSnap({ x: false, y: false }),
    );
  };

  const cursor =
    space || tool === "hand"
      ? "grab"
      : tool === "text"
        ? "text"
        : DRAWS.includes(tool)
          ? "crosshair"
          : "default";
  const editable = !playing && !space && (tool === "select" || tool === "pivot");

  return (
    <section className="stage" aria-label="Preview">
      <div className="tools" role="toolbar" aria-label="Tools" aria-orientation="vertical">
        {TOOLS.map(([t, icon, label, key]) => (
          <IconButton
            key={t}
            icon={icon}
            label={label}
            keys={key}
            on={tool === t}
            onClick={() => set({ tool: t })}
          />
        ))}
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: The drawing area. Layers can also be added from menus and edited in the inspector. */}
      <div
        ref={box}
        className="view"
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const files = [...e.dataTransfer.files];
          if (files.length)
            void importFiles(
              files.map((f) => ({ name: f.name, blob: f })),
              true,
            );
        }}
      >
        <canvas
          ref={canvas}
          aria-label={`Frame ${frame} of ${scene.name}`}
          role="img"
          style={{
            left: v.x,
            top: v.y,
            width: scene.width * v.zoom,
            height: scene.height * v.zoom,
          }}
        />
        <svg className="overlay" aria-hidden="true">
          {guides && <Guides scene={scene} toScreen={toScreen} />}
          {snap.x && (
            <line
              className="snap"
              x1={toScreen([scene.width / 2, 0])[0]}
              x2={toScreen([scene.width / 2, 0])[0]}
              y1={toScreen([0, 0])[1]}
              y2={toScreen([0, scene.height])[1]}
            />
          )}
          {snap.y && (
            <line
              className="snap"
              y1={toScreen([0, scene.height / 2])[1]}
              y2={toScreen([0, scene.height / 2])[1]}
              x1={toScreen([0, 0])[0]}
              x2={toScreen([scene.width, 0])[0]}
            />
          )}
          {!playing &&
            chosen.map((l) => (
              <Outline key={l.id} {...{ project, scene, frame, toScreen }} layer={l} />
            ))}
          {editable && single && !single.locked && (
            <>
              {motionPaths && (
                <MotionPath {...{ scene, frame, toScreen }} layer={single} zoom={v.zoom} />
              )}
              <Handles
                {...{ project, scene, frame, toScreen, toScene, tool }}
                layer={single}
                hideScale={!!activeMask}
              />
              {single.opts.shape === "path" && !activeMask && (
                <PathPoints {...{ scene, frame, toScreen, toScene }} layer={single} path="path" />
              )}
              {activeMask && findProp(single, `mask.${activeMask}.path`) && (
                <PathPoints
                  {...{ scene, frame, toScreen, toScene }}
                  layer={single}
                  path={`mask.${activeMask}.path`}
                />
              )}
            </>
          )}
          {draft && <DraftShape {...draft} toScreen={toScreen} />}
          {pen.length > 0 && (
            <g className="pen">
              <path
                d={svgPath(mapPath(fromPoints(pen, false), [v.zoom, 0, 0, v.zoom, v.x, v.y]))}
              />
              {pen.map((p, i) => {
                const [x, y] = toScreen([p.x, p.y]);
                return (
                  <rect
                    key={i}
                    className={i ? "" : "start"}
                    x={x - 4}
                    y={y - 4}
                    width="8"
                    height="8"
                  />
                );
              })}
            </g>
          )}
        </svg>
        {DRAWS.includes(tool) && (
          <div className="hint" onPointerDown={(e) => e.stopPropagation()}>
            <Select
              label="Draw as"
              value={drawAs}
              options={[
                ["layer", "Draws a new layer"],
                ["mask", "Draws a mask on the selected layer"],
              ]}
              onChange={(d) => set({ drawAs: d })}
            />
            {drawAs === "mask" && !maskTarget && <span>Select one layer to mask.</span>}
            {tool === "pen" && (
              <span>
                Click for corners, drag for curves. Click the first point to close, or press Enter
                to finish.
              </span>
            )}
          </div>
        )}
        <div className="viewbar" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => zoomAt(1 / 1.25, [size[0] / 2, size[1] / 2])}
            aria-label="Zoom out"
          >
            −
          </button>
          <button type="button" onClick={() => setFit(true)} title="Fit the scene in view">
            {fit ? "Fit" : `${Math.round(v.zoom * 100)}%`}
          </button>
          <button
            type="button"
            onClick={() => zoomAt(1.25, [size[0] / 2, size[1] / 2])}
            aria-label="Zoom in"
          >
            +
          </button>
          <Select
            label="Preview quality"
            value={String(quality) as "1"}
            options={
              [
                ["1", "Full quality"],
                ["0.5", "Half quality"],
                ["0.25", "Quarter quality"],
              ] as ["1", string][]
            }
            onChange={(q) => set({ quality: Number(q) as 1 })}
          />
          <button
            type="button"
            aria-pressed={guides}
            className={guides ? "on" : ""}
            onClick={() => set({ guides: !guides })}
          >
            Guides
          </button>
          <button
            type="button"
            aria-pressed={motionPaths}
            className={motionPaths ? "on" : ""}
            onClick={() => set({ motionPaths: !motionPaths })}
          >
            Motion paths
          </button>
        </div>
      </div>
    </section>
  );
}

const round = (n: number) => Math.round(n * 100) / 100;
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];

function mapPath(path: number[], m: Mat, exact = false): number[] {
  const { closed, points } = toPoints(path);
  const r = exact ? (n: number) => n : round;
  return fromPoints(
    points.map((p) => {
      const [x, y] = apply(m, [p.x, p.y]);
      const lin = (a: number, b: number): Pt => [r(m[0] * a + m[2] * b), r(m[1] * a + m[3] * b)];
      const [ix, iy] = lin(p.ix, p.iy);
      const [ox, oy] = lin(p.ox, p.oy);
      return { x: r(x), y: r(y), ix, iy, ox, oy };
    }),
    closed,
  );
}

function svgPath(path: number[]): string {
  const { closed, points } = toPoints(path);
  if (!points.length) return "";
  let d = `M${points[0].x} ${points[0].y}`;
  for (let i = 0; i < (closed ? points.length : points.length - 1); i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    d += `C${a.x + a.ox} ${a.y + a.oy} ${b.x + b.ix} ${b.y + b.iy} ${b.x} ${b.y}`;
  }
  return d + (closed ? "Z" : "");
}

function shapeOutline(tool: Tool, s: Pt, c: Pt): number[] {
  const p =
    tool === "ellipse"
      ? ellipsePath(...s)
      : tool === "polygon"
        ? polygonPath(...s, 5)
        : tool === "star"
          ? polygonPath(...s, 5, 50)
          : rectPath(...s);
  return mapPath(p, [1, 0, 0, 1, c[0], c[1]], true);
}

type ToScreen = (p: Pt) => Pt;
type ToScene = (e: { clientX: number; clientY: number }) => Pt;

function DraftShape({ tool, a, b, toScreen }: { tool: Tool; a: Pt; b: Pt; toScreen: ToScreen }) {
  const s: Pt = [Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])];
  const o = toScreen([0, 0]);
  const k = toScreen([1, 0])[0] - o[0];
  return (
    <path
      className="outline"
      d={svgPath(
        mapPath(shapeOutline(tool, s, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]), [
          k,
          0,
          0,
          k,
          o[0],
          o[1],
        ]),
      )}
    />
  );
}

function Guides({ scene, toScreen }: { scene: Scene; toScreen: ToScreen }) {
  const { width: w, height: h } = scene;
  const box = (inset: number) => {
    const [x, y] = toScreen([w * inset, h * inset]);
    const [x2, y2] = toScreen([w * (1 - inset), h * (1 - inset)]);
    return <rect x={x} y={y} width={x2 - x} height={y2 - y} />;
  };
  const line = (a: Pt, b: Pt) => {
    const [x1, y1] = toScreen(a);
    const [x2, y2] = toScreen(b);
    return <line {...{ x1, y1, x2, y2 }} />;
  };
  return (
    <g className="guides">
      {box(0.05)}
      {box(0.1)}
      {line([w / 2, 0], [w / 2, h])}
      {line([0, h / 2], [w, h / 2])}
      <g opacity="0.5">
        {line([w / 3, 0], [w / 3, h])}
        {line([(w * 2) / 3, 0], [(w * 2) / 3, h])}
        {line([0, h / 3], [w, h / 3])}
        {line([0, (h * 2) / 3], [w, (h * 2) / 3])}
      </g>
    </g>
  );
}

interface LayerView {
  scene: Scene;
  layer: Layer;
  frame: number;
  toScreen: ToScreen;
}

function corners(project: Project, { scene, layer, frame, toScreen }: LayerView): Pt[] | null {
  const b = layerBounds(project, scene, layer, frame);
  if (!b) return null;
  const m = worldMatrix(scene, layer, frame);
  return (
    [
      [b[0], b[1]],
      [b[0] + b[2], b[1]],
      [b[0] + b[2], b[1] + b[3]],
      [b[0], b[1] + b[3]],
    ] as Pt[]
  ).map((p) => toScreen(apply(m, p)));
}

function Outline(p: LayerView & { project: Project }) {
  const c = p.frame >= p.layer.in && p.frame < p.layer.out ? corners(p.project, p) : null;
  return (
    c && <polygon className={`outline ${p.layer.kind}`} points={c.map((q) => q.join()).join(" ")} />
  );
}

function Handles(
  p: LayerView & { project: Project; toScene: ToScene; tool: Tool; hideScale: boolean },
) {
  const { scene, layer, frame, toScreen, toScene } = p;
  const c = corners(p.project, p);
  if (!c || !layer.props.scale || frame < layer.in || frame >= layer.out) return null;
  const world = worldMatrix(scene, layer, frame);
  const r = layerReader(scene, layer, frame);
  const pivot = r.vec("anchor");
  const pivotAt = toScreen(apply(world, pivot));
  const b = layerBounds(p.project, scene, layer, frame)!;
  const ids = [layer.id];

  const scaleFrom = (hx: number, hy: number) => (e: RPointerEvent) => {
    e.stopPropagation();
    const inv = invert(world);
    if (!inv) return;
    const grab: Pt = [b[0] + (hx * b[2]) / 2, b[1] + (hy * b[3]) / 2];
    const from = r.vec("scale", [100, 100]);
    startDrag(e, (ev) => {
      const q = apply(inv, toScene(ev));
      const f = (i: 0 | 1) =>
        Math.abs(grab[i] - pivot[i]) < 0.01 ? 1 : (q[i] - pivot[i]) / (grab[i] - pivot[i]);
      let fx = hx === 1 ? 1 : f(0);
      let fy = hy === 1 ? 1 : f(1);
      if (hx !== 1 && hy !== 1 && !ev.shiftKey) {
        const d = sub(grab, pivot);
        fx = fy =
          (d[0] * (q[0] - pivot[0]) + d[1] * (q[1] - pivot[1])) / (d[0] * d[0] + d[1] * d[1] || 1);
      }
      const near0 = (n: number) => round(Math.abs(n) < 0.1 ? 0.1 : n);
      setProp(ids, "scale", [near0(from[0] * fx), near0(from[1] * fy)], "scale");
    });
  };
  const rotate = (e: RPointerEvent) => {
    e.stopPropagation();
    const at = apply(world, pivot);
    const angle = (ev: { clientX: number; clientY: number }) => {
      const q = sub(toScene(ev), at);
      return (Math.atan2(q[1], q[0]) * 180) / Math.PI;
    };
    const from = r.num("rotation");
    let last = angle(e);
    let turned = 0;
    startDrag(e, (ev) => {
      const now = angle(ev);
      turned += ((now - last + 540) % 360) - 180;
      last = now;
      const to = from + turned;
      setProp(
        ids,
        "rotation",
        ev.shiftKey ? Math.round(to / 15) * 15 : Math.round(to * 10) / 10,
        "rotate",
      );
    });
  };
  const dragPivot = (e: RPointerEvent) => {
    e.stopPropagation();
    const inv = invert(world);
    if (inv)
      startDrag(e, (ev) => {
        const q = apply(inv, toScene(ev));
        movePivot(layer.id, [round(q[0]), round(q[1])], "pivot");
      });
  };

  const mid = (a: Pt, d: Pt): Pt => [(a[0] + d[0]) / 2, (a[1] + d[1]) / 2];
  const top = mid(c[0], c[1]);
  const up = sub(top, mid(c[2], c[3]));
  const len = Math.hypot(...up) || 1;
  const knob: Pt = [top[0] + (up[0] / len) * 26, top[1] + (up[1] / len) * 26];
  const spots: [Pt, number, number][] = [
    [c[0], 0, 0],
    [c[1], 2, 0],
    [c[2], 2, 2],
    [c[3], 0, 2],
    [top, 1, 0],
    [mid(c[1], c[2]), 2, 1],
    [mid(c[2], c[3]), 1, 2],
    [mid(c[3], c[0]), 0, 1],
  ];
  return (
    <g className="handles">
      {p.tool === "select" && !p.hideScale && (
        <>
          <line x1={top[0]} y1={top[1]} x2={knob[0]} y2={knob[1]} />
          <circle className="knob" cx={knob[0]} cy={knob[1]} r="5.5" onPointerDown={rotate}>
            <title>Rotate. Hold Shift for 15° steps.</title>
          </circle>
          {spots.map(([q, hx, hy]) => (
            <rect
              key={`${hx}${hy}`}
              x={q[0] - 4.5}
              y={q[1] - 4.5}
              width="9"
              height="9"
              onPointerDown={scaleFrom(hx, hy)}
            />
          ))}
        </>
      )}
      <g
        className={`pivot${p.tool === "pivot" ? " live" : ""}`}
        transform={`translate(${pivotAt})`}
        onPointerDown={p.tool === "pivot" ? dragPivot : undefined}
      >
        <circle r="6" />
        <path d="M-10 0h20M0-10v20" />
      </g>
    </g>
  );
}

/** Draggable points and curve handles for a path or mask. */
function PathPoints({
  scene,
  layer,
  frame,
  toScreen,
  toScene,
  path,
}: LayerView & { toScene: ToScene; path: string }) {
  const prop = findProp(layer, path)!;
  const value =
    path === "path"
      ? layerReader(scene, layer, frame).path("path")
      : reader({ path: prop }, path.replace(/path$/, ""), evalCtx(scene, layer, frame)).path(
          "path",
        );
  const world = worldMatrix(scene, layer, frame);
  const { closed, points } = toPoints(value);
  const inv = invert(world);
  if (!inv) return null;
  const at = (x: number, y: number) => toScreen(apply(world, [x, y]));
  const write = (pts: PathPoint[]) => setProp([layer.id], path, fromPoints(pts, closed), "path");

  const drag = (i: number, part: "point" | "in" | "out") => (e: RPointerEvent) => {
    e.stopPropagation();
    if (part === "point" && e.altKey && points.length > 2) {
      write(points.filter((_, j) => j !== i));
      return;
    }
    startDrag(e, (ev) => {
      const q = apply(inv, toScene(ev));
      write(
        points.map((p, j) => {
          if (j !== i) return p;
          if (part === "point") return { ...p, x: round(q[0]), y: round(q[1]) };
          const [dx, dy] = [round(q[0] - p.x), round(q[1] - p.y)];
          const mirror = !ev.altKey;
          return part === "out"
            ? { ...p, ox: dx, oy: dy, ...(mirror ? { ix: -dx, iy: -dy } : {}) }
            : { ...p, ix: dx, iy: dy, ...(mirror ? { ox: -dx, oy: -dy } : {}) };
        }),
      );
    });
  };
  const toggle = (i: number) => {
    const p = points[i];
    const a = points[(i - 1 + points.length) % points.length];
    const b = points[(i + 1) % points.length];
    const smooth = !p.ox && !p.oy && !p.ix && !p.iy;
    const d = [(b.x - a.x) / 5, (b.y - a.y) / 5];
    write(
      points.map((x, j) =>
        j !== i
          ? x
          : smooth
            ? { ...x, ix: -d[0], iy: -d[1], ox: d[0], oy: d[1] }
            : { ...x, ix: 0, iy: 0, ox: 0, oy: 0 },
      ),
    );
  };
  return (
    <g className="points">
      <path d={svgPath(mapPath(value, mulScreen(world, toScreen), true))} />
      {points.map((p, i) => {
        const [x, y] = at(p.x, p.y);
        const arms = (
          [
            ["in", p.ix, p.iy],
            ["out", p.ox, p.oy],
          ] as const
        ).filter(([, a, b]) => a || b);
        return (
          <g key={i}>
            {arms.map(([part, a, b]) => {
              const [hx, hy] = at(p.x + a, p.y + b);
              return (
                <g key={part}>
                  <line x1={x} y1={y} x2={hx} y2={hy} />
                  <circle cx={hx} cy={hy} r="4" onPointerDown={drag(i, part)} />
                </g>
              );
            })}
            {/* biome-ignore lint/a11y/noStaticElementInteractions: Points sit on the drawing area, which works with a pointer only. */}
            <rect
              x={x - 4.5}
              y={y - 4.5}
              width="9"
              height="9"
              onPointerDown={drag(i, "point")}
              onDoubleClick={() => toggle(i)}
            >
              <title>Drag to move. Double-click for a curve or corner. Alt-click to remove.</title>
            </rect>
          </g>
        );
      })}
    </g>
  );
}

function mulScreen(m: Mat, toScreen: ToScreen): Mat {
  const o = toScreen([0, 0]);
  const k = toScreen([1, 0])[0] - o[0];
  return [m[0] * k, m[1] * k, m[2] * k, m[3] * k, m[4] * k + o[0], m[5] * k + o[1]];
}

/** The route a layer takes, with a dot per frame and handles on each key. */
function MotionPath({ scene, layer, frame, toScreen, zoom }: LayerView & { zoom: number }) {
  const prop = layer.props.position;
  if (!prop || prop.keys.length < 2) return null;
  const parent = parentMatrix(scene, layer, frame);
  const at = (p: Pt) => toScreen(apply(parent, p));
  const first = prop.keys[0].t;
  const last = prop.keys[prop.keys.length - 1].t;
  const step = Math.max(1, Math.ceil((last - first) / 400));
  const dots: Pt[] = [];
  for (let t = first; t <= last; t += step) dots.push(at(sampleKeys(prop, t) as Pt));
  const inv = invert(parent);
  const linear = (dx: number, dy: number): Pt =>
    inv ? [(inv[0] * dx + inv[2] * dy) / zoom, (inv[1] * dx + inv[3] * dy) / zoom] : [0, 0];
  const patch = (id: string, fn: (k: (typeof prop.keys)[number]) => void) =>
    patchLayers(
      [layer.id],
      (l) => {
        const k = l.props.position.keys.find((x) => x.id === id);
        if (k) fn(k);
      },
      "motion-path",
    );
  return (
    <g className="motion">
      <polyline points={dots.map((d) => d.join()).join(" ")} />
      {dots.map((d, i) => (
        <circle key={i} cx={d[0]} cy={d[1]} r="1.4" />
      ))}
      {prop.keys.map((k) => {
        const from = k.v as Pt;
        const [x, y] = at(from);
        const arms = (["tin", "tout"] as const).filter((a) => k[a] && (k[a]![0] || k[a]![1]));
        return (
          <g key={k.id}>
            {arms.map((a) => {
              const t = k[a]!;
              const [hx, hy] = at([from[0] + t[0], from[1] + t[1]]);
              return (
                <g key={a}>
                  <line x1={x} y1={y} x2={hx} y2={hy} />
                  <circle
                    className="arm"
                    cx={hx}
                    cy={hy}
                    r="4"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      startDrag(e, (ev, dx, dy) => {
                        const d = linear(dx, dy);
                        const next: Pt = [round(t[0] + d[0]), round(t[1] + d[1])];
                        patch(k.id, (key) => {
                          key[a] = next;
                          const other = a === "tin" ? "tout" : "tin";
                          if (!ev.altKey && key[other] && (key[other]![0] || key[other]![1]))
                            key[other] = [-next[0], -next[1]];
                        });
                      });
                    }}
                  />
                </g>
              );
            })}
            <rect
              className="key"
              x={x - 4}
              y={y - 4}
              width="8"
              height="8"
              transform={`rotate(45 ${x} ${y})`}
              onPointerDown={(e) => {
                e.stopPropagation();
                set({ keys: [{ layerId: layer.id, path: "position", keyId: k.id }] });
                startDrag(e, (_e, dx, dy) => {
                  const d = linear(dx, dy);
                  patch(k.id, (key) => {
                    key.v = [round(from[0] + d[0]), round(from[1] + d[1])];
                  });
                });
              }}
            />
          </g>
        );
      })}
    </g>
  );
}

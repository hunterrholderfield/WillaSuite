import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { css } from "../model/matrix";
import type { Artboard, Pt } from "../model/types";
import { dropFiles, zoomAt, zoomBoards } from "../state/actions";
import { beginGesture, edit, endGesture, finishEditing, get, set, useStore } from "../state/store";
import { NodeView } from "./NodeView";
import { Overlay } from "./Overlay";
import { RULER, Rulers } from "./Rulers";
import { TextEditor } from "./TextEditor";
import { type Drag, dragPan, type PointerInfo, setSurface, TOOLS, toDoc } from "./tools";

let drag: Drag | null = null;
/** Forgets the running drag, after Escape has put the drawing back. */
export const dropDrag = () => {
  drag = null;
};
export const isDragging = () => !!drag;

const Board = ({ a, active, label }: { a: Artboard; active: boolean; label: boolean }) => {
  const v = useStore((s) => s.view);
  return (
    <g>
      <rect
        className="board-shadow"
        x={a.x}
        y={a.y}
        width={a.w}
        height={a.h}
        fill={a.color ?? "url(#checker)"}
      />
      {label && (
        <text
          className={active ? "board-name on" : "board-name"}
          transform={`translate(${a.x} ${a.y - 8 / v.z}) scale(${1 / v.z})`}
        >
          {a.name}
        </text>
      )}
    </g>
  );
};

export const Canvas = () => {
  const host = useRef<HTMLDivElement>(null),
    svg = useRef<SVGSVGElement>(null);
  const [cursor, setCursor] = useState("default"),
    [space, setSpace] = useState(false),
    [panning, setPanning] = useState(false);
  const doc = useStore((s) => s.doc),
    v = useStore((s) => s.view),
    size = useStore((s) => s.viewport),
    wire = useStore((s) => s.outline);
  const editing = useStore((s) => s.editing),
    board = useStore((s) => s.board),
    rulers = useStore((s) => s.rulers);
  const grid = useStore((s) => s.grid),
    step = useStore((s) => s.gridSize),
    tool = useStore((s) => s.tool),
    readout = useStore((s) => s.readout);
  const [mouse, setMouse] = useState<Pt>({ x: 0, y: 0 });

  useLayoutEffect(() => {
    setSurface(svg.current);
    const el = host.current!;
    let first = true;
    const ro = new ResizeObserver(() => {
      set({ viewport: { w: el.clientWidth, h: el.clientHeight } });
      if (first && el.clientWidth) {
        first = false;
        zoomBoards();
      }
    });
    ro.observe(el);
    // React's wheel listener is passive, and this one has to stop the page from zooming.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect(),
        k = e.deltaMode === 1 ? 16 : 1,
        dx = e.deltaX * k,
        dy = e.deltaY * k,
        { view } = get();
      if (e.ctrlKey || e.metaKey)
        zoomAt(view.z * Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.01), {
          x: e.clientX - r.left,
          y: e.clientY - r.top,
        });
      else
        set({
          view: {
            ...view,
            x: view.x - (e.shiftKey && !dx ? dy : dx),
            y: view.y - (e.shiftKey && !dx ? 0 : dy),
          },
        });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener("wheel", wheel);
      setSurface(null);
    };
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.code !== "Space" ||
        (e.target as HTMLElement).closest?.("input, textarea, select, button, [role=dialog]")
      )
        return;
      e.preventDefault();
      setSpace(e.type === "keydown");
    };
    const off = () => setSpace(false);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      window.removeEventListener("blur", off);
    };
  }, []);

  const info = (e: {
    clientX: number;
    clientY: number;
    shiftKey: boolean;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    detail: number;
  }): PointerInfo => {
    const r = host.current!.getBoundingClientRect(),
      s = { x: e.clientX - r.left, y: e.clientY - r.top };
    return {
      s,
      p: toDoc(s),
      shift: e.shiftKey,
      alt: e.altKey,
      mod: e.ctrlKey || e.metaKey,
      clicks: e.detail,
    };
  };
  const clicks = useRef({ t: 0, n: 0, x: 0, y: 0 });
  const down = (e: React.PointerEvent) => {
    if (
      drag ||
      (e.target as HTMLElement).tagName === "TEXTAREA" ||
      (e.button !== 0 && e.button !== 1)
    )
      return;
    // Pointer events do not count clicks, so double clicks are recognised here.
    const c = clicks.current,
      near = Math.hypot(e.clientX - c.x, e.clientY - c.y) < 5;
    clicks.current = {
      t: e.timeStamp,
      n: e.timeStamp - c.t < 400 && near ? c.n + 1 : 1,
      x: e.clientX,
      y: e.clientY,
    };
    const start = { ...info(e), clicks: clicks.current.n },
      pan = e.button === 1 || space || get().tool === "hand";
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (get().tool !== "text") finishEditing();
    const guide = !pan && guideAt(start.s);
    drag = pan ? dragPan(start) : guide ? dragGuide(guide) : TOOLS[get().tool].down(start);
    setPanning(pan);
    set({ hover: null });
    if (!drag) return;
    const mine = drag;
    let moved = false;
    svg.current!.setPointerCapture(e.pointerId);
    const el = svg.current!,
      id = e.pointerId;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id || drag !== mine) return;
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
      moved = true;
      const at = info(ev);
      setMouse(at.s);
      mine.move(at);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      setPanning(false);
      if (drag !== mine) return;
      drag = null;
      mine.up(info(ev), moved);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  const guideAt = (s: Pt) => {
    if (get().tool !== "select") return null;
    const { doc: d, view } = get();
    return d.guides.find((g) => Math.abs(g.pos * view.z + view[g.axis] - s[g.axis]) < 4) ?? null;
  };
  const dragGuide = (g: { id: string; axis: "x" | "y" }): Drag => {
    beginGesture();
    return {
      move: (e) =>
        edit((d) => ({
          ...d,
          guides: d.guides.map((x) => (x.id === g.id ? { ...x, pos: Math.round(e.p[g.axis]) } : x)),
        })),
      // Dropping a guide back on its ruler removes it.
      up(e) {
        if (e.s[g.axis] < RULER)
          edit((d) => ({ ...d, guides: d.guides.filter((x) => x.id !== g.id) }));
        endGesture();
      },
    };
  };
  const hover = (e: React.PointerEvent) => {
    if (drag) return;
    const at = info(e),
      g = guideAt(at.s);
    setCursor(g ? (g.axis === "x" ? "col-resize" : "row-resize") : TOOLS[get().tool].hover(at));
  };

  const cell = step * v.z;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only takes dropped files. The menu does the same job.
    <div
      ref={host}
      className="canvas"
      data-tool={tool}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) void dropFiles([...e.dataTransfer.files], info(e).p);
      }}
    >
      <svg
        ref={svg}
        width={size.w}
        height={size.h}
        role="application"
        aria-label="Drawing"
        style={{ cursor: panning ? "grabbing" : space ? "grab" : cursor }}
        onPointerDown={down}
        onPointerMove={hover}
        onPointerLeave={() => {
          if (!drag) set({ hover: null, penHover: null });
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <defs>
          <pattern id="checker" width={16 / v.z} height={16 / v.z} patternUnits="userSpaceOnUse">
            <rect width={16 / v.z} height={16 / v.z} fill="#fff" />
            <path
              d={`M0 0h${8 / v.z}v${8 / v.z}h${-8 / v.z}zM${8 / v.z} ${8 / v.z}h${8 / v.z}v${8 / v.z}h${-8 / v.z}z`}
              fill="#dfe3e4"
            />
          </pattern>
          <pattern
            id="grid"
            width={cell}
            height={cell}
            x={v.x}
            y={v.y}
            patternUnits="userSpaceOnUse"
          >
            <path d={`M${cell} 0H0V${cell}`} className="gridline" />
          </pattern>
        </defs>
        <g transform={css([v.z, 0, 0, v.z, v.x, v.y])}>
          <g pointerEvents="none">
            {doc.artboards.map((a) => (
              <Board key={a.id} a={a} active={a.id === board} label={doc.artboards.length > 1} />
            ))}
          </g>
          <g className="art">
            {doc.layers.map((l) => (
              <NodeView key={l.id} n={l} wire={wire} editing={editing} />
            ))}
          </g>
        </g>
        {grid && cell >= 5 && (
          <rect width="100%" height="100%" fill="url(#grid)" pointerEvents="none" />
        )}
        <Overlay />
      </svg>
      <TextEditor />
      {readout && (
        <div className="readout" style={{ left: mouse.x + 16, top: mouse.y + 18 }}>
          {readout}
        </div>
      )}
      {rulers && <Rulers />}
    </div>
  );
};

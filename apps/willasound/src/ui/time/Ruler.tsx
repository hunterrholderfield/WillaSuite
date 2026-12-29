import "./time.css";
import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import type { Marker, Project } from "../../model/types";
import { beginGesture, cancelGesture, edit, endGesture, get, useStore } from "../../state/store";
import { seek } from "../../state/transport";
import { cssColor, useCanvas } from "./canvas";
import { formatTime } from "./format";
import { arrowKeys, dragSelection, edgeAt, setSelection } from "./select";
import { snapTo } from "./snap";
import { ticks } from "./ticks";
import { cursorOf, lengthOf, selectionOf, useAxisWheel, type Where, zoomOf } from "./zoom";

/** The time scale over a view. Click to move the cursor, drag to select. */
export function Ruler({ where, height = 28 }: { where: Where; height?: number }) {
  const box = useRef<HTMLDivElement>(null),
    cursor = useStore((s) => cursorOf(where, s)),
    project = useStore((s) => s.project),
    format = useStore((s) => s.timeFormat);
  useAxisWheel(box, where);
  const { ref } = useCanvas(
    (ctx, width, h) => {
      const s = get(),
        zoom = zoomOf(where, s),
        sel = selectionOf(where, s),
        x = (at: number) => (at - zoom.from) / zoom.per,
        chosen = sel.to > sel.from;
      if (chosen) {
        ctx.fillStyle = cssColor("var(--s-select)");
        ctx.fillRect(x(sel.from), 0, Math.max(1, x(sel.to) - x(sel.from)), h);
      }
      ctx.font = `11px ${getComputedStyle(ctx.canvas).fontFamily}`;
      ctx.textBaseline = "top";
      const line = cssColor("var(--w-line)"),
        soft = cssColor("var(--w-ink-soft)");
      for (const t of ticks(s.project, s.timeFormat, zoom, width)) {
        const px = Math.round(t.x);
        ctx.fillStyle = t.major ? soft : line;
        ctx.fillRect(px, h - (t.major ? 9 : 5), 1, t.major ? 9 : 5);
        if (t.major) ctx.fillText(t.label, px + 4, h - 20);
      }
      if (s.loop) {
        const a = chosen ? sel.from : 0,
          b = chosen ? sel.to : lengthOf(where, s);
        ctx.fillStyle = cssColor("var(--w-accent)");
        ctx.fillRect(x(a), 0, x(b) - x(a), 3);
        ctx.fillRect(x(a), 0, 3, 9);
        ctx.fillRect(x(b) - 3, 0, 3, 9);
      }
    },
    (s, old) =>
      zoomOf(where, s) !== zoomOf(where, old) ||
      selectionOf(where, s) !== selectionOf(where, old) ||
      s.project !== old.project ||
      s.timeFormat !== old.timeFormat ||
      s.loop !== old.loop,
  );
  return (
    <div className="t-ruler" ref={box} style={{ height }}>
      <canvas
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label="Cursor position"
        aria-valuemin={0}
        aria-valuemax={Math.max(cursor, lengthOf(where))}
        aria-valuenow={cursor}
        aria-valuetext={formatTime(cursor, project, format, true)}
        onPointerDown={(e) => {
          if (e.button === 0) dragSelection(where, e);
        }}
        onPointerMove={(e) => {
          const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
          e.currentTarget.style.cursor = edgeAt(where, x) ? "ew-resize" : "";
        }}
        onKeyDown={(e) => arrowKeys(where, e)}
      />
      {where === "mix" && project.markers.map((m) => <Flag key={m.id} marker={m} />)}
    </div>
  );
}

const change = (p: Project, id: string, to: Partial<Marker>): Project => ({
  ...p,
  markers: p.markers.map((m) => (m.id === id ? { ...m, ...to } : m)),
});

function Flag({ marker }: { marker: Marker }) {
  const zoom = useStore((s) => s.mixZoom),
    width = useStore((s) => s.axisWidth),
    [renaming, setRenaming] = useState(false),
    x = (marker.at - zoom.from) / zoom.per;
  if (x < -160 || x > width + 4) return null;
  const rename = (name: string) => {
    setRenaming(false);
    const text = name.trim();
    if (text && text !== marker.name)
      edit("Rename marker", (p) => change(p, marker.id, { name: text }));
  };
  if (renaming)
    return (
      <input
        className="t-flag-name"
        type="text"
        aria-label="Marker name"
        style={{ left: x }}
        defaultValue={marker.name}
        ref={(el) => {
          el?.focus();
          el?.select();
        }}
        onBlur={(e) => rename(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") rename(e.currentTarget.value);
          else if (e.key === "Escape") setRenaming(false);
        }}
      />
    );
  const drag = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget,
      start = e.clientX,
      left = el.parentElement!.getBoundingClientRect().left,
      grab = start - left - x;
    let moved = false;
    const stop = new AbortController(),
      on = { signal: stop.signal };
    el.setPointerCapture(e.pointerId);
    el.addEventListener(
      "pointermove",
      (m: globalThis.PointerEvent) => {
        if (!moved && Math.abs(m.clientX - start) < 3) return;
        if (!moved) beginGesture();
        moved = true;
        const { from, per } = zoomOf("mix"),
          raw = Math.max(0, from + (m.clientX - left - grab) * per),
          to = m.altKey ? Math.round(raw) : snapTo(get().project, raw, per, [], [marker.id]);
        edit("Move marker", (p) => change(p, marker.id, { at: to }));
      },
      on,
    );
    el.addEventListener(
      "pointerup",
      () => {
        stop.abort();
        if (moved) endGesture("Move marker");
        else {
          setSelection("mix", { from: marker.at, to: marker.at });
          seek(marker.at);
        }
      },
      on,
    );
    el.addEventListener(
      "pointercancel",
      () => {
        stop.abort();
        if (moved) cancelGesture();
      },
      on,
    );
  };
  const keys = (e: KeyboardEvent) => {
    const by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0,
      step = Math.max(1, Math.round(zoom.per)) * (e.shiftKey ? 10 : 1);
    if (by)
      edit("Move marker", (p) => change(p, marker.id, { at: Math.max(0, marker.at + by * step) }));
    else if (e.key === "F2") setRenaming(true);
    else if (e.key === "Delete" || e.key === "Backspace")
      edit("Delete marker", (p) => ({
        ...p,
        markers: p.markers.filter((m) => m.id !== marker.id),
      }));
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <button
      type="button"
      className="t-flag"
      style={{ left: x }}
      title="Drag to move, double-click to rename"
      aria-label={`Marker ${marker.name}. Arrow keys move it, F2 renames it, Delete removes it.`}
      onPointerDown={drag}
      onDoubleClick={() => setRenaming(true)}
      onKeyDown={keys}
      onClick={(e) => {
        // Only Enter and Space get here without a pointer.
        if (e.detail === 0) seek(marker.at);
      }}
    >
      {marker.name}
    </button>
  );
}

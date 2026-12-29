import { type PointerEvent as RPointerEvent, useRef } from "react";
import { timecode } from "../../core/time";
import type { Marker, Rate, Sequence } from "../../core/types";
import {
  addMarker,
  clearMarks,
  mark,
  patchMarker,
  removeMarker,
  removeRange,
} from "../../state/actions";
import { activeSequence, edit, get, set, setFrame, useSequence } from "../../state/store";
import { prepare } from "./draw";
import { follow, scrub, short } from "./interact";
import { palette } from "./palette";
import { lane } from "./scroll";
import { useDrawing } from "./useDrawing";
import { NOTHING, setView, shown, snapped, snapTargets, useView, view } from "./view";

export const RULER = 27;
const LABEL_SPACE = 92;
const TICK_SPACE = 7;

/** Spacings in frames that read well as timecode, from one frame to hours. */
function steps(rate: Rate): number[] {
  const second = Math.round(rate[0] / rate[1]);
  const parts = [1, 2, 5, 10, 15].filter((n) => n < second && second % n === 0);
  return [
    ...parts,
    ...[1, 2, 5, 10, 30, 60, 120, 300, 600, 1800, 3600, 7200].map((n) => n * second),
  ];
}

function draw(canvas: HTMLCanvasElement) {
  const { width } = view();
  if (!width) return;
  const ctx = prepare(canvas, width, RULER);
  const c = palette();
  const seq = shown();
  const { zoom, scrollX } = get();
  const px = (f: number) => f * zoom - scrollX;

  const { range } = seq;
  if (range.in !== null || range.out !== null) {
    const from = px(range.in ?? 0);
    const to = range.out === null ? width + 9 : px(range.out);
    ctx.fillStyle = c.accent;
    ctx.globalAlpha = 0.22;
    ctx.fillRect(from, RULER - 9, to - from, 9);
    ctx.globalAlpha = 1;
    if (range.in !== null) ctx.fillRect(from, RULER - 13, 3, 13);
    if (range.out !== null) ctx.fillRect(to - 3, RULER - 13, 3, 13);
  }

  const all = steps(seq.rate);
  const major = all.find((n) => n * zoom >= LABEL_SPACE) ?? all[all.length - 1];
  const minor = all.find((n) => n * zoom >= TICK_SPACE && major % n === 0) ?? major;
  ctx.font = '11px "Atkinson Hyperlegible Mono Variable", ui-monospace, monospace';
  ctx.textBaseline = "alphabetic";
  const end = (scrollX + width) / zoom;
  for (let f = Math.floor(scrollX / zoom / minor) * minor; f <= end; f += minor) {
    const x = Math.round(px(f));
    const big = f % major === 0;
    ctx.fillStyle = big ? c.soft : c.line;
    ctx.fillRect(x, big ? RULER - 12 : RULER - 5, 1, big ? 12 : 5);
    if (!big) continue;
    ctx.fillStyle = c.soft;
    // Hours stay out of the way until there are some.
    ctx.fillText(timecode(seq.rate, f).replace(/^00:/, ""), x + 4, 12);
  }

  ctx.fillStyle = c.soft;
  for (const cap of seq.captions) {
    const x = px(cap.start);
    const w = Math.max(1, (cap.end - cap.start) * zoom - 1);
    if (x < width && x + w > 0) ctx.fillRect(x, RULER - 2, w, 2);
  }

  for (const m of seq.markers) {
    const x = Math.round(px(m.frame));
    if (x < -9 || x > width + 9) continue;
    ctx.beginPath();
    ctx.moveTo(x - 5, RULER - 14);
    ctx.lineTo(x + 5, RULER - 14);
    ctx.lineTo(x + 5, RULER - 6);
    ctx.lineTo(x, RULER);
    ctx.lineTo(x - 5, RULER - 6);
    ctx.closePath();
    ctx.fillStyle = m.color;
    ctx.fill();
    ctx.strokeStyle = c.ink;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

const sequence = () => activeSequence(get().project);

type Spot = { on: "marker"; marker: Marker } | { on: "in" | "out" } | null;
function spotAt(e: { clientX: number; clientY: number }, box: DOMRect): Spot {
  const x = e.clientX - box.left;
  const seq = sequence();
  if (e.clientY - box.top < RULER - 15) return null;
  const px = (f: number) => f * get().zoom - get().scrollX;
  const marker = seq.markers.findLast((m) => Math.abs(px(m.frame) - x) <= 6);
  if (marker) return { on: "marker", marker };
  if (seq.range.in !== null && Math.abs(px(seq.range.in) + 1 - x) <= 5) return { on: "in" };
  if (seq.range.out !== null && Math.abs(px(seq.range.out) - 1 - x) <= 5) return { on: "out" };
  return null;
}

function dragSpot(e: RPointerEvent, spot: NonNullable<Spot>) {
  const seq = sequence();
  const from = spot.on === "marker" ? spot.marker.frame : seq.range[spot.on]!;
  const targets = snapTargets(seq).filter((f) => f !== from);
  const before = get();
  follow(e, {
    scroll: true,
    move: (ev, dx) => {
      const { d, at } = snapped(targets, [from], Math.round(dx / get().zoom));
      const to = Math.max(0, from + d);
      if (spot.on === "marker") patchMarker(spot.marker.id, { frame: to }, "marker");
      else
        edit((_p, s) => {
          s.range[spot.on] =
            spot.on === "in"
              ? Math.min(to, (s.range.out ?? Infinity) - 1)
              : Math.max(to, (s.range.in ?? 0) + 1);
        }, "range");
      setView({
        snapAt: at,
        tip: { x: ev.clientX, y: ev.clientY, text: short(seq.rate, to) },
      });
    },
    up: (moved) => {
      setView(NOTHING);
      if (!moved && spot.on === "marker") setFrame(from);
    },
    cancel: () => set({ project: before.project, past: before.past, future: before.future }),
  });
}

const COLORS: [string, string][] = [
  ["Honey", "#EDB04F"],
  ["Magenta", "#C2478A"],
  ["Teal", "#3F9C8C"],
  ["Blue", "#4F7FC2"],
];

function nameMarker(m: Marker, x: number, y: number) {
  const save = (name: string) => patchMarker(m.id, { name });
  setView({ prompt: { x, y, label: "Marker name", value: m.name, save } });
}

function openMenu(e: { clientX: number; clientY: number }, spot: Spot) {
  const [x, y] = [e.clientX, e.clientY];
  if (spot?.on === "marker") {
    const { marker } = spot;
    setView({
      menu: {
        x,
        y,
        items: [
          { label: "Rename marker…", run: () => nameMarker(marker, x, y) },
          ...COLORS.map(([label, color]) => ({
            label,
            checked: marker.color.toUpperCase() === color,
            run: () => patchMarker(marker.id, { color }),
          })),
          null,
          { label: "Delete marker", run: () => removeMarker(marker.id) },
        ],
      },
    });
    return;
  }
  const { range } = sequence();
  const none = range.in === null && range.out === null;
  const here = (run: () => void) => () => {
    set({ viewer: "sequence" });
    run();
  };
  setView({
    menu: {
      x,
      y,
      items: [
        { label: "Mark In at playhead", run: here(() => mark("in")) },
        { label: "Mark Out at playhead", run: here(() => mark("out")) },
        { label: "Clear In and Out", disabled: none, run: here(clearMarks) },
        null,
        { label: "Delete range", disabled: none, run: () => removeRange(false) },
        { label: "Delete range and close gap", disabled: none, run: () => removeRange(true) },
        null,
        { label: "Add marker at playhead", run: () => addMarker() },
      ],
    },
  });
}

/** Marker names under the pointer, since the canvas cannot have titles of its own. */
function titleFor(seq: Sequence, spot: Spot) {
  if (!spot) return "";
  if (spot.on !== "marker") return spot.on === "in" ? "In point" : "Out point";
  return `${spot.marker.name || "Marker"}, ${timecode(seq.rate, spot.marker.frame)}`;
}

export function Ruler() {
  const ref = useRef<HTMLCanvasElement>(null);
  const width = useView((v) => v.width);
  const seq = useSequence();
  useDrawing(ref, draw);
  return (
    <canvas
      ref={ref}
      className="tl-ruler"
      style={{ width, height: RULER }}
      onPointerMove={(e) => {
        if (e.buttons) return;
        const spot = spotAt(e, e.currentTarget.getBoundingClientRect());
        e.currentTarget.style.cursor = !spot || spot.on === "marker" ? "default" : "ew-resize";
        e.currentTarget.title = titleFor(seq, spot);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !lane.field) return;
        const spot = spotAt(e, e.currentTarget.getBoundingClientRect());
        if (spot) dragSpot(e, spot);
        else scrub(e);
      }}
      onDoubleClick={(e) => {
        const spot = spotAt(e, e.currentTarget.getBoundingClientRect());
        if (spot?.on === "marker") nameMarker(spot.marker, e.clientX, e.clientY);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e, spotAt(e, e.currentTarget.getBoundingClientRect()));
      }}
    />
  );
}

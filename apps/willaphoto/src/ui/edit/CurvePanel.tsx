import { useRef, useState } from "react";
import { startOf } from "../../model/edits";
import { through } from "../../model/tone";
import type { Curves, Edits, Point } from "../../model/types";
import { edit, settle, sketch } from "../../state/actions";
import { useApp } from "../../state/store";
import { drag } from "../stage/drag";
import { Curves3 } from "./Histogram";

const channels: { key: keyof Curves; name: string; color: string }[] = [
  { key: "all", name: "All", color: "#ececed" },
  { key: "red", name: "Red", color: "#f2555a" },
  { key: "green", name: "Green", color: "#4cc38a" },
  { key: "blue", name: "Blue", color: "#5b9dff" },
];
const S = 256;
const clamp = (v: number) => Math.min(1, Math.max(0, v));

export function CurvePanel({ edits }: { edits: Edits }) {
  const [channel, setChannel] = useState<keyof Curves>("all"),
    [chosen, setChosen] = useState<number | null>(null),
    svg = useRef<SVGSVGElement>(null),
    counts = useApp((s) => s.histogram),
    points = edits.curves[channel],
    color = channels.find((c) => c.key === channel)?.color,
    f = through(points),
    line = Array.from({ length: 65 }, (_, i) => {
      const x = i / 64;
      return `${i ? "L" : "M"}${x * S} ${(1 - clamp(f(x))) * S}`;
    }).join(""),
    put = (next: Point[], keep = false) => {
      const part = { curves: { ...edits.curves, [channel]: next } };
      if (keep) edit(part, "Curves");
      else sketch(part, "Curves");
    },
    at = (e: { clientX: number; clientY: number }): Point => {
      const r = svg.current?.getBoundingClientRect() ?? new DOMRect(0, 0, 1, 1);
      return [clamp((e.clientX - r.left) / r.width), clamp(1 - (e.clientY - r.top) / r.height)];
    },
    take = (e: React.PointerEvent, list: Point[], i: number) => {
      setChosen(i);
      const first = i === 0,
        last = i === list.length - 1;
      let gone = false;
      drag(e, {
        move: (_x, _y, m) => {
          const r = svg.current?.getBoundingClientRect();
          let [x, y] = at(m);
          // Pulling a point far out takes it away.
          gone =
            !first &&
            !last &&
            !!r &&
            (m.clientY < r.top - 24 || m.clientY > r.bottom + 24 || m.clientX > r.right + 40);
          const lo = first ? 0 : list[i - 1][0] + 0.02,
            hi = last ? 1 : list[i + 1][0] - 0.02;
          x = Math.min(hi, Math.max(lo, x));
          y = clamp(y);
          put(gone ? list.filter((_, n) => n !== i) : list.map((p, n) => (n === i ? [x, y] : p)));
        },
        end: () => {
          if (gone) setChosen(null);
          settle();
        },
      });
    },
    isPlain = points.length === 2 && points.every(([x, y]) => x === y);
  return (
    <div className="curve">
      <div className="tabs" role="tablist">
        {channels.map((c) => (
          <button
            key={c.key}
            type="button"
            role="tab"
            aria-selected={c.key === channel}
            onClick={() => {
              setChannel(c.key);
              setChosen(null);
            }}
          >
            {c.key !== "all" && <i className="dot" style={{ background: c.color }} />}
            {c.name}
          </button>
        ))}
      </div>
      <svg
        ref={svg}
        viewBox={`0 0 ${S} ${S}`}
        role="application"
        aria-label="Curve. Click to add a point, double-click a point to remove it."
        data-testid="curve"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const [x, y] = at(e),
            near = points.findIndex((p) => Math.hypot((p[0] - x) * S, (p[1] - y) * S) < 12);
          if (near >= 0) return take(e, points, near);
          if (points.length >= 12) return;
          const next = [...points, [x, y] as Point].sort((a, b) => a[0] - b[0]);
          put(next);
          take(
            e,
            next,
            next.findIndex((p) => p[0] === x && p[1] === y),
          );
        }}
        onDoubleClick={(e) => {
          const [x, y] = at(e),
            i = points.findIndex((p) => Math.hypot((p[0] - x) * S, (p[1] - y) * S) < 12);
          if (i > 0 && i < points.length - 1)
            put(
              points.filter((_, n) => n !== i),
              true,
            );
        }}
      >
        {counts && channel === "all" && (
          <g transform={`scale(1 ${S / 100})`}>
            <Curves3 counts={counts} />
          </g>
        )}
        <path className="lines" d="M64 0V256M128 0V256M192 0V256M0 64H256M0 128H256M0 192H256" />
        <path className="lines" d="M0 256L256 0" />
        <path d={line} className="the-curve" style={{ stroke: color }} />
        {points.map(([x, y], i) => (
          <circle
            key={i}
            cx={x * S}
            cy={(1 - y) * S}
            r={i === chosen ? 6 : 4.5}
            style={{ stroke: color, fill: i === chosen ? color : undefined }}
          />
        ))}
      </svg>
      <button
        type="button"
        className="quiet"
        disabled={isPlain}
        onClick={() => {
          setChosen(null);
          put(startOf(false).curves[channel], true);
        }}
      >
        Reset this curve
      </button>
    </div>
  );
}

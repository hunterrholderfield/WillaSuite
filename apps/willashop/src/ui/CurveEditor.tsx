import { useState } from "react";
import { type CurvePoint, curveLut, type Params } from "../engine/adjustments";
import { clamp } from "../engine/geometry";
import { Segments } from "./controls";

const CHANNELS = [
  ["rgb", "All"],
  ["red", "Red"],
  ["green", "Green"],
  ["blue", "Blue"],
] as const;
type Channel = (typeof CHANNELS)[number][0];
const INK: Record<Channel, string> = {
  rgb: "var(--w-ink)",
  red: "#e5573f",
  green: "#3fa56c",
  blue: "#4f86dd",
};

/** Drag points to bend the curve. Click to add one, and drag it out or press Delete to remove it. */
export function CurveEditor({
  params,
  histogram,
  onChange,
}: {
  params: Params;
  histogram: string;
  onChange: (p: Params) => void;
}) {
  const [channel, setChannel] = useState<Channel>("rgb"),
    [held, setHeld] = useState<number | null>(null),
    [focus, setFocus] = useState(0);
  const pts = params[channel] as CurvePoint[],
    lut = curveLut(pts);
  const put = (next: CurvePoint[]) => onChange({ ...params, [channel]: next });
  const at = (e: React.PointerEvent<SVGElement>): CurvePoint => {
    const r = (e.currentTarget.closest("svg") as SVGElement).getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height];
  };
  const place = (i: number, [x, y]: CurvePoint) => {
    const lo = i ? pts[i - 1][0] + 0.01 : 0,
      hi = i < pts.length - 1 ? pts[i + 1][0] - 0.01 : 1;
    put(pts.map((p, k) => (k === i ? [clamp(x, lo, hi), clamp(y, 0, 1)] : p)));
  };
  const remove = (i: number) => {
    if (pts.length > 2) {
      put(pts.filter((_, k) => k !== i));
      setFocus(0);
    }
  };
  return (
    <div className="curve">
      <Segments
        label="Channel"
        value={channel}
        options={CHANNELS}
        onChange={(c) => {
          setChannel(c);
          setFocus(0);
        }}
      />
      <svg
        viewBox="0 0 256 256"
        aria-label="Tone curve"
        onPointerDown={(e) => {
          const p = at(e),
            near = pts.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.045);
          e.currentTarget.setPointerCapture(e.pointerId);
          if (near >= 0) {
            setHeld(near);
            setFocus(near);
            return;
          }
          const next = [...pts, [clamp(p[0], 0, 1), clamp(p[1], 0, 1)] as CurvePoint].sort(
            (a, b) => a[0] - b[0],
          );
          const i = next.findIndex((q) => q[0] === clamp(p[0], 0, 1));
          put(next);
          setHeld(i);
          setFocus(i);
        }}
        onPointerMove={(e) => {
          if (held === null) return;
          const p = at(e);
          if ((p[1] < -0.15 || p[1] > 1.15) && pts.length > 2) {
            remove(held);
            setHeld(null);
          } else place(held, p);
        }}
        onPointerUp={() => setHeld(null)}
        onPointerCancel={() => setHeld(null)}
      >
        <path d={histogram} className="curve-hist" />
        <path
          d="M64 0V256M128 0V256M192 0V256M0 64H256M0 128H256M0 192H256M0 256L256 0"
          className="curve-grid"
        />
        <polyline
          points={[...lut].map((v, i) => `${i},${255 - v}`).join(" ")}
          style={{ stroke: INK[channel] }}
          className="curve-line"
        />
        {pts.map((p, i) => (
          <circle
            key={i}
            cx={p[0] * 256}
            cy={(1 - p[1]) * 256}
            r={i === focus ? 6.5 : 5}
            tabIndex={0}
            role="slider"
            aria-label={`Point ${i + 1}`}
            aria-valuenow={Math.round(p[1] * 255)}
            aria-valuetext={`Input ${Math.round(p[0] * 255)}, output ${Math.round(p[1] * 255)}`}
            onFocus={() => setFocus(i)}
            onKeyDown={(e) => {
              const d = (e.shiftKey ? 10 : 1) / 255,
                m = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, d], ArrowDown: [0, -d] }[
                  e.key
                ];
              if (m) {
                e.preventDefault();
                e.stopPropagation();
                place(i, [p[0] + m[0], p[1] + m[1]]);
              }
              if (e.key === "Delete" || e.key === "Backspace") {
                e.preventDefault();
                e.stopPropagation();
                remove(i);
              }
            }}
          />
        ))}
      </svg>
    </div>
  );
}

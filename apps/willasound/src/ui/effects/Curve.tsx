import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useRef,
} from "react";
import type { EffectDef } from "../../dsp/types";
import { clamp, type Params } from "../../model/types";
import { useStore } from "../../state/store";
import { HIGH_HZ, hzToX, LOW_HZ, traceSpectrum, useLive, xToHz } from "../meter/loop";
import { formatValue, quantize } from "../mix/levels";
import { followPointer } from "../mix/pointer";
import { cssColor, useCanvas } from "../time/canvas";

/** Something to drag on the curve. */
export interface Node {
  id: string;
  label: string;
  mark: ReactNode;
  /** Parameter ids. */
  freq?: string;
  /** Used where there is no frequency to change. */
  hz?: number;
  gain?: string;
  q?: string;
  on?: string;
  /** Other parameters that belong to it. */
  more?: string[];
}
const glyph = (d: string) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
  </svg>
);
const EQ: Node[] = [
  {
    id: "lowcut",
    label: "Low cut",
    mark: glyph("M3 13C5 5 6 4 13 4"),
    freq: "lowcut-freq",
    on: "lowcut-on",
    more: ["lowcut-slope"],
  },
  {
    id: "lowshelf",
    label: "Low shelf",
    mark: glyph("M2.5 5h2.5c3 0 3 6 6 6h2.5"),
    freq: "lowshelf-freq",
    gain: "lowshelf-gain",
  },
  ...[1, 2, 3, 4].map((n) => ({
    id: `b${n}`,
    label: `Band ${n}`,
    mark: n,
    freq: `b${n}-freq`,
    gain: `b${n}-gain`,
    q: `b${n}-q`,
  })),
  {
    id: "highshelf",
    label: "High shelf",
    mark: glyph("M2.5 11h2.5c3 0 3-6 6-6h2.5"),
    freq: "highshelf-freq",
    gain: "highshelf-gain",
  },
  {
    id: "highcut",
    label: "High cut",
    mark: glyph("M3 4c7 0 8 1 10 9"),
    freq: "highcut-freq",
    on: "highcut-on",
    more: ["highcut-slope"],
  },
];
/** The points to drag for an effect. Without any, the curve is only shown. */
export const nodesOf = (def: EffectDef): Node[] => {
  if (def.id === "eq") return EQ;
  // A graphic equalizer has one parameter per frequency, named after it: "g250".
  return def.params.flatMap((p) => {
    const hz = Number(/^g(\d+)$/.exec(p.id)?.[1]);
    return hz ? [{ id: p.id, label: p.label, mark: "", hz, gain: p.id }] : [];
  });
};
export const paramsOf = (n: Node) =>
  [n.on, n.freq, n.gain, n.q, ...(n.more ?? [])].filter((x) => x !== undefined);

const RANGE = 24,
  MARKS: [number, string][] = [
    [50, "50"],
    [200, "200"],
    [1000, "1k"],
    [5000, "5k"],
  ];
const yOf = (db: number, h: number) => h / 2 - (db / RANGE) * (h / 2 - 8);

/** What an effect does to each frequency, over the live spectrum, with points to drag. */
export function Curve({
  def,
  params,
  nodes,
  chosen,
  onChoose,
  onChange,
  onCommit,
}: {
  def: EffectDef;
  params: Params;
  nodes: Node[];
  chosen?: string;
  onChoose: (id: string) => void;
  onChange: (params: Params) => void;
  onCommit?: () => void;
}) {
  const rate = useStore((s) => s.project.rate),
    box = useRef<HTMLDivElement>(null),
    latest = useRef(params);
  latest.current = params;
  const spec = (id: string) => def.params.find((p) => p.id === id),
    value = (id: string) => latest.current[id] ?? spec(id)?.default ?? 0,
    write = (patch: Params) => {
      const fixed = Object.fromEntries(
        Object.entries(patch).map(([id, v]) => {
          const s = spec(id);
          return [id, s ? quantize(s, v) : v];
        }),
      );
      latest.current = { ...latest.current, ...fixed };
      onChange(latest.current);
    };
  const { ref, redraw } = useCanvas(
    (ctx, w, h) => {
      ctx.fillStyle = cssColor("var(--s-grid)");
      for (const db of [-12, 0, 12]) {
        ctx.globalAlpha = db ? 0.7 : 1;
        ctx.fillRect(0, Math.round(yOf(db, h)), w, db ? 1 : 1.5);
      }
      ctx.globalAlpha = 1;
      ctx.font = `10px ${getComputedStyle(ctx.canvas).fontFamily}`;
      ctx.textBaseline = "bottom";
      for (const [hz, label] of MARKS) {
        const x = Math.round(hzToX(hz, w));
        ctx.fillStyle = cssColor("var(--s-grid)");
        ctx.fillRect(x, 0, 1, h);
        ctx.fillStyle = cssColor("var(--w-ink-soft)");
        ctx.fillText(label, x + 3, h - 1);
      }
      ctx.fillText("+12", 3, yOf(12, h) - 1);
      ctx.fillText("-12", 3, yOf(-12, h) - 1);
      ctx.beginPath();
      ctx.moveTo(0, h + 2);
      traceSpectrum(ctx, w, (db) => Math.min(h + 2, (db / -90) * h));
      ctx.lineTo(w, h + 2);
      ctx.fillStyle = cssColor("var(--w-ink-soft)");
      ctx.globalAlpha = 0.22;
      ctx.fill();
      ctx.globalAlpha = 1;

      const freqs = Float32Array.from({ length: Math.ceil(w / 1.5) + 1 }, (_, i) =>
          Math.min(rate * 0.499, xToHz(i * 1.5, w)),
        ),
        db = def.response?.(params, rate, freqs) ?? new Float32Array(freqs.length);
      ctx.beginPath();
      db.forEach((v, i) => {
        ctx.lineTo(i * 1.5, clamp(yOf(v, h), -4, h + 4));
      });
      ctx.strokeStyle = ctx.fillStyle = cssColor("var(--w-accent)");
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.lineTo(w + 2, yOf(0, h));
      ctx.lineTo(-2, yOf(0, h));
      ctx.globalAlpha = 0.14;
      ctx.fill();
      ctx.globalAlpha = 1;
    },
    () => false,
  );
  useLive(redraw);

  const drag = (e: PointerEvent<HTMLButtonElement>, n: Node) => {
    if (e.button !== 0) return;
    const r = box.current!.getBoundingClientRect();
    let x = hzToX(n.freq ? value(n.freq) : LOW_HZ, r.width),
      gain = n.gain ? value(n.gain) : 0,
      q = n.q ? value(n.q) : 1,
      last = { x: e.clientX, y: e.clientY },
      moved = false;
    onChoose(n.id);
    followPointer(e, {
      move: (m) => {
        const dx = m.clientX - last.x,
          dy = m.clientY - last.y;
        last = { x: m.clientX, y: m.clientY };
        if (!dx && !dy) return;
        const patch: Params = {};
        if (m.shiftKey && n.q) {
          q = clamp(q * Math.exp(-dy / 40), 0.1, 18);
          patch[n.q] = q;
        } else {
          x += dx;
          gain = clamp(gain - (dy / (r.height / 2 - 8)) * RANGE, -RANGE, RANGE);
          if (n.freq) patch[n.freq] = xToHz(clamp(x, 0, r.width), r.width);
          if (n.gain) patch[n.gain] = gain;
        }
        // Moving a cut that is off is a wish to use it.
        if (n.on) patch[n.on] = 1;
        moved = true;
        write(patch);
      },
      end: () => {
        if (moved) onCommit?.();
      },
    });
  };
  const keys = (e: KeyboardEvent, n: Node) => {
    const across = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0,
      up = e.key === "ArrowDown" ? -1 : e.key === "ArrowUp" ? 1 : 0;
    if (across && n.freq) write({ [n.freq]: value(n.freq) * (e.shiftKey ? 1.01 : 1.06) ** across });
    else if (up && n.gain) write({ [n.gain]: value(n.gain) + up * (e.shiftKey ? 0.1 : 0.5) });
    else if ((e.key === "Delete" || e.key === "Backspace") && (n.gain || n.on))
      write({ [(n.gain ?? n.on) as string]: 0 });
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div className="fx-curve" ref={box}>
      <canvas ref={ref} />
      {nodes.map((n) => {
        const hz = n.freq ? value(n.freq) : (n.hz ?? 1000),
          gain = n.gain ? value(n.gain) : 0,
          words = [n.freq, n.gain]
            .flatMap((id) => (id ? [spec(id)] : []))
            .flatMap((s) => (s ? [formatValue(s, value(s.id))] : []))
            .join(", ");
        return (
          <button
            key={n.id}
            type="button"
            className={n.freq ? "fx-node" : "fx-node fx-node-plain"}
            data-idle={(n.on ? !value(n.on) : gain === 0) || undefined}
            aria-pressed={chosen === n.id}
            aria-label={`${n.label}, ${words}. Arrow keys change it, Delete resets it.`}
            title={`${n.label}: ${words}${n.q ? ". Hold Shift and drag to make it narrower" : ""}`}
            style={
              {
                left: `${clamp(Math.log(hz / LOW_HZ) / Math.log(HIGH_HZ / LOW_HZ), 0, 1) * 100}%`,
                "--up": gain / RANGE,
              } as CSSProperties
            }
            onPointerDown={(e) => drag(e, n)}
            onFocus={() => onChoose(n.id)}
            onKeyDown={(e) => keys(e, n)}
            onKeyUp={onCommit}
            onBlur={onCommit}
            onDoubleClick={() => {
              if (!n.gain && !n.on) return;
              write({ [(n.gain ?? n.on) as string]: 0 });
              onCommit?.();
            }}
          >
            {n.mark}
          </button>
        );
      })}
    </div>
  );
}

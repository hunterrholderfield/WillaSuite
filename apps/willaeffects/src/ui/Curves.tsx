import { type PointerEvent as RPointerEvent, useLayoutEffect, useRef, useState } from "react";
import { eachProp, findProp, sampleKeys, segmentProgress } from "../engine/anim";
import type { Prop, Scene } from "../engine/types";
import { defFor, labelFor, patchLayers } from "../state/actions";
import { get, set, setFrame, useStore } from "../state/store";
import { startDrag } from "./controls";

const PAD = { l: 56, r: 24, t: 22, b: 20 };
type Range = [number, number];

/**
 * Values to plot for a key or a moment. Colors, paths and text have no single number, so they
 * plot as progress: key 1 sits at 0, key 2 at 1, and so on.
 */
function valuesAt(prop: Prop, t: number): number[] {
  if (prop.type === "number") return [sampleKeys(prop, t) as number];
  if (prop.type === "vec2") return sampleKeys(prop, t) as number[];
  const i = prop.keys.findLastIndex((k) => k.t <= t);
  const a = prop.keys[i];
  const b = prop.keys[i + 1];
  return [Math.max(0, i) + (a && b ? segmentProgress(a, b, t) : 0)];
}

export function Curves({ scene }: { scene: Scene }) {
  const active = useStore((s) => s.activeProp);
  const frame = useStore((s) => s.frame);
  const picked = useStore((s) => s.keys);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<[number, number]>([800, 200]);
  const [frozen, setFrozen] = useState<Range | null>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize([el.clientWidth, el.clientHeight]));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layer = scene.layers.find((l) => l.id === active?.layerId);
  const prop = layer && active ? findProp(layer, active.path) : undefined;
  const choices = scene.layers.flatMap((l) =>
    eachProp(l)
      .filter(([, p]) => p.keys.length > 1)
      .map(([path]) => ({ l, path })),
  );
  const ready = !!(layer && prop && prop.keys.length > 1);

  const draw = () => {
    if (!layer || !prop || !active) return null;
    const keys = prop.keys;
    const first = keys[0].t;
    const last = keys[keys.length - 1].t;
    const margin = Math.max(2, (last - first) * 0.06);
    const [t0, t1] = [first - margin, last + margin];
    const plotW = Math.max(10, size[0] - PAD.l - PAD.r);
    const plotH = Math.max(10, size[1] - PAD.t - PAD.b);
    const steps = Math.min(500, Math.round(plotW / 2));
    const samples = Array.from(
      { length: steps + 1 },
      (_, i) => first + ((last - first) * i) / steps,
    );
    const series = samples.map((t) => valuesAt(prop, t));
    const flat = series.flat();
    let lo = Math.min(...flat);
    let hi = Math.max(...flat);
    if (hi - lo < 1e-6) {
      lo -= 1;
      hi += 1;
    }
    const room = (hi - lo) * 0.12;
    const [v0, v1] = frozen ?? [lo - room, hi + room];
    const x = (t: number) => PAD.l + ((t - t0) / (t1 - t0)) * plotW;
    const y = (v: number) => PAD.t + (1 - (v - v0) / (v1 - v0)) * plotH;
    const dt = (px: number) => (px / plotW) * (t1 - t0);
    const dv = (px: number) => (-px / plotH) * (v1 - v0);
    const numeric = prop.type === "number" || prop.type === "vec2";
    const def = defFor(layer, active.path);
    const patch = (fn: (keys: Prop["keys"]) => void) =>
      patchLayers(
        [layer.id],
        (l) => {
          const p = findProp(l, active.path);
          if (p) fn(p.keys);
        },
        "curve",
      );
    const begin = (e: RPointerEvent, move: (ev: PointerEvent, dx: number, dy: number) => void) => {
      e.stopPropagation();
      if (e.button || layer.locked) return;
      setFrozen([v0, v1]);
      startDrag(e, move, () => setFrozen(null));
    };

    const grid = niceSteps(v0, v1);
    return (
      <svg
        width={size[0]}
        height={size[1]}
        role="img"
        aria-label={`Curve of ${labelFor(layer, active.path)}`}
        onPointerDown={(e) => {
          const at = (ev: { clientX: number }) =>
            setFrame(
              t0 +
                dt(ev.clientX - box.current!.getBoundingClientRect().left - PAD.l) +
                layer.start -
                0.5,
            );
          at(e);
          startDrag(e, at);
        }}
      >
        {grid.map((v) => (
          <g key={v} className="grid">
            <line x1={PAD.l} x2={size[0] - PAD.r} y1={y(v)} y2={y(v)} />
            <text x={PAD.l - 8} y={y(v) + 4}>
              {Math.round(v * 100) / 100}
            </text>
          </g>
        ))}
        <line
          className="now"
          x1={x(frame - layer.start)}
          x2={x(frame - layer.start)}
          y1={PAD.t - 10}
          y2={size[1] - PAD.b}
        />
        {series[0].map((_, c) => (
          <polyline
            key={c}
            className={`curve c${c}`}
            points={samples.map((t, i) => `${x(t)},${y(series[i][c])}`).join(" ")}
          />
        ))}
        {keys.slice(0, -1).map((a, i) => {
          if (a.hold) return null;
          const b = keys[i + 1];
          const va = numeric ? ([a.v].flat() as number[]) : [i];
          const vb = numeric ? ([b.v].flat() as number[]) : [i + 1];
          // One curve shapes every component, so the handles go on the one that changes most.
          const c = va.length > 1 && Math.abs(vb[1] - va[1]) > Math.abs(vb[0] - va[0]) ? 1 : 0;
          const span = vb[c] - va[c];
          const handle = (which: "out" | "in") => {
            const h = which === "out" ? a.out : b.in;
            const from = which === "out" ? a : b;
            const base = which === "out" ? va[c] : vb[c];
            const hx = x(a.t + h[0] * (b.t - a.t));
            const hy = y(va[c] + h[1] * span);
            return (
              <g key={which} className="handle">
                <line x1={x(from.t)} y1={y(base)} x2={hx} y2={hy} />
                <circle
                  cx={hx}
                  cy={hy}
                  r="5"
                  onPointerDown={(e) =>
                    begin(e, (_ev, dx, dy) => {
                      const nx = Math.min(1, Math.max(0, h[0] + dt(dx) / (b.t - a.t)));
                      const ny =
                        Math.abs(span) < 1e-6
                          ? h[1]
                          : Math.min(3, Math.max(-2, h[1] + dv(dy) / span));
                      patch((ks) => {
                        const k = ks.find((q) => q.id === from.id);
                        if (k) k[which] = [nx, ny];
                      });
                    })
                  }
                >
                  <title>Drag to shape the easing</title>
                </circle>
              </g>
            );
          };
          return (
            <g key={a.id}>
              {handle("out")}
              {handle("in")}
            </g>
          );
        })}
        {keys.map((k, i) =>
          (numeric ? ([k.v].flat() as number[]) : [i]).map((v, c) => (
            <rect
              key={`${k.id}${c}`}
              className={`dot c${c}${picked.some((p) => p.keyId === k.id) ? " on" : ""}`}
              x={x(k.t) - 5}
              y={y(v) - 5}
              width="10"
              height="10"
              transform={`rotate(45 ${x(k.t)} ${y(v)})`}
              onPointerDown={(e) => {
                set({
                  keys: [{ layerId: layer.id, path: active.path, keyId: k.id }],
                  ...(get().selection.includes(layer.id) ? {} : { selection: [layer.id] }),
                });
                const min = i ? keys[i - 1].t + 1 : -Infinity;
                const max = i < keys.length - 1 ? keys[i + 1].t - 1 : Infinity;
                begin(e, (ev, dx, dy) =>
                  patch((ks) => {
                    const q = ks.find((z) => z.id === k.id);
                    if (!q) return;
                    if (!ev.shiftKey || Math.abs(dx) > Math.abs(dy))
                      q.t = Math.min(max, Math.max(min, Math.round(k.t + dt(dx))));
                    if (numeric && (!ev.shiftKey || Math.abs(dy) >= Math.abs(dx))) {
                      const nv = Math.min(
                        def?.max ?? Infinity,
                        Math.max(def?.min ?? -Infinity, Math.round((v + dv(dy)) * 100) / 100),
                      );
                      q.v = Array.isArray(k.v) ? k.v.map((o, j) => (j === c ? nv : o)) : nv;
                    }
                  }),
                );
              }}
            >
              <title>{`Frame ${k.t + layer.start}`}</title>
            </rect>
          )),
        )}
      </svg>
    );
  };

  return (
    <div className="curves">
      <nav aria-label="Animated properties">
        {choices.map(({ l, path }) => (
          <button
            type="button"
            key={l.id + path}
            aria-current={active?.layerId === l.id && active.path === path}
            onClick={() =>
              set({
                activeProp: { layerId: l.id, path },
                selection: [l.id],
                keys: [],
                activeMask: null,
              })
            }
          >
            <b>{l.name}</b> {labelFor(l, path)}
          </button>
        ))}
        {!choices.length && (
          <p className="note">Properties with two or more keyframes show up here.</p>
        )}
      </nav>
      <div className="plot" ref={box}>
        {ready ? (
          draw()
        ) : (
          <p className="blank">Pick a property on the left to see and shape its curve.</p>
        )}
        {ready && prop!.type === "vec2" && (
          <div className="legend">
            <span className="c0">X</span>
            <span className="c1">Y</span>
          </div>
        )}
      </div>
    </div>
  );
}

function niceSteps(lo: number, hi: number): number[] {
  const raw = (hi - lo) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi && out.length < 20; v += step) out.push(v);
  return out;
}

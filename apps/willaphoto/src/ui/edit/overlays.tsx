import { useState } from "react";
import type { Engine } from "../../engine/engine";
import { neutralize, toLab } from "../../model/color";
import { MAX_HEALS, nextId } from "../../model/edits";
import { cropOf } from "../../model/geometry";
import type { Edits, Heal, Mask, Point, Shape, Stroke } from "../../model/types";
import { edit, settle, sketch } from "../../state/actions";
import { get, say, set, useApp } from "../../state/store";
import { drag } from "../stage/drag";
import type { Space } from "../stage/space";
import { type Grip, moveCrop, sizeCrop } from "./crop";

interface Props {
  space: Space;
  engine: Engine | null;
  edits: Edits;
}

/** Where a press landed inside the tool layer. */
const spotOf = (e: { clientX: number; clientY: number }, el: Element): Point => {
  const r = (el.closest(".stage-tools") ?? el).getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
};

/* ---------- crop ---------- */

const grips: [Grip, string][] = [
  [[-1, -1], "nwse"],
  [[0, -1], "ns"],
  [[1, -1], "nesw"],
  [[1, 0], "ew"],
  [[1, 1], "nwse"],
  [[0, 1], "ns"],
  [[-1, 1], "nesw"],
  [[-1, 0], "ew"],
];

export function CropTool({ space: s, edits }: Props) {
  const crop = cropOf(s.size, edits),
    [x0, y0] = s.fromStage((crop.x - 0.5) * s.up.w, (crop.y - 0.5) * s.up.h),
    w = crop.w * s.up.w * s.zoom,
    h = crop.h * s.up.h * s.zoom,
    share = (dx: number, dy: number): Point => [dx / s.zoom / s.up.w, dy / s.zoom / s.up.h];
  return (
    <svg
      className="crop-tool"
      aria-label="Crop"
      role="application"
      data-testid="crop"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const [px, py] = spotOf(e, e.currentTarget),
          inside = px > x0 && px < x0 + w && py > y0 && py < y0 + h;
        if (inside)
          return drag(e, {
            move: (dx, dy) =>
              sketch({ crop: moveCrop(s.size, edits, crop, ...share(dx, dy)) }, "Crop"),
            end: settle,
          });
        // Outside of the crop, dragging turns the photo.
        const cx = x0 + w / 2,
          cy = y0 + h / 2,
          from = Math.atan2(py - cy, px - cx);
        drag(e, {
          move: (dx, dy) => {
            let by = ((Math.atan2(py + dy - cy, px + dx - cx) - from) * 180) / Math.PI;
            if (by > 180) by -= 360;
            if (by < -180) by += 360;
            const angle = Math.max(-45, Math.min(45, edits.angle + by));
            sketch({ angle: Math.round(angle * 10) / 10 }, "Straighten");
          },
          end: settle,
        });
      }}
    >
      <path
        className="shade"
        fillRule="evenodd"
        d={`M-9 -9H9999V9999H-9ZM${x0} ${y0}V${y0 + h}H${x0 + w}V${y0}Z`}
      />
      <path
        className="thirds"
        d={`M${x0 + w / 3} ${y0}v${h}M${x0 + (w * 2) / 3} ${y0}v${h}M${x0} ${y0 + h / 3}h${w}M${x0} ${y0 + (h * 2) / 3}h${w}`}
      />
      <rect className="edge" x={x0} y={y0} width={w} height={h} />
      {grips.map(([g, cursor]) => (
        <g
          key={g.join()}
          className="grip"
          style={{ cursor: `${cursor}-resize` }}
          transform={`translate(${x0 + ((g[0] + 1) / 2) * w} ${y0 + ((g[1] + 1) / 2) * h})`}
          data-testid={`grip${g.join()}`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            drag(e, {
              move: (dx, dy) =>
                sketch({ crop: sizeCrop(s.size, edits, crop, g, ...share(dx, dy)) }, "Crop"),
              end: settle,
            });
          }}
        >
          <rect x={-14} y={-14} width={28} height={28} fill="transparent" />
          <rect className="knob" x={-5} y={-5} width={10} height={10} rx={2} />
        </g>
      ))}
    </svg>
  );
}

/* ---------- masks ---------- */

const putMask = (id: number, part: Partial<Mask> | ((m: Mask) => Partial<Mask>), label = "Mask") =>
  sketch(
    (e) => ({
      masks: e.masks.map((m) =>
        m.id === id ? { ...m, ...(typeof part === "function" ? part(m) : part) } : m,
      ),
    }),
    label,
    `mask${id}`,
  );

function Knob({
  at: [x, y],
  name,
  onMove,
}: {
  at: Point;
  name: string;
  onMove: (to: Point) => void;
}) {
  return (
    <g
      className="grip"
      data-testid={`knob-${name}`}
      transform={`translate(${x} ${y})`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        drag(e, { move: (dx, dy) => onMove([x + dx, y + dy]), end: settle });
      }}
    >
      <circle r={14} fill="transparent" />
      <circle className="knob" r={6} />
    </g>
  );
}

function Fade({
  shape: s,
  space,
  id,
}: {
  shape: Shape & { kind: "linear" };
  space: Space;
  id: number;
}) {
  const a = space.fromSpot(s.x0, s.y0),
    b = space.fromSpot(s.x1, s.y1),
    len = Math.max(1, Math.hypot(b[0] - a[0], b[1] - a[1])),
    nx = (-(b[1] - a[1]) / len) * 4000,
    ny = ((b[0] - a[0]) / len) * 4000,
    middle: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
    put = (p: Point, q: Point) => {
      const [x0, y0] = space.toSpot(...p),
        [x1, y1] = space.toSpot(...q);
      putMask(id, { shape: { kind: "linear", x0, y0, x1, y1 } });
    };
  return (
    <>
      {[a, middle, b].map(([x, y], i) => (
        <path
          key={["start", "middle", "end"][i]}
          className={i === 1 ? "guide is-soft" : "guide"}
          d={`M${x - nx} ${y - ny}L${x + nx} ${y + ny}`}
        />
      ))}
      <Knob at={a} name="start" onMove={(p) => put(p, b)} />
      <Knob at={b} name="end" onMove={(p) => put(a, p)} />
      <Knob
        at={middle}
        name="middle"
        onMove={([x, y]) => {
          const dx = x - middle[0],
            dy = y - middle[1];
          put([a[0] + dx, a[1] + dy], [b[0] + dx, b[1] + dy]);
        }}
      />
    </>
  );
}

function Oval({
  shape: s,
  space,
  id,
}: {
  shape: Shape & { kind: "radial" };
  space: Space;
  id: number;
}) {
  const turn = (s.angle * Math.PI) / 180,
    c = Math.cos(turn),
    n = Math.sin(turn),
    at = (a: number, b: number): Point =>
      space.fromSpot(s.x + a * s.rx * c - b * s.ry * n, s.y + a * s.rx * n + b * s.ry * c),
    ring = Array.from({ length: 65 }, (_, i) => {
      const t = (i / 64) * Math.PI * 2;
      return `${i ? "L" : "M"}${at(Math.cos(t), Math.sin(t)).join(" ")}`;
    }).join(""),
    put = (part: Partial<typeof s>) => putMask(id, { shape: { ...s, ...part } }),
    away = (p: Point) => {
      const [x, y] = space.toSpot(...p);
      return [x - s.x, y - s.y] as const;
    };
  return (
    <>
      <path className="guide" d={`${ring}Z`} />
      <Knob
        at={space.fromSpot(s.x, s.y)}
        name="middle"
        onMove={(p) => {
          const [x, y] = space.toSpot(...p);
          put({ x, y });
        }}
      />
      {[1, -1].map((side) => (
        <Knob
          key={`x${side}`}
          at={at(side, 0)}
          name={side > 0 ? "right" : "left"}
          onMove={(p) => {
            const [x, y] = away(p);
            put({
              rx: Math.max(0.005, Math.hypot(x, y)),
              angle: (Math.atan2(y * side, x * side) * 180) / Math.PI,
            });
          }}
        />
      ))}
      {[1, -1].map((side) => (
        <Knob
          key={`y${side}`}
          at={at(0, side)}
          name={side > 0 ? "bottom" : "top"}
          onMove={(p) => {
            const [x, y] = away(p);
            put({ ry: Math.max(0.005, Math.abs(-x * n + y * c)) });
          }}
        />
      ))}
    </>
  );
}

export function MaskTool({ space, edits }: Props) {
  const id = useApp((s) => s.mask),
    brush = useApp((s) => s.brush),
    [at, setAt] = useState<Point | null>(null),
    mask = edits.masks.find((m) => m.id === id);
  if (!mask) return null;
  const painting = mask.shape.kind === "brush" || brush.on,
    radius = brush.size / 200;
  return (
    <svg
      className={`mask-tool ${painting ? "is-painting" : ""}`}
      role="application"
      aria-label={painting ? "Paint the mask" : "Shape of the mask"}
      data-testid="mask"
      onPointerMove={(e) => painting && setAt(spotOf(e, e.currentTarget))}
      onPointerLeave={() => setAt(null)}
      onPointerDown={(e) => {
        if (e.button !== 0 || !painting) return;
        const el = e.currentTarget,
          first = spotOf(e, el),
          points: number[] = [...space.toSpot(...first)],
          old = mask.strokes,
          stroke = (): Stroke => ({
            points: [...points],
            radius,
            feather: brush.feather,
            flow: brush.flow,
            // Alt turns the brush around for a moment.
            erase: brush.erase !== e.altKey,
          }),
          put = () => putMask(mask.id, { strokes: [...old, stroke()] }, "Paint mask");
        put();
        drag(e, {
          move: (_x, _y, m) => {
            // The browser bundles fast movements. Use all of them for round curves.
            const all = m.getCoalescedEvents?.() ?? [];
            for (const p of all.length ? all : [m]) points.push(...space.toSpot(...spotOf(p, el)));
            put();
          },
          end: settle,
        });
      }}
    >
      {!painting && mask.shape.kind === "linear" && (
        <Fade shape={mask.shape} space={space} id={mask.id} />
      )}
      {!painting && mask.shape.kind === "radial" && (
        <Oval shape={mask.shape} space={space} id={mask.id} />
      )}
      {painting && at && (
        <>
          <circle className="brush" cx={at[0]} cy={at[1]} r={radius * space.long} />
          <circle
            className="brush is-soft"
            cx={at[0]}
            cy={at[1]}
            r={radius * space.long * (1 - brush.feather / 100)}
          />
        </>
      )}
    </svg>
  );
}

/* ---------- repairs ---------- */

/** Looks around a spot for a place that resembles its surroundings. */
const findSource = (
  engine: Engine,
  edits: Edits,
  space: Space,
  x: number,
  y: number,
  r: number,
) => {
  const bare = { ...edits, heals: [] },
    look = (sx: number, sy: number) => {
      const [px, py] = space.fromSpot(sx, sy),
        [qx, qy] = space.toStage(px, py),
        full = Math.max(space.size.w, space.size.h);
      return toLab(engine.sample(bare, qx, qy, r * full * 0.7));
    },
    ring = (cx: number, cy: number, by: number) =>
      Array.from({ length: 6 }, (_, i) => {
        const a = (i / 6) * Math.PI * 2;
        return look(cx + Math.cos(a) * by, cy + Math.sin(a) * by);
      }),
    around = ring(x, y, r * 1.5),
    [wide, high] = [
      space.size.w / Math.max(space.size.w, space.size.h),
      space.size.h / Math.max(space.size.w, space.size.h),
    ];
  let best: Point = [x + r * 2.4 < wide - r ? x + r * 2.4 : x - r * 2.4, y],
    least = Number.POSITIVE_INFINITY;
  for (const far of [2.3, 3.6])
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2,
        cx = x + Math.cos(a) * r * far,
        cy = y + Math.sin(a) * r * far;
      if (cx < r || cy < r || cx > wide - r || cy > high - r) continue;
      const there = [look(cx, cy), ...ring(cx, cy, r * 1.1)],
        off = there.reduce((n, c, k) => {
          const o = around[k % 6];
          return n + Math.hypot(c[0] - o[0], c[1] - o[1], c[2] - o[2]);
        }, far * 0.004);
      if (off < least) {
        least = off;
        best = [cx, cy];
      }
    }
  return best;
};

export function HealTool({ space, engine, edits }: Props) {
  const chosen = useApp((s) => s.heal),
    spot = useApp((s) => s.spot),
    [at, setAt] = useState<Point | null>(null),
    radius = spot.size / 200,
    put = (id: number, part: Partial<Heal>) =>
      sketch(
        (e) => ({ heals: e.heals.map((h) => (h.id === id ? { ...h, ...part } : h)) }),
        "Repair",
        `heal${id}`,
      );
  return (
    <svg
      className="heal-tool"
      role="application"
      aria-label="Click on a spot to repair it"
      data-testid="heal"
      onPointerMove={(e) => setAt(e.target === e.currentTarget ? spotOf(e, e.currentTarget) : null)}
      onPointerLeave={() => setAt(null)}
      onPointerDown={(e) => {
        if (e.button !== 0 || !engine) return;
        if (edits.heals.length >= MAX_HEALS)
          return say(`A photo can have up to ${MAX_HEALS} repairs. WillaShop has no limit.`, true);
        const [x, y] = space.toSpot(...spotOf(e, e.currentTarget)),
          [fromX, fromY] = findSource(engine, edits, space, x, y, radius),
          id = nextId(edits.heals);
        edit(
          {
            heals: [
              ...edits.heals,
              {
                id,
                kind: spot.kind,
                x,
                y,
                fromX,
                fromY,
                radius,
                feather: spot.feather,
                opacity: spot.opacity,
              },
            ],
          },
          "Repair",
          "",
        );
        set({ heal: id });
      }}
    >
      {edits.heals.map((h) => {
        const [x, y] = space.fromSpot(h.x, h.y),
          [fx, fy] = space.fromSpot(h.fromX, h.fromY),
          r = Math.max(5, h.radius * space.long),
          on = h.id === chosen,
          pull = (to: "here" | "there") => (e: React.PointerEvent) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            set({ heal: h.id });
            drag(e, {
              move: (dx, dy) => {
                const [nx, ny] = to === "here" ? [x + dx, y + dy] : [fx + dx, fy + dy],
                  [px, py] = space.toSpot(nx, ny);
                put(h.id, to === "here" ? { x: px, y: py } : { fromX: px, fromY: py });
              },
              end: settle,
            });
          };
        return (
          <g key={h.id} className={on ? "repair is-on" : "repair"}>
            {on && (
              <>
                <path className="guide is-soft" d={`M${x} ${y}L${fx} ${fy}`} />
                <circle
                  className="from"
                  data-testid="heal-from"
                  cx={fx}
                  cy={fy}
                  r={r}
                  onPointerDown={pull("there")}
                />
              </>
            )}
            <circle className="to" cx={x} cy={y} r={r} onPointerDown={pull("here")} />
          </g>
        );
      })}
      {at && <circle className="brush" cx={at[0]} cy={at[1]} r={radius * space.long} />}
    </svg>
  );
}

/* ---------- picking a color ---------- */

export function PickTool({ space, engine, edits }: Props) {
  const what = useApp((s) => s.picking);
  return (
    <svg
      className="pick-tool"
      role="application"
      aria-label={what === "white" ? "Click on something gray" : "Click on a color"}
      data-testid="pick"
      onPointerDown={(e) => {
        if (e.button !== 0 || !engine) return;
        const [x, y] = space.toStage(...spotOf(e, e.currentTarget)),
          color = engine.sample(edits, x, y, 12 / space.zoom),
          source = engine.source;
        if (what === "white") {
          if (Math.max(...color) < 0.002) return say("That spot is too dark to judge.", true);
          edit(neutralize(source?.kelvin ?? 0, color), "White balance");
          return set({ picking: null });
        }
        const light = 2 ** (edits.exposure + (source?.baseline ?? 0)),
          [, a, b] = toLab([
            Math.min(1, color[0] * light),
            Math.min(1, color[1] * light),
            Math.min(1, color[2] * light),
          ]),
          id = get().mask;
        if (id !== null) putMask(id, { range: { kind: "color", a, b, reach: 0.05 } }, "Mask color");
        settle();
        set({ picking: null });
      }}
    />
  );
}

export { putMask };

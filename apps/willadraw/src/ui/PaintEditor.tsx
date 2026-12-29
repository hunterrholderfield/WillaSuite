import { Slider } from "@willasuite/ui";
import { useEffect, useRef, useState } from "react";
import type { Gradient, GradientStop, Paint } from "../model/types";
import { solid } from "../model/types";
import { addSwatch, removeSwatch } from "../state/actions";
import { beginGesture, endGesture, useStore } from "../state/store";
import { type Hsv, hexToHsv, hsvToHex, readHex, withAlpha } from "./color";
import { Icon } from "./icons";

/** Makes everything changed until the pointer is released a single undo step. */
export const asOneStep = () => {
  beginGesture();
  const end = () => {
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    endGesture();
  };
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
};
export const paintCss = (p: Paint): string => {
  if (p.type === "none") return "none";
  if (p.type === "solid") return withAlpha(p.color, p.alpha);
  const stops = [...p.stops]
    .sort((a, b) => a.offset - b.offset)
    .map((s) => `${withAlpha(s.color, s.alpha)} ${s.offset * 100}%`)
    .join(", ");
  return p.type === "linear"
    ? `linear-gradient(90deg, ${stops})`
    : `radial-gradient(circle, ${stops})`;
};
export const Chip = ({ paint, ring }: { paint: Paint; ring?: boolean }) => (
  <span className={`chip${paint.type === "none" ? " chip-none" : ""}${ring ? " chip-ring" : ""}`}>
    <span
      style={
        paint.type === "none"
          ? undefined
          : {
              background:
                paint.type === "solid"
                  ? `linear-gradient(${paintCss(paint)} 0 0)`
                  : paintCss(paint),
            }
      }
    />
  </span>
);

/** Follows the pointer inside an element, as fractions from 0 to 1. */
const track = (e: React.PointerEvent<HTMLElement>, fn: (x: number, y: number) => void) => {
  if (e.button !== 0) return;
  const el = e.currentTarget,
    r = el.getBoundingClientRect(),
    id = e.pointerId;
  const at = (ev: { clientX: number; clientY: number }) => {
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    fn(clamp((ev.clientX - r.left) / r.width), clamp((ev.clientY - r.top) / r.height));
  };
  asOneStep();
  el.setPointerCapture(id);
  at(e);
  const move = (ev: PointerEvent) => at(ev);
  const up = () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", up);
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
};

const ColorPicker = ({
  color,
  alpha,
  onChange,
}: {
  color: string;
  alpha: number;
  onChange(color: string, alpha: number): void;
}) => {
  // Hue and saturation are kept here too, because black and gray would otherwise forget them.
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(color)),
    [text, setText] = useState<string | null>(null);
  useEffect(() => {
    setHsv((h) => (hsvToHex(h) === color ? h : hexToHsv(color)));
  }, [color]);
  const swatches = useStore((s) => s.doc.swatches);
  const pick = (h: Hsv) => {
    setHsv(h);
    onChange(hsvToHex(h), alpha || 1);
  };
  const commit = () => {
    const h = text !== null && readHex(text);
    if (h) onChange(h, alpha || 1);
    setText(null);
  };
  const arrows = (e: React.KeyboardEvent, fn: (dx: number, dy: number) => Hsv) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[
      e.key
    ];
    if (d) {
      e.preventDefault();
      e.stopPropagation();
      pick(fn(d[0], d[1]));
    }
  };
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return (
    <div className="picker">
      <div
        className="shade"
        role="slider"
        tabIndex={0}
        aria-label="Shade"
        aria-valuenow={Math.round(hsv.v * 100)}
        aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
        style={{ backgroundColor: hsvToHex({ h: hsv.h, s: 1, v: 1 }) }}
        onKeyDown={(e) =>
          arrows(e, (x, y) => ({ ...hsv, s: clamp(hsv.s + x * 0.02), v: clamp(hsv.v + y * 0.02) }))
        }
        onPointerDown={(e) => track(e, (x, y) => pick({ h: hsv.h, s: x, v: 1 - y }))}
      >
        <span
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: color }}
        />
      </div>
      <div
        className="hue"
        role="slider"
        tabIndex={0}
        aria-label="Hue"
        aria-valuenow={Math.round(hsv.h)}
        aria-valuemin={0}
        aria-valuemax={360}
        onKeyDown={(e) => arrows(e, (x, y) => ({ ...hsv, h: (hsv.h + (x + y) * 3 + 360) % 360 }))}
        onPointerDown={(e) => track(e, (x) => pick({ ...hsv, h: Math.min(359.9, x * 360) }))}
      >
        <span style={{ left: `${(hsv.h / 360) * 100}%` }} />
      </div>
      <div className="hex-row">
        <label>
          Hex
          <input
            type="text"
            value={text ?? color}
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") setText(null);
            }}
          />
        </label>
        <div onPointerDown={asOneStep}>
          <Slider
            label="Opacity"
            value={Math.round(alpha * 100)}
            min={0}
            max={100}
            unit="%"
            onChange={(v) => onChange(color, v / 100)}
          />
        </div>
      </div>
      <div className="swatches">
        {swatches.map((c) => (
          <button
            type="button"
            key={c}
            style={{ background: c }}
            aria-label={`Use ${c}`}
            title={`${c}\nRight-click to remove`}
            onClick={() => onChange(c, alpha || 1)}
            onContextMenu={(e) => {
              e.preventDefault();
              removeSwatch(c);
            }}
          />
        ))}
        <button
          type="button"
          className="swatch-add"
          aria-label="Save this color"
          title="Save this color"
          onClick={() => addSwatch(color)}
        >
          <Icon name="plus" />
        </button>
      </div>
    </div>
  );
};

const GradientBar = ({
  g,
  at,
  setAt,
  onChange,
}: {
  g: Gradient;
  at: number;
  setAt(i: number): void;
  onChange(g: Gradient): void;
}) => {
  const live = useRef(g);
  live.current = g;
  const put = (stops: GradientStop[]) => onChange({ ...live.current, stops });
  const drag = (e: React.PointerEvent<HTMLElement>, i: number) => {
    e.stopPropagation();
    setAt(i);
    const bar = e.currentTarget.parentElement!.getBoundingClientRect(),
      el = e.currentTarget;
    asOneStep();
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) =>
      put(
        live.current.stops.map((s, k) =>
          k === i
            ? { ...s, offset: Math.min(1, Math.max(0, (ev.clientX - bar.left) / bar.width)) }
            : s,
        ),
      );
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  return (
    <div className="gradient">
      <div
        className="gradient-bar"
        title="Click to add a color"
        style={{ background: paintCss({ ...g, type: "linear" }) }}
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect(),
            offset = (e.clientX - r.left) / r.width;
          const near = [...g.stops].sort(
            (a, b) => Math.abs(a.offset - offset) - Math.abs(b.offset - offset),
          )[0];
          put([...g.stops, { ...near, offset }]);
          setAt(g.stops.length);
        }}
      >
        {g.stops.map((s, i) => (
          <button
            type="button"
            key={i}
            aria-label={`Color ${i + 1}`}
            aria-pressed={i === at}
            style={{ left: `${s.offset * 100}%`, background: s.color }}
            onPointerDown={(e) => drag(e, i)}
            onFocus={() => setAt(i)}
            onKeyDown={(e) => {
              if ((e.key === "Delete" || e.key === "Backspace") && g.stops.length > 2) {
                e.stopPropagation();
                put(g.stops.filter((_, k) => k !== i));
                setAt(0);
              }
            }}
          />
        ))}
      </div>
      <button
        type="button"
        className="mini"
        disabled={g.stops.length < 3}
        title="Remove this color"
        aria-label="Remove this color"
        onClick={() => {
          put(g.stops.filter((_, k) => k !== at));
          setAt(0);
        }}
      >
        <Icon name="trash" />
      </button>
    </div>
  );
};

const KINDS = [
  ["none", "None"],
  ["solid", "Solid"],
  ["linear", "Linear"],
  ["radial", "Radial"],
] as const;
export const PaintEditor = ({
  paint,
  onChange,
  fallback,
}: {
  paint: Paint;
  onChange(p: Paint): void;
  fallback: string;
}) => {
  const [stop, setStop] = useState(0);
  const gradient = paint.type === "linear" || paint.type === "radial" ? paint : null;
  const at = gradient ? Math.min(stop, gradient.stops.length - 1) : 0;
  const color =
    paint.type === "solid" ? paint.color : gradient ? gradient.stops[0].color : fallback;
  const change = (kind: Paint["type"]) => {
    if (kind === paint.type) return;
    if (kind === "none") onChange({ type: "none" });
    else if (kind === "solid") onChange(solid(color));
    else
      onChange({
        type: kind,
        stops: gradient?.stops ?? [
          { offset: 0, color, alpha: 1 },
          { offset: 1, color: color === "#ffffff" ? "#1fae8f" : "#ffffff", alpha: 1 },
        ],
        ...(kind === "linear"
          ? { from: { x: 0, y: 0.5 }, to: { x: 1, y: 0.5 } }
          : { from: { x: 0.5, y: 0.5 }, to: { x: 1, y: 0.5 } }),
      });
  };
  return (
    <div className="paint">
      <fieldset className="kinds" aria-label="Paint">
        {KINDS.map(([k, label]) => (
          <button type="button" key={k} aria-pressed={paint.type === k} onClick={() => change(k)}>
            {label}
          </button>
        ))}
      </fieldset>
      {gradient && <GradientBar g={gradient} at={at} setAt={setStop} onChange={onChange} />}
      {gradient && (
        <ColorPicker
          color={gradient.stops[at].color}
          alpha={gradient.stops[at].alpha}
          onChange={(c, alpha) =>
            onChange({
              ...gradient,
              stops: gradient.stops.map((s, i) => (i === at ? { ...s, color: c, alpha } : s)),
            })
          }
        />
      )}
      {paint.type === "solid" && (
        <ColorPicker
          color={paint.color}
          alpha={paint.alpha}
          onChange={(c, alpha) => onChange(solid(c, alpha))}
        />
      )}
    </div>
  );
};

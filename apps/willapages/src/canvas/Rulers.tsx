import { useEffect, useRef, useState } from "react";
import type { Unit } from "../model/types";
import { useStore } from "../state/store";
import { onThemeChange } from "./colors";
import { startDrag } from "./drag";
import { placeOf, UNIT } from "./live";
import { dragGuide } from "./tools";

export const RULER = 20;

/** Distance between numbers, in the unit, and how many parts it has, so that they are easy to read at a zoom. */
export const rulerStep = (unit: Unit, z: number): { step: number; parts: number } => {
  const least = 56 / (UNIT[unit] * z);
  if (unit === "in" && least <= 1) {
    const step = [1 / 32, 1 / 16, 1 / 8, 1 / 4, 1 / 2, 1].find((s) => s >= least) ?? 1;
    return { step, parts: step === 1 ? 8 : 4 };
  }
  const p = 10 ** Math.floor(Math.log10(least));
  const k = [1, 2, 5, 10].find((n) => n * p >= least * 0.999) ?? 10;
  return { step: k * p, parts: k === 2 ? 4 : 5 };
};

const Ruler = ({ axis }: { axis: "x" | "y" }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const view = useStore((s) => s.view),
    size = useStore((s) => s.viewport),
    unit = useStore((s) => s.doc.setup.unit),
    base = useStore((s) => s.base),
    // Pages move on the pasteboard when others are added, so the whole document counts.
    zero = useStore((s) => (s.doc && s.base !== undefined ? placeOf(s.page)[axis] : 0));
  const [theme, setTheme] = useState(0);
  useEffect(() => onThemeChange(() => setTheme((n) => n + 1)), []);
  const len = axis === "x" ? size.w : size.h;
  useEffect(() => {
    const el = ref.current,
      c = el?.getContext("2d");
    if (!el || !c || !len) return;
    const d = window.devicePixelRatio || 1,
      off = view[axis] + zero * view.z;
    el.width = Math.round((axis === "x" ? len : RULER) * d);
    el.height = Math.round((axis === "x" ? RULER : len) * d);
    c.scale(d, d);
    const look = getComputedStyle(el);
    c.strokeStyle = look.outlineColor;
    c.fillStyle = look.color;
    c.font = "9.5px system-ui, sans-serif";
    const { step, parts } = rulerStep(unit, view.z),
      gap = (step / parts) * UNIT[unit] * view.z;
    c.beginPath();
    for (let i = Math.floor(-off / gap); i * gap + off < len; i++) {
      const at = Math.round(i * gap + off) + 0.5,
        major = i % parts === 0;
      const tick = major ? 5 : RULER - (parts > 4 || i % (parts / 2) ? 4 : 7);
      if (axis === "x") {
        c.moveTo(at, RULER);
        c.lineTo(at, tick);
      } else {
        c.moveTo(RULER, at);
        c.lineTo(tick, at);
      }
      if (!major) continue;
      const text = String(+((i / parts) * step).toFixed(5));
      if (axis === "x") c.fillText(text, at + 3, 10.5);
      else {
        c.save();
        c.translate(10.5, at - 3);
        c.rotate(-Math.PI / 2);
        c.fillText(text, 0, 0);
        c.restore();
      }
    }
    c.stroke();
  }, [view, len, axis, unit, zero, theme]);
  return (
    <canvas
      ref={ref}
      className={`cv-ruler cv-ruler-${axis}`}
      data-guides={!base}
      style={axis === "x" ? { width: len, height: RULER } : { width: RULER, height: len }}
      onPointerDown={(e) => {
        e.stopPropagation();
        // The top ruler makes horizontal guides. A base page has none of its own.
        if (e.button === 0 && !base) startDrag(e.nativeEvent, dragGuide(axis === "x" ? "y" : "x"));
      }}
    />
  );
};
export const Rulers = () => (
  <>
    <Ruler axis="x" />
    <Ruler axis="y" />
    <div className="cv-mark cv-mark-x" />
    <div className="cv-mark cv-mark-y" />
    <div className="cv-ruler-corner" />
  </>
);

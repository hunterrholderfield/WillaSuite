import { useEffect, useRef } from "react";
import { newId } from "../model/types";
import { beginGesture, edit, endGesture, useStore } from "../state/store";
import { toDoc } from "./tools";

export const RULER = 20;
const stepFor = (z: number) => {
  const raw = 70 / z,
    p = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 5, 10].find((k) => k * p >= raw) ?? 10) * p;
};

const Ruler = ({ axis }: { axis: "x" | "y" }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const view = useStore((s) => s.view),
    size = useStore((s) => s.viewport),
    theme = useStore((s) => s.theme);
  const len = axis === "x" ? size.w : size.h;
  useEffect(() => {
    const el = ref.current,
      c = el?.getContext("2d");
    if (!el || !c || !len) return;
    const d = window.devicePixelRatio || 1,
      off = axis === "x" ? view.x : view.y;
    el.width = (axis === "x" ? len : RULER) * d;
    el.height = (axis === "x" ? RULER : len) * d;
    c.scale(d, d);
    const look = getComputedStyle(el);
    c.strokeStyle = look.outlineColor;
    c.fillStyle = look.color;
    c.font = "9.5px system-ui, sans-serif";
    const step = stepFor(view.z),
      minor = step / 5;
    c.beginPath();
    for (let i = Math.floor(-off / view.z / minor); i * minor * view.z + off < len; i++) {
      const at = Math.round(i * minor * view.z + off) + 0.5,
        major = i % 5 === 0;
      if (axis === "x") {
        c.moveTo(at, RULER);
        c.lineTo(at, major ? 6 : RULER - 4);
      } else {
        c.moveTo(RULER, at);
        c.lineTo(major ? 6 : RULER - 4, at);
      }
      if (major) {
        const label = String(+(i * minor).toFixed(2));
        if (axis === "x") c.fillText(label, at + 3, 11);
        else {
          c.save();
          c.translate(11, at - 3);
          c.rotate(-Math.PI / 2);
          c.fillText(label, 0, 0);
          c.restore();
        }
      }
    }
    c.stroke();
  }, [view, len, axis, theme]);

  // Dragging out of a ruler makes a guide. The top ruler makes horizontal ones.
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const id = newId(),
      kind = axis === "x" ? "y" : "x",
      host = ref.current!.parentElement!.getBoundingClientRect();
    beginGesture();
    const move = (ev: PointerEvent) => {
      const p = toDoc({ x: ev.clientX - host.left, y: ev.clientY - host.top });
      const inside = kind === "x" ? ev.clientX - host.left > RULER : ev.clientY - host.top > RULER;
      edit((d) => ({
        ...d,
        guides: [
          ...d.guides.filter((g) => g.id !== id),
          ...(inside
            ? [{ id, axis: kind as "x" | "y", pos: Math.round(p[kind as "x" | "y"]) }]
            : []),
        ],
      }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      endGesture();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <canvas
      ref={ref}
      className={`ruler ruler-${axis}`}
      onPointerDown={down}
      style={axis === "x" ? { width: len, height: RULER } : { width: RULER, height: len }}
    />
  );
};
export const Rulers = () => (
  <>
    <Ruler axis="x" />
    <Ruler axis="y" />
    <div className="ruler-corner" />
  </>
);

import type { Edits, Wheel as Value } from "../../model/types";
import { edit, settle, sketch } from "../../state/actions";
import { Range } from "../controls";
import { drag } from "../stage/drag";

const disc = `conic-gradient(${Array.from({ length: 13 }, (_, i) => `oklch(0.7 0.14 ${(450 - i * 30) % 360})`).join(",")})`;

type Key = "gradeShadows" | "gradeMids" | "gradeHighlights" | "gradeAll";

/** Pull the dot toward a color to tint that part of the photo. */
export function Wheel({ name, at, edits }: { name: string; at: Key; edits: Edits }) {
  const { hue, sat, lum } = edits[at],
    put = (v: Partial<Value>) => sketch((e) => ({ [at]: { ...e[at], ...v } }), "Color grading", at),
    a = (hue * Math.PI) / 180;
  return (
    <div className="wheel">
      <span className="name">{name}</span>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the two sliders below do the same. */}
      <div
        className="disc"
        data-testid={at}
        style={{ "--disc": disc } as React.CSSProperties}
        onDoubleClick={() => edit({ [at]: { hue: 0, sat: 0, lum } }, "Color grading")}
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect(),
            to = (x: number, y: number) => {
              const dx = (x - r.left - r.width / 2) / (r.width / 2),
                dy = -(y - r.top - r.height / 2) / (r.height / 2);
              put({
                hue: Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360),
                sat: Math.round(Math.min(1, Math.hypot(dx, dy)) * 100),
              });
            };
          drag(e, { move: (_x, _y, m) => to(m.clientX, m.clientY), end: settle });
        }}
      >
        <i
          style={{
            left: `${50 + Math.cos(a) * sat * 0.5}%`,
            top: `${50 - Math.sin(a) * sat * 0.5}%`,
            background: sat ? `oklch(0.7 ${sat * 0.0014} ${hue})` : undefined,
          }}
        />
      </div>
      <div>
        <Range
          label="Hue"
          min={0}
          max={360}
          value={hue}
          text={(v) => `${v}°`}
          onSlide={(v) => put({ hue: v })}
        />
        <Range label="Strength" min={0} max={100} value={sat} onSlide={(v) => put({ sat: v })} />
        <Range label="Brightness" value={lum} onSlide={(v) => put({ lum: v })} />
      </div>
    </div>
  );
}

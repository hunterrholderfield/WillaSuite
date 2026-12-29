import "./meter.css";
import { useRef } from "react";
import { gainToDb, type Id, MIN_DB, trackById } from "../../model/types";
import { get, useStore } from "../../state/store";
import { dbToPos } from "../mix/levels";
import { cssColor, useCanvas } from "../time/canvas";
import { activePlayer, clearClipped, levelOf, markClipped, useClipped, useLive } from "./loop";

/** In dB per second. */
const FALL = 24,
  HOLD = 1.2;
const never = () => false;

/**
 * Left and right levels of a track or "main", on the same scale as the faders. The solid part is the
 * average level, the pale part the peak and the line the highest recent peak.
 */
export function LevelMeter({
  id,
  direction = "up",
}: {
  id: Id | "main";
  direction?: "up" | "right";
}) {
  const state = useRef({ peak: [-99, -99], rms: [-99, -99], hold: [-99, -99], age: [0, 0], at: 0 }),
    over = useClipped((s) => !!s.over[id]),
    name = useStore((s) => (id === "main" ? "Main" : trackById(s.project, id)?.name)),
    up = direction === "up";
  const { ref, redraw } = useCanvas((ctx, width, height) => {
    const { peak, rms, hold } = state.current,
      length = up ? height : width,
      thick = ((up ? width : height) - 1) / 2,
      bar = (ch: number, from: number, to: number) => {
        const at = ch * (thick + 1);
        if (to <= from) return;
        if (up) ctx.fillRect(at, height - to, thick, to - from);
        else ctx.fillRect(from, at, to - from, thick);
      },
      zones: [string, number, number][] = [
        ["var(--s-good)", 0, dbToPos(-12) * length],
        ["var(--s-warm)", dbToPos(-12) * length, dbToPos(-3) * length],
        ["var(--s-hot)", dbToPos(-3) * length, length],
      ];
    for (let ch = 0; ch < 2; ch++) {
      ctx.fillStyle = cssColor("var(--w-sunken)");
      bar(ch, 0, length);
      const p = dbToPos(peak[ch]) * length,
        r = dbToPos(rms[ch]) * length;
      for (const [color, from, to] of zones) {
        ctx.fillStyle = cssColor(color);
        ctx.globalAlpha = 0.45;
        bar(ch, from, Math.min(to, p));
        ctx.globalAlpha = 1;
        bar(ch, from, Math.min(to, r));
      }
      if (hold[ch] > MIN_DB) {
        const h = dbToPos(hold[ch]) * length;
        ctx.fillStyle = cssColor(hold[ch] > -3 ? "var(--s-hot)" : "var(--w-ink-soft)");
        bar(ch, Math.max(0, h - 1.5), h);
      }
    }
  }, never);
  useLive(() => {
    const now = performance.now(),
      s = state.current,
      // After a pause the first frame counts as a short one.
      dt = Math.min(0.1, (now - s.at) / 1000),
      m = levelOf(id);
    s.at = now;
    let moving = false;
    for (let ch = 0; ch < 2; ch++) {
      const peak = m ? gainToDb(m.peak[ch]) : -99,
        rms = m ? gainToDb(m.rms[ch]) : -99,
        before = s.peak[ch] + s.rms[ch] + s.hold[ch];
      if (m && m.peak[ch] > 1) markClipped(id);
      s.peak[ch] = Math.max(-99, peak, s.peak[ch] - FALL * dt);
      s.rms[ch] = Math.max(-99, rms, s.rms[ch] - FALL * dt);
      s.age[ch] += dt;
      if (s.peak[ch] >= s.hold[ch]) {
        s.hold[ch] = s.peak[ch];
        s.age[ch] = 0;
      } else if (s.age[ch] > HOLD) s.hold[ch] = Math.max(-99, s.hold[ch] - FALL * 2 * dt);
      moving ||= before !== s.peak[ch] + s.rms[ch] + s.hold[ch];
    }
    if (moving) redraw();
  });
  return (
    <div className={`lm lm-${direction}`}>
      <canvas ref={ref} />
      <button
        type="button"
        className="lm-clip"
        data-on={over || undefined}
        disabled={!over}
        aria-label={over ? `${name} was too loud. Clear the light` : `${name} is not too loud`}
        title={over ? "Too loud: the level went over 0 dB. Click to clear." : undefined}
        onClick={() => clearClipped(id)}
      />
    </div>
  );
}

/** How much an effect lowers the level right now. */
export function ReductionMeter({ effect }: { effect: Id }) {
  const bar = useRef<HTMLElement>(null),
    text = useRef<HTMLOutputElement>(null),
    shown = useRef(0);
  useLive(() => {
    const now = get().transport === "stopped" ? 0 : (activePlayer()?.reduction(effect) ?? 0);
    shown.current = Math.max(now, shown.current - 0.6, 0);
    if (bar.current) bar.current.style.scale = `${Math.min(1, shown.current / 24)} 1`;
    const label = `${shown.current.toFixed(1)} dB`;
    if (text.current && text.current.textContent !== label) text.current.textContent = label;
  });
  return (
    <div className="lm-reduction" title="How much this effect lowers the level">
      <span>Lowered by</span>
      <div>
        <i ref={bar} />
      </div>
      <output ref={text} aria-live="off">
        0.0 dB
      </output>
    </div>
  );
}

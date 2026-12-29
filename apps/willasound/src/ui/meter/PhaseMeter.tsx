import "./meter.css";
import { useRef } from "react";
import { cssColor, useCanvas } from "../time/canvas";
import { SCOPE, scope, useLive } from "./loop";

const never = () => false;

/**
 * How wide the main output is. The cloud is upright for mono and spreads out for stereo. The mark below
 * goes left when the channels cancel each other, which makes sound vanish on a single speaker.
 */
export function PhaseMeter() {
  const match = useRef(1);
  const { ref, redraw } = useCanvas((ctx, width, height) => {
    const { left, right } = scope(),
      foot = 16,
      size = Math.min(width, height - foot) / 2 - 2,
      cx = width / 2,
      cy = (height - foot) / 2;
    ctx.strokeStyle = cssColor("var(--s-grid)");
    ctx.beginPath();
    ctx.moveTo(cx, cy - size);
    ctx.lineTo(cx, cy + size);
    ctx.moveTo(cx - size, cy);
    ctx.lineTo(cx + size, cy);
    ctx.stroke();
    ctx.fillStyle = cssColor("var(--s-wave)");
    ctx.globalAlpha = 0.5;
    let lr = 0,
      ll = 0,
      rr = 0;
    for (let i = 0; i < SCOPE; i++) {
      const l = left[i],
        r = right[i];
      lr += l * r;
      ll += l * l;
      rr += r * r;
      if (i % 4 || (!l && !r)) continue;
      // Square roots bring quiet sound into view.
      const side = (r - l) / 2,
        mid = (l + r) / 2,
        far = Math.hypot(side, mid),
        k = (size * Math.sqrt(Math.min(1, far))) / far;
      ctx.fillRect(cx + side * k - 0.75, cy - mid * k - 0.75, 1.5, 1.5);
    }
    ctx.globalAlpha = 1;
    const now = ll * rr > 1e-12 ? lr / Math.sqrt(ll * rr) : 1;
    match.current += (now - match.current) * 0.15;
    const y = height - 8,
      x = 4 + ((match.current + 1) / 2) * (width - 8);
    ctx.fillStyle = cssColor("var(--w-sunken)");
    ctx.fillRect(0, y - 2, width, 4);
    ctx.fillStyle = cssColor("var(--s-grid)");
    ctx.fillRect(cx - 0.5, y - 5, 1, 10);
    ctx.fillStyle = cssColor(
      match.current < 0 ? "var(--s-hot)" : match.current < 0.3 ? "var(--s-warm)" : "var(--s-good)",
    );
    ctx.fillRect(x - 3, y - 5, 6, 10);
  }, never);
  useLive(redraw);
  return (
    <canvas
      ref={ref}
      className="lm-phase"
      role="img"
      aria-label="Stereo width of the main output"
      title="Upright means mono, wide means stereo. A red mark on the left means the channels cancel each other."
    />
  );
}

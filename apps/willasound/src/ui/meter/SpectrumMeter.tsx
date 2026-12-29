import "./meter.css";
import { cssColor, useCanvas } from "../time/canvas";
import { hzToX, traceSpectrum, useLive } from "./loop";

const FLOOR = -84;
const never = () => false;

/** The frequencies in the main output right now, from low on the left to high on the right. */
export function SpectrumMeter() {
  const { ref, redraw } = useCanvas((ctx, width, height) => {
    const y = (db: number) => Math.min(height + 2, (db / FLOOR) * height);
    ctx.font = `10px ${getComputedStyle(ctx.canvas).fontFamily}`;
    ctx.textBaseline = "bottom";
    ctx.textAlign = "center";
    for (const [hz, label] of [
      [100, "100"],
      [1000, "1k"],
      [10000, "10k"],
    ] as const) {
      const x = Math.round(hzToX(hz, width));
      ctx.fillStyle = cssColor("var(--s-grid)");
      ctx.fillRect(x, 0, 1, height - 13);
      ctx.fillStyle = cssColor("var(--w-ink-soft)");
      ctx.fillText(label, x, height - 1);
    }
    ctx.beginPath();
    ctx.moveTo(0, height);
    traceSpectrum(ctx, width, y);
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fillStyle = ctx.strokeStyle = cssColor("var(--s-wave)");
    ctx.globalAlpha = 0.28;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }, never);
  useLive(redraw);
  return (
    <canvas
      ref={ref}
      className="lm-spectrum"
      role="img"
      aria-label="Frequencies in the main output"
    />
  );
}

import { useEffect, useRef } from "react";
import type { Sequence } from "../../core/types";
import { type Box, drawSample } from "./samples";

/** A still from a sample sequence that plays while the pointer or the keyboard is on its button. */
export function Sample(p: {
  seq: Sequence;
  part?: Box;
  /** Frame shown at rest. */
  still: number;
  /** Frames played on hover. */
  play: [number, number];
  /** Changes when the picture has to be drawn again, for example after fonts load. */
  version?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { seq, part, still, version } = p;
  const [from, to] = p.play;

  useEffect(() => {
    const canvas = ref.current!;
    const button = canvas.closest("button")!;
    let raf = requestAnimationFrame(() => drawSample(canvas, seq, still, part));
    let began = 0;
    const tick = (now: number) => {
      began ||= now;
      // Rests on the last frame for a moment before it starts again.
      const frame = from + ((((now - began) / 1000) * 30) % (to - from + 18));
      drawSample(canvas, seq, Math.floor(Math.min(to, frame)), part);
      raf = requestAnimationFrame(tick);
    };
    const start = () => {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      cancelAnimationFrame(raf);
      began = 0;
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      if (button.matches(":hover, :focus-visible")) return;
      cancelAnimationFrame(raf);
      drawSample(canvas, seq, still, part);
    };
    button.addEventListener("pointerenter", start);
    button.addEventListener("focus", start);
    button.addEventListener("pointerleave", stop);
    button.addEventListener("blur", stop);
    return () => {
      cancelAnimationFrame(raf);
      button.removeEventListener("pointerenter", start);
      button.removeEventListener("focus", start);
      button.removeEventListener("pointerleave", stop);
      button.removeEventListener("blur", stop);
    };
  }, [seq, part, still, from, to, version]);

  return <canvas ref={ref} width={264} height={148} />;
}

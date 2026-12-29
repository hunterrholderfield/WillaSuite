/** Canvases that stay sharp and follow the theme. */
import { useCallback, useEffect, useRef } from "react";
import { type State, useStore } from "../../state/store";

const colors = new Map<string, string>(),
  drawers = new Set<() => void>();
let probe: HTMLElement | null = null;

/** The current value of a CSS color, such as "var(--s-wave)", in a form a canvas accepts. */
export const cssColor = (value: string): string => {
  const known = colors.get(value);
  if (known) return known;
  if (!probe) {
    probe = document.body.appendChild(document.createElement("i"));
    probe.hidden = true;
    const changed = () => {
      colors.clear();
      for (const draw of drawers) draw();
    };
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", changed);
    new MutationObserver(changed).observe(document.documentElement, {
      attributeFilter: ["data-theme", "style", "class"],
    });
  }
  probe.style.color = value;
  const color = getComputedStyle(probe).color;
  colors.set(value, color);
  return color;
};

export type Draw = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dpr: number,
) => void;

/**
 * Calls `draw` before the next frame when the canvas changes size, the theme changes, the component
 * renders, or `changed` says that a change of the store matters. Sizes are in CSS px. Many changes in
 * one frame draw once.
 */
export const useCanvas = (draw: Draw, changed: (s: State, old: State) => boolean) => {
  const ref = useRef<HTMLCanvasElement>(null),
    latest = useRef({ draw, changed }),
    frame = useRef(0);
  latest.current = { draw, changed };
  const redraw = useCallback(() => {
    frame.current ||= requestAnimationFrame(() => {
      frame.current = 0;
      const canvas = ref.current,
        ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) return;
      const dpr = window.devicePixelRatio || 1,
        { clientWidth: width, clientHeight: height } = canvas,
        w = Math.round(width * dpr),
        h = Math.round(height * dpr);
      if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      latest.current.draw(ctx, width, height, dpr);
    });
  }, []);
  useEffect(redraw);
  useEffect(() => {
    const stop = useStore.subscribe((s, old) => {
        if (latest.current.changed(s, old)) redraw();
      }),
      size = new ResizeObserver(redraw);
    if (ref.current) size.observe(ref.current);
    window.addEventListener("resize", redraw);
    // Text is measured and drawn with the app's fonts, which may arrive after the first frame.
    void document.fonts?.ready.then(redraw);
    drawers.add(redraw);
    return () => {
      stop();
      size.disconnect();
      window.removeEventListener("resize", redraw);
      drawers.delete(redraw);
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [redraw]);
  return { ref, redraw };
};

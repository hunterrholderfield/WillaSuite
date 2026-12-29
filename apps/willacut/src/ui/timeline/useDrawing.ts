import { type RefObject, useEffect } from "react";
import { media } from "../../engine/media";
import { type State, useStore } from "../../state/store";
import { onPalette } from "./palette";
import { useView, type View } from "./view";

const DOCUMENT = [
  "project",
  "selection",
  "transition",
  "keys",
  "zoom",
  "scrollX",
  "offline",
] as const satisfies (keyof State)[];
const VIEW = [
  "width",
  "layout",
  "preview",
  "landing",
  "snapAt",
  "marquee",
  "hover",
  "cutting",
  "dropOn",
] as const satisfies (keyof View)[];

/**
 * Redraws a canvas once per screen frame at most, and only when something it shows has changed.
 * The playhead is not on that list, so playing costs nothing here.
 */
export function useDrawing(
  ref: RefObject<HTMLCanvasElement | null>,
  draw: (canvas: HTMLCanvasElement) => void,
) {
  useEffect(() => {
    let frame = 0;
    const ask = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        if (ref.current) draw(ref.current);
      });
    };
    const stops = [
      useStore.subscribe((s, b) => {
        if (DOCUMENT.some((k) => s[k] !== b[k])) ask();
      }),
      useView.subscribe((s, b) => {
        if (VIEW.some((k) => s[k] !== b[k])) ask();
      }),
      media.subscribe(ask),
      onPalette(ask),
    ];
    document.fonts?.addEventListener("loadingdone", ask);
    ask();
    return () => {
      cancelAnimationFrame(frame);
      document.fonts?.removeEventListener("loadingdone", ask);
      for (const stop of stops) stop();
    };
  }, [ref, draw]);
}

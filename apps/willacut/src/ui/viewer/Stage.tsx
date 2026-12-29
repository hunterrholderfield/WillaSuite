import { type ReactNode, useEffect, useRef, useState } from "react";

export type Zoom = "fit" | number;
const PAD = 14;

/**
 * Holds a canvas that something else draws on. React sets its size on screen and nothing more, so
 * playback never passes through React.
 */
export function Stage(p: {
  width: number;
  height: number;
  zoom: Zoom;
  mount: (canvas: HTMLCanvasElement) => () => void;
  /** Drawn over the picture. `k` is screen px for each picture px. */
  over?: (k: number) => ReactNode;
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [room, setRoom] = useState<[number, number]>([0, 0]);
  const { mount } = p;

  useEffect(() => mount(canvas.current!), [mount]);
  useEffect(() => {
    const el = box.current!;
    // The outer size, because scroll bars would otherwise change the room they depend on.
    const measure = () => setRoom([el.offsetWidth, el.offsetHeight]);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const fit = Math.min((room[0] - PAD * 2) / p.width, (room[1] - PAD * 2) / p.height);
  const k = Math.max(0.01, p.zoom === "fit" ? fit : p.zoom);
  const size = { width: p.width * k, height: p.height * k };
  return (
    <div ref={box} className={p.zoom === "fit" ? "stage" : "stage zoomed"}>
      <div className="picture" style={size}>
        <canvas ref={canvas} />
        {room[0] > 0 && p.over?.(k)}
      </div>
      {p.children}
    </div>
  );
}

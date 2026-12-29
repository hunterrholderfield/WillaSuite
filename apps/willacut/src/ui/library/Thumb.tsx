import { useEffect, useRef } from "react";
import type { MediaRef } from "../../core/types";
import { media } from "../../engine/media";
import { Icon } from "../controls";
import { drawWave, fitCanvas } from "../viewer/wave";

/** A small picture of a file. Moving the pointer across it skims through the file. */
export function Thumb({ item, offline }: { item: MediaRef; offline: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const at = useRef<number | null>(null);
  const redraw = useRef(() => {});

  useEffect(() => {
    const draw = () => {
      const c = canvas.current;
      const ctx = c?.getContext("2d");
      if (!c || !ctx) return;
      if (item.kind === "audio") {
        const peaks = media.peaks(item.id);
        if (!peaks) return;
        fitCanvas(c);
        ctx.clearRect(0, 0, c.width, c.height);
        drawWave(ctx, peaks, 0, item.duration, getComputedStyle(c).color);
        return;
      }
      // A little way in, because many films open on black.
      const time = at.current ?? item.mark.in ?? Math.min(1, item.duration / 10);
      const picture = media.thumbnail(item.id, time);
      if (!picture) return;
      fitCanvas(c);
      ctx.clearRect(0, 0, c.width, c.height);
      const k = Math.min(c.width / item.width, c.height / item.height);
      const w = item.width * k;
      const h = item.height * k;
      ctx.drawImage(picture, (c.width - w) / 2, (c.height - h) / 2, w, h);
    };
    redraw.current = draw;
    draw();
    return media.subscribe(draw);
  }, [item]);

  return (
    <span
      className={`thumb ${item.kind}`}
      onPointerMove={(e) => {
        if (item.kind === "image" || offline) return;
        const box = e.currentTarget.getBoundingClientRect();
        const k = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
        at.current = k * item.duration;
        line.current!.style.left = `${k * 100}%`;
        redraw.current();
      }}
      onPointerLeave={() => {
        at.current = null;
        redraw.current();
      }}
    >
      {offline ? <Icon name="warn" /> : <canvas ref={canvas} />}
      {!offline && item.kind !== "image" && <span ref={line} className="skim" />}
    </span>
  );
}

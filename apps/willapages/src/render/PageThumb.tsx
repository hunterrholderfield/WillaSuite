import { useEffect, useRef } from "react";
import type { Id } from "../model/types";
import { get, useStore } from "../state/store";
import { onImages } from "./images";
import { pageSignature, paintPage, sameSignature } from "./paint";

/** A small picture of a page. It has no name of its own, so whatever holds it should have one. */
export const PageThumb = ({ surface, width }: { surface: Id; width: number }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const ratio = useStore((s) => s.doc.setup.h / s.doc.setup.w);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let last: unknown[] | null = null,
      seen = false,
      timer = 0;
    const paint = () => {
      timer = 0;
      const s = get(),
        { doc, proof } = s;
      const now = [...pageSignature(doc, surface, s), window.devicePixelRatio];
      if (sameSignature(last, now)) return;
      last = now;
      const dpr = window.devicePixelRatio || 1,
        ctx = el.getContext("2d");
      if (!ctx) return;
      el.width = Math.round(width * dpr);
      el.height = Math.round(width * dpr * (doc.setup.h / doc.setup.w));
      const scale = el.width / doc.setup.w;
      ctx.scale(scale, scale);
      paintPage(ctx, doc, surface, { scale, proof });
    };
    // Not on every step of a drag. The canvas itself comes first.
    const later = () => {
      if (seen && !timer) timer = window.setTimeout(paint, 150);
    };
    const io = new IntersectionObserver((e) => {
      const was = seen;
      seen = e[e.length - 1].isIntersecting;
      if (seen && !was) paint();
    });
    io.observe(el);
    const stop = useStore.subscribe((s, p) => {
      if (
        s.doc !== p.doc ||
        s.fontsRev !== p.fontsRev ||
        s.colorRev !== p.colorRev ||
        s.proof !== p.proof
      )
        later();
    });
    const stopImages = onImages(later);
    return () => {
      io.disconnect();
      stop();
      stopImages();
      clearTimeout(timer);
    };
  }, [surface, width]);
  return (
    <canvas
      ref={ref}
      className="page-thumb"
      style={{ display: "block", width, height: width * ratio, background: "#fff" }}
    />
  );
};

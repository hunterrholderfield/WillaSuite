/** A small picture of a page with everything that was added to it. */
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { pageToView, shownSize } from "../model/geometry";
import type { Page } from "../model/types";
import { MarkArt } from "./MarkArt";
import { draw, isCancelled, pageKey, viewPage } from "./sources";

export const Thumb = memo(({ page, size }: { page: Page; size: number }) => {
  const box = useRef<HTMLSpanElement>(null),
    paper = useRef<HTMLSpanElement>(null),
    [near, setNear] = useState(false);
  const s = shownSize(page.view, page.turn),
    scale = size / Math.max(s.w, s.h);
  const key = pageKey(page);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const o = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: "300px" });
    o.observe(el);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let off = false,
      stop = () => {};
    void (async () => {
      const p = await viewPage(page);
      if (off || !p) return;
      const job = draw(p, scale * Math.min(2, window.devicePixelRatio || 1), page.turn);
      stop = job.cancel;
      await job.done;
      if (!off) paper.current?.replaceChildren(job.canvas);
    })().catch((e) => {
      if (!isCancelled(e)) console.warn("A small page picture is missing.", e);
    });
    return () => {
      off = true;
      stop();
    };
  }, [near, key, page.turn, scale]);
  const view = useMemo(
    () => pageToView(page.view, page.turn, scale),
    [page.view, page.turn, scale],
  );
  return (
    <span ref={box} className="thumb" style={{ width: s.w * scale, height: s.h * scale }}>
      <span ref={paper} />
      <svg aria-hidden="true">
        {near && page.marks.map((m) => <MarkArt key={m.id} mark={m} view={view} />)}
      </svg>
    </span>
  );
});

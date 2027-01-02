import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Markup } from "../model/types";
import { dropFiles } from "../state/files";
import { get, set, useStore } from "../state/store";
import { FULL, fitScale, GAP, layout, MAX_ZOOM, MIN_ZOOM, setZoom, viewport } from "../state/view";
import { PageView } from "./PageView";
import { SelectionBar } from "./SelectionBar";
import { markSelection } from "./selection";

const MARKS_TEXT = new Set(["highlight", "underline", "strike"]);

export const Viewer = () => {
  const pages = useStore((s) => s.doc.pages),
    zoom = useStore((s) => s.zoom),
    tool = useStore((s) => s.tool),
    page = useStore((s) => s.page);
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 }),
    [range, setRange] = useState<[number, number]>([0, 2]);
  const scale = fitScale(zoom, pages, page, size.w, size.h);
  const { tops, height, width } = layout(pages, scale);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    viewport.el = el;
    const look = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    look();
    const o = new ResizeObserver(look);
    o.observe(el);
    return () => {
      o.disconnect();
      viewport.el = null;
    };
  }, []);

  const look = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const from = el.scrollTop,
      to = from + el.clientHeight;
    const first = Math.max(
        0,
        tops.findLastIndex((t) => t <= from - el.clientHeight * 0.7),
      ),
      last = tops.findLastIndex((t) => t <= to + el.clientHeight * 0.7);
    setRange((r) => (r[0] === first && r[1] === last ? r : [first, last]));
    const middle = from + el.clientHeight * 0.4;
    const now =
      pages[
        Math.max(
          0,
          tops.findLastIndex((t) => t <= middle),
        )
      ];
    if (now && now.id !== get().page) set({ page: now.id });
  }, [tops, pages]);

  // The spot under the pointer, or the middle of the window, stays put when the zoom changes.
  const anchor = useRef<{ x: number; y: number } | null>(null);
  const before = useRef({ scale, tops, width });
  useLayoutEffect(() => {
    const el = ref.current,
      old = before.current;
    before.current = { scale, tops, width };
    set({ scale });
    if (!el || old.scale === scale) return;
    const a = anchor.current ?? { x: el.clientWidth / 2, y: el.clientHeight * 0.3 };
    anchor.current = null;
    const y = el.scrollTop + a.y,
      i = Math.max(
        0,
        old.tops.findLastIndex((t) => t <= y),
      );
    if (i < tops.length) el.scrollTop = tops[i] + ((y - old.tops[i]) * scale) / old.scale - a.y;
    const middle = Math.max(el.clientWidth, old.width + 2 * GAP) / 2;
    const fromMiddle = (el.scrollLeft + a.x - middle) * (scale / old.scale);
    el.scrollLeft = Math.max(el.clientWidth, width + 2 * GAP) / 2 + fromMiddle - a.x;
  }, [scale]);
  useEffect(look, [look, size, scale]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      anchor.current = { x: e.clientX - r.left, y: e.clientY - r.top };
      const by = Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.006);
      setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (get().scale / FULL) * by)));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const grab = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the pages inside have their own keys.
    <div
      ref={ref}
      className={`viewer tool-${tool}`}
      onScroll={look}
      onPointerDown={(e) => {
        const el = ref.current;
        if (!el || (tool !== "hand" && e.button !== 1)) {
          if (
            !(e.target as HTMLElement).closest(".marks, .content-layer, .selection-bar, .question")
          )
            set({ sel: null, pick: null, typing: null });
          return;
        }
        e.preventDefault();
        grab.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
        el.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const g = grab.current;
        if (g) ref.current?.scrollTo(g.left - e.clientX + g.x, g.top - e.clientY + g.y);
      }}
      onPointerUp={() => {
        grab.current = null;
        if (MARKS_TEXT.has(tool)) markSelection(tool as Markup["kind"]);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void dropFiles([...e.dataTransfer.files]);
      }}
    >
      <div className="pages-run" style={{ height, width: width + 2 * GAP }}>
        {pages.slice(range[0], range[1] + 1).map((p, i) => (
          <PageView
            key={p.id}
            page={p}
            scale={scale}
            top={tops[range[0] + i]}
            number={range[0] + i + 1}
          />
        ))}
      </div>
      <SelectionBar />
    </div>
  );
};

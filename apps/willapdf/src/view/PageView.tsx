import { TextLayer } from "pdfjs-dist/legacy/build/pdf.mjs";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { openLink } from "../desktop";
import { mapRect, pageToView, shownSize } from "../model/geometry";
import type { Matrix, Page } from "../model/types";
import { useSearch } from "../state/search";
import { get, toast, useStore } from "../state/store";
import { goTo } from "../state/view";
import { FormLayer } from "./FormLayer";
import { MarkLayer } from "./MarkLayer";
import { rangeBoxes } from "./selection";
import {
  type Drawing,
  draw,
  isCancelled,
  originalPage,
  pageKey,
  source,
  viewPage,
} from "./sources";

/** Most pixels in one page picture. Beyond that the picture is stretched a little. */
const MAX_PIXELS = 24_000_000;

/** The picture of the page. The old one stays until the new one is ready, so nothing flashes. */
const Paper = memo(({ page, scale }: { page: Page; scale: number }) => {
  const box = useRef<HTMLDivElement>(null);
  const key = pageKey(page);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let job: Drawing | null = null,
      off = false;
    const timer = setTimeout(
      async () => {
        try {
          const p = await viewPage(page);
          if (off || !p) return;
          const { w, h } = shownSize(page.view, page.turn);
          const want = scale * (window.devicePixelRatio || 1);
          job = draw(p, Math.min(want, Math.sqrt(MAX_PIXELS / (w * h))), page.turn);
          await job.done;
          if (off) return;
          setFailed(false);
          job.canvas.setAttribute("aria-hidden", "true");
          box.current?.replaceChildren(job.canvas);
        } catch (e) {
          if (off || isCancelled(e)) return;
          console.error("A page could not be drawn.", e);
          setFailed(true);
        }
      },
      // While zooming, only the last size is drawn sharp.
      box.current?.firstChild ? 90 : 0,
    );
    return () => {
      off = true;
      clearTimeout(timer);
      job?.cancel();
    };
  }, [key, scale, page.turn]);
  return (
    <>
      <div ref={box} className="paper" />
      {failed && <p className="page-note">This page could not be shown.</p>}
    </>
  );
});

interface LinkInfo {
  id: string;
  subtype: string;
  rect: number[];
  url?: string;
  dest?: string | unknown[] | null;
}
/** Goes to a place in the file that a link or a bookmark names. */
export const followDest = async (src: string, dest: string | unknown[] | null | undefined) => {
  const { view } = source(src);
  const d = typeof dest === "string" ? await view.getDestination(dest) : dest;
  const target = d?.[0];
  const index =
    typeof target === "number"
      ? target
      : target
        ? await view.getPageIndex(target as Parameters<typeof view.getPageIndex>[0]).catch(() => -1)
        : -1;
  const page = get().doc.pages.find((p) => p.src === src && p.index === index);
  if (!page) return toast("That page is not in the document any more.", true);
  const kind = (d?.[1] as { name?: string } | undefined)?.name,
    y = kind === "XYZ" ? d?.[3] : kind === "FitH" || kind === "FitBH" ? d?.[2] : undefined;
  goTo(page.id, typeof y === "number" ? [page.view.x, y] : undefined);
};
const Links = memo(({ page, view }: { page: Page; view: Matrix }) => {
  const [links, setLinks] = useState<LinkInfo[]>([]);
  useEffect(() => {
    let off = false;
    void originalPage(page)
      .then((p) => p?.getAnnotations({ intent: "display" }))
      .then((list) => {
        if (!off && list)
          setLinks((list as LinkInfo[]).filter((a) => a.subtype === "Link" && (a.url || a.dest)));
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [page.src, page.index]);
  return links.map((l) => {
    const [x0, y0, x1, y1] = l.rect;
    const r = mapRect(view, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    return (
      <button
        type="button"
        key={l.id}
        className="link"
        title={l.url ?? "Go to this page"}
        aria-label={l.url ?? "Link inside the document"}
        style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
        onClick={() => {
          if (l.url) void openLink(l.url);
          else if (page.src) void followDest(page.src, l.dest);
        }}
      />
    );
  });
});

/** Invisible text over the picture, for selecting, copying and finding. */
const Words = memo(({ page, scale }: { page: Page; scale: number }) => {
  const box = useRef<HTMLDivElement>(null);
  const key = pageKey(page);
  const [ready, setReady] = useState(0);
  const hits = useSearch((s) => s.hits),
    at = useSearch((s) => s.at);
  const parts = useRef<{ divs: HTMLElement[]; starts: number[] }>({ divs: [], starts: [] });
  useEffect(() => {
    let off = false,
      layer: TextLayer | null = null;
    void (async () => {
      const p = await viewPage(page);
      if (off || !p) return;
      const content = await p.getTextContent();
      const el = document.createElement("div");
      el.className = "textLayer";
      layer = new TextLayer({
        textContentSource: content,
        container: el,
        viewport: p.getViewport({ scale: 1, rotation: page.turn }),
      });
      await layer.render();
      if (off || !box.current) return;
      const starts: number[] = [];
      let n = 0;
      for (const i of content.items)
        if ("str" in i) {
          starts.push(n);
          n += i.str.length + (i.hasEOL ? 1 : 0);
        }
      parts.current = { divs: layer.textDivs, starts };
      box.current.replaceChildren(el);
      setReady((r) => r + 1);
    })().catch((e) => {
      if (!off) console.warn("The text of a page could not be read.", e);
    });
    return () => {
      off = true;
      layer?.cancel();
    };
  }, [key, page.turn]);

  const mine = useMemo(
    () => hits.map((h, i) => ({ h, i })).filter(({ h }) => h.page === page.id),
    [hits, page.id],
  );
  const [boxes, setBoxes] = useState<{ i: number; l: number; t: number; w: number; h: number }[]>(
    [],
  );
  useEffect(() => {
    const el = box.current,
      { divs, starts } = parts.current;
    if (!el || !mine.length || !divs.length) return setBoxes([]);
    const home = el.getBoundingClientRect();
    const spot = (n: number): [Node, number] | null => {
      const k = starts.findLastIndex((s) => s <= n),
        node = divs[k]?.firstChild;
      return node ? [node, Math.min(n - starts[k], node.textContent?.length ?? 0)] : null;
    };
    setBoxes(
      mine.flatMap(({ h, i }) => {
        const [a, b] = [spot(h.start), spot(h.end - 1)];
        if (!a || !b) return [];
        const range = document.createRange();
        range.setStart(...a);
        range.setEnd(b[0], Math.min(b[1] + 1, b[0].textContent?.length ?? 0));
        return rangeBoxes(el, range, page.turn % 180 !== 0).map((r) => ({
          i,
          l: r.l - home.left,
          t: r.t - home.top,
          w: r.r - r.l,
          h: r.b - r.t,
        }));
      }),
    );
  }, [mine, ready, scale, page.turn]);
  const active = useRef<HTMLDivElement>(null);
  const shown = boxes.some((b) => b.i === at);
  useEffect(() => {
    if (shown) active.current?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [at, shown]);
  return (
    <>
      <div className="hits">
        {boxes.map((b, k) => (
          <div
            key={k}
            ref={b.i === at ? active : undefined}
            className={`hit${b.i === at ? " on" : ""}`}
            style={{ left: b.l, top: b.t, width: b.w, height: b.h }}
          />
        ))}
      </div>
      <div ref={box} className="words-layer" />
    </>
  );
});

export const PageView = memo(
  ({ page, scale, top, number }: { page: Page; scale: number; top: number; number: number }) => {
    const mode = useStore((s) => s.mode),
      tool = useStore((s) => s.tool);
    const { w, h } = shownSize(page.view, page.turn);
    const view = useMemo(
      () => pageToView(page.view, page.turn, scale),
      [page.view, page.turn, scale],
    );
    const fills = tool === "select" && (mode === "read" || mode === "sign");
    return (
      <section
        className="sheet"
        data-page={page.id}
        aria-label={`Page ${number}`}
        style={
          {
            top,
            width: Math.round(w * scale),
            height: Math.round(h * scale),
            "--total-scale-factor": scale,
          } as React.CSSProperties
        }
      >
        <Paper page={page} scale={scale} />
        <Words page={page} scale={scale} />
        {(mode === "read" || mode === "sign") && tool === "select" && (
          <Links page={page} view={view} />
        )}
        <FormLayer page={page} view={view} active={fills} />
        <MarkLayer page={page} scale={scale} />
      </section>
    );
  },
);

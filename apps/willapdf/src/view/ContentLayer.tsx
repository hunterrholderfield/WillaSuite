/** Changing the text and pictures that a page came with. */
import { useEffect, useMemo, useRef, useState } from "react";
import { apply, invert, mapRect, pageToView } from "../model/geometry";
import type { BlockEdit, Matrix, Page, Point, Rect } from "../model/types";
import type { Block } from "../pdf/blocks";
import { missingLetters, needsStandIn } from "../pdf/edits";
import { FAMILY_LABEL } from "../pdf/fontFiles";
import { editPage, get, set, toast, useStore } from "../state/store";
import { blockRect, contentOf, imageRect, textNow } from "./blocksOf";
import { CSS_FAMILY } from "./MarkArt";
import { Frame, HANDLES, type Handle, pull } from "./MarkLayer";

/** Leaves out what equals the file, so that a page without changes stays untouched. */
const tidy = (e: BlockEdit): BlockEdit =>
  Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined && v !== 0)) as BlockEdit;
export const changeBlock = (page: string, id: number, change: BlockEdit, tag?: string) =>
  editPage(
    page,
    (p) => {
      const next = tidy({ ...p.blocks[id], ...change }),
        { [id]: _, ...rest } = p.blocks;
      return { ...p, blocks: Object.keys(next).length ? { ...rest, [id]: next } : rest };
    },
    tag,
  );
export const removePicked = () => {
  const { pick } = get();
  if (!pick) return;
  if (pick.kind === "block") changeBlock(pick.page, pick.id, { text: "" });
  else editPage(pick.page, (p) => ({ ...p, images: { ...p.images, [pick.id]: { gone: true } } }));
  set({ pick: null, typing: null });
};

/** The color behind the text, taken from the drawn page. */
const paperColor = (r: Rect, el: HTMLElement | null): string => {
  const canvas = el?.closest(".sheet")?.querySelector("canvas");
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return "#fff";
  const k = canvas.width / (canvas.clientWidth || 1);
  const [x, y] = [Math.max(0, r.x - 2) * k, Math.max(0, r.y + 1) * k];
  const [red, green, blue] = ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data;
  return `rgb(${red} ${green} ${blue})`;
};

const BlockEditor = ({
  page,
  block: b,
  view,
  done,
}: {
  page: Page;
  block: Block;
  view: Matrix;
  done(): void;
}) => {
  const edit = page.blocks[b.id];
  const [text, setText] = useState(() => textNow(b, edit));
  const now = useRef(text),
    ref = useRef<HTMLTextAreaElement>(null),
    [paper, setPaper] = useState("#fff");
  const rect = blockRect(b, edit) ?? b.rect;
  const style = b.lines[0].chars[0].style;
  const size = edit?.size ?? b.size,
    leading = b.leading * (size / b.size);
  // From the paragraph, origin at its top left and y down, to the screen.
  const at = useMemo((): Matrix => {
    const along = (p: Point) => p[0] * b.dir[0] + p[1] * b.dir[1],
      high = (p: Point) => p[0] * b.up[0] + p[1] * b.up[1];
    const cs: Point[] = [
      [rect.x, rect.y],
      [rect.x + rect.w, rect.y],
      [rect.x, rect.y + rect.h],
      [rect.x + rect.w, rect.y + rect.h],
    ];
    const u = Math.min(...cs.map(along)),
      v = Math.max(...cs.map(high));
    const origin = apply(view, [b.dir[0] * u + b.up[0] * v, b.dir[1] * u + b.up[1] * v]);
    const turn = ([x, y]: Point): Point => [view[0] * x + view[2] * y, view[1] * x + view[3] * y];
    const [x, y] = [turn(b.dir), turn([-b.up[0], -b.up[1]])];
    return [x[0], x[1], y[0], y[1], origin[0], origin[1]];
  }, [view, rect.x, rect.y, rect.w, rect.h, b]);
  const u0 = Math.min(...b.lines.map((l) => l.u0)),
    width =
      (b.align === "left" ? b.limit : Math.max(...b.lines.map((l) => l.u1))) - u0 + size * 0.1;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setPaper(paperColor(mapRect(view, rect), el));
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0";
    el.style.height = `${Math.max(el.scrollHeight, rect.h)}px`;
  }, [text, rect.h]);
  // Written when the caret leaves, whatever makes it leave.
  useEffect(
    () => () => {
      const t = now.current;
      if (t === textNow(b, get().doc.pages.find((p) => p.id === page.id)?.blocks[b.id])) return;
      const missing = missingLetters(b, t);
      if (missing.length)
        toast(`No font here has ${missing.slice(0, 5).join(" ")}. Those letters stay empty.`, true);
      else if (needsStandIn(b, t))
        toast(
          `The font in this file lacks some of these letters, so their words use ${FAMILY_LABEL[style.font.family]}.`,
        );
      changeBlock(page.id, b.id, { text: t === textNow(b, undefined) ? undefined : t });
    },
    [],
  );
  return (
    <textarea
      ref={ref}
      className="typing block"
      aria-label="Paragraph"
      spellCheck={false}
      value={text}
      style={{
        width,
        transform: `matrix(${at.join()})`,
        background: paper,
        fontFamily: `"${CSS_FAMILY[edit?.family ?? style.font.family]}"`,
        fontSize: size,
        lineHeight: `${leading}px`,
        marginTop: -Math.max(0, (leading - size) / 2) * Math.hypot(view[0], view[1]),
        fontWeight: (edit?.bold ?? style.font.bold) ? 700 : 400,
        fontStyle: (edit?.italic ?? style.font.italic) ? "italic" : "normal",
        textAlign: b.align,
        color: edit?.color ?? style.color ?? "#000",
      }}
      onChange={(e) => {
        now.current = e.target.value;
        setText(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          done();
        }
      }}
      onBlur={done}
      onPointerDown={(e) => e.stopPropagation()}
    />
  );
};

interface Drag {
  kind: "block" | "image";
  id: number;
  from: Point;
  rect: Rect;
  handle: Handle | null;
  moved: boolean;
  again: boolean;
}
export const ContentLayer = ({ page, scale }: { page: Page; scale: number }) => {
  const pick = useStore((s) => (s.pick?.page === page.id ? s.pick : null)),
    typing = useStore((s) => s.typing);
  const view = useMemo(
    () => pageToView(page.view, page.turn, scale),
    [page.view, page.turn, scale],
  );
  const { blocks, images } = useMemo(() => contentOf(page), [page.src, page.index]);
  const boxes = useMemo(
    () =>
      blocks.flatMap((b) => {
        const r = blockRect(b, page.blocks[b.id]);
        return r ? [{ b, r: mapRect(view, r) }] : [];
      }),
    [blocks, page.blocks, view],
  );
  const svg = useRef<SVGSVGElement>(null),
    drag = useRef<Drag | null>(null);
  const [live, setLive] = useState<{ kind: string; id: number; r: Rect } | null>(null);
  const spot = (e: React.PointerEvent): Point => {
    const r = (svg.current as SVGSVGElement).getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const begin = (
    e: React.PointerEvent,
    kind: Drag["kind"],
    id: number,
    rect: Rect,
    handle: Handle | null = null,
  ) => {
    if (e.button) return;
    e.preventDefault();
    e.stopPropagation();
    (document.activeElement as HTMLElement | null)?.blur();
    const again = pick?.kind === kind && pick.id === id;
    set({ pick: { page: page.id, kind, id }, sel: null, typing: null });
    drag.current = { kind, id, from: spot(e), rect, handle, moved: false, again };
    svg.current?.setPointerCapture(e.pointerId);
  };
  const target = (e: React.PointerEvent, d: Drag): Rect => {
    const at = spot(e),
      [dx, dy] = [at[0] - d.from[0], at[1] - d.from[1]];
    return d.handle
      ? pull(d.rect, d.handle, dx, dy, !e.shiftKey)
      : { ...d.rect, x: d.rect.x + dx, y: d.rect.y + dy };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const at = spot(e);
    if (!d.moved && Math.hypot(at[0] - d.from[0], at[1] - d.from[1]) < 4) return;
    d.moved = true;
    setLive({ kind: d.kind, id: d.id, r: target(e, d) });
  };
  const finish = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setLive(null);
    if (!d) return;
    if (!d.moved) {
      // The first click picks a paragraph, the second one puts the caret in it.
      if (d.again && d.kind === "block") set({ typing: `block-${d.id}` });
      return;
    }
    const back = invert(view),
      to = mapRect(back, target(e, d));
    if (d.kind === "image")
      editPage(page.id, (p) => ({ ...p, images: { ...p.images, [d.id]: { to } } }));
    else {
      const from = mapRect(back, d.rect),
        old = page.blocks[d.id];
      changeBlock(page.id, d.id, {
        dx: (old?.dx ?? 0) + to.x - from.x,
        dy: (old?.dy ?? 0) + to.y - from.y,
      });
    }
  };
  const where = (kind: string, id: number, r: Rect) =>
    live?.kind === kind && live.id === id ? live.r : r;
  const open =
    pick?.kind === "block" && typing === `block-${pick.id}`
      ? blocks.find((b) => b.id === pick.id)
      : undefined;
  return (
    <>
      {/* biome-ignore lint/a11y/noSvgWithoutTitle: only the boxes inside mean something. */}
      <svg
        ref={svg}
        className="content-layer"
        onPointerMove={move}
        onPointerUp={finish}
        onPointerDown={() => set({ pick: null, sel: null, typing: null })}
      >
        {images.map((i) => {
          const rect = imageRect(page, i);
          if (!rect) return null;
          const r = where("image", i.i, mapRect(view, rect)),
            on = pick?.kind === "image" && pick.id === i.i;
          return (
            <g
              key={`i${i.i}`}
              className={`piece${on ? " on" : ""}`}
              onPointerDown={(e) => begin(e, "image", i.i, r)}
            >
              <rect x={r.x} y={r.y} width={r.w} height={r.h} />
              {on && (
                <Frame r={r} handles={HANDLES} onPull={(e, h) => begin(e, "image", i.i, r, h)} />
              )}
            </g>
          );
        })}
        {boxes.map(({ b, r: home }) => {
          const r = where("block", b.id, home),
            on = pick?.kind === "block" && pick.id === b.id;
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: dragging has no keyboard form here.
            <g
              key={`b${b.id}`}
              className={`piece words${on ? " on" : ""}`}
              onPointerDown={(e) => begin(e, "block", b.id, r)}
              onDoubleClick={() => set({ typing: `block-${b.id}` })}
            >
              <rect x={r.x - 3} y={r.y - 2} width={r.w + 6} height={r.h + 4} rx={2} />
            </g>
          );
        })}
      </svg>
      {open && (
        <BlockEditor
          key={open.id}
          page={page}
          block={open}
          view={view}
          done={() => set({ typing: null })}
        />
      )}
    </>
  );
};

/** Everything that can be drawn, moved and typed on top of a page. */
import { useEffect, useMemo, useRef, useState } from "react";
import { apply, boxFrom, invert, mapRect, pageToView, rectOf } from "../model/geometry";
import {
  boxToView,
  canMove,
  canResize,
  fitText,
  keepsShape,
  moveMark,
  naturalWidth,
  resizeMark,
  textBoxAt,
  viewRect,
} from "../model/marks";
import { LINE } from "../model/text";
import type { Box, Field, Mark, Matrix, Page, Point, Rect, TextBox } from "../model/types";
import {
  addMark,
  changeMark,
  endStep,
  fresh,
  get,
  removeMark,
  set,
  toast,
  useStore,
} from "../state/store";
import { ContentLayer } from "./ContentLayer";
import { CSS_FAMILY, MarkArt } from "./MarkArt";

const DRAWS = new Set([
  "ink",
  "rect",
  "ellipse",
  "line",
  "arrow",
  "stamp",
  "note",
  "text",
  "redact",
  "place",
  "field-text",
  "field-check",
  "field-choice",
]);
export type Handle = [x: -1 | 0 | 1, y: -1 | 0 | 1];
export const HANDLES: Handle[] = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
];
const CURSOR: Record<string, string> = {
  "-1-1": "nwse",
  "11": "nwse",
  "1-1": "nesw",
  "-11": "nesw",
  "0-1": "ns",
  "01": "ns",
  "10": "ew",
  "-10": "ew",
};
/** Pulls one handle of a rectangle on the screen. */
export const pull = (r: Rect, [hx, hy]: Handle, dx: number, dy: number, keep: boolean): Rect => {
  let w = Math.max(6, r.w + dx * hx),
    h = Math.max(6, r.h + dy * hy);
  if (keep) {
    const k = hx && hy ? Math.max(w / r.w, h / r.h) : hx ? w / r.w : h / r.h;
    w = r.w * k;
    h = r.h * k;
  }
  return {
    x: hx < 0 ? r.x + r.w - w : hx > 0 || !keep ? r.x : r.x + (r.w - w) / 2,
    y: hy < 0 ? r.y + r.h - h : hy > 0 || !keep ? r.y : r.y + (r.h - h) / 2,
    w,
    h,
  };
};
export const Frame = ({
  r,
  handles,
  onPull,
}: {
  r: Rect;
  handles: Handle[];
  onPull?: (e: React.PointerEvent, h: Handle) => void;
}) => (
  <g className="frame">
    <rect x={r.x - 3} y={r.y - 3} width={r.w + 6} height={r.h + 6} />
    {handles.map((h) => (
      <circle
        key={h.join()}
        cx={r.x - 3 + ((h[0] + 1) / 2) * (r.w + 6)}
        cy={r.y - 3 + ((h[1] + 1) / 2) * (r.h + 6)}
        r={5}
        style={{ cursor: `${CURSOR[h.join("")]}-resize` }}
        onPointerDown={(e) => onPull?.(e, h)}
      />
    ))}
  </g>
);

const today = () => new Date().toLocaleDateString(undefined, { dateStyle: "medium" });
/** The mark that a tool makes from a drag between two points. Null for nothing useful. */
const makeMark = (page: Page, a: Point, b: Point, view: Matrix, clicked: boolean): Mark | null => {
  const s = get(),
    { prefs, tool, placing } = s,
    { colors } = prefs,
    base = fresh(),
    who = { author: prefs.author, note: "" };
  const r = rectOf(a, b),
    back = invert(view);
  const shown = mapRect(view, r);
  /** A box of a given size in points with its middle under the pointer, kept on the page. */
  const around = (w: number, h: number, p: Point = b): Box => {
    const side = page.turn % 180 !== 0,
      [pw, ph] = side ? [h, w] : [w, h],
      v = page.view;
    const within = (c: number, half: number, from: number, size: number) =>
      size < half * 2 ? from + size / 2 : Math.min(from + size - half, Math.max(from + half, c));
    return {
      cx: within(p[0], pw / 2, v.x, v.w),
      cy: within(p[1], ph / 2, v.y, v.h),
      w,
      h,
      turn: page.turn,
    };
  };
  const fitInto = (w: number, h: number): Box => {
    const full = boxFrom(r, page.turn),
      k = Math.min(full.w / w, full.h / h);
    return { ...full, w: w * k, h: h * k };
  };
  switch (tool) {
    case "note":
      return { ...base, ...who, kind: "note", at: b, turn: page.turn, color: colors.note };
    case "rect":
    case "ellipse":
    case "line":
    case "arrow":
      if (clicked) return null;
      return {
        ...base,
        ...who,
        kind: tool,
        from: a,
        to: b,
        color: colors.shape,
        width: prefs.shapeWidth,
        fill: tool === "rect" || tool === "ellipse" ? prefs.fill : null,
      };
    case "stamp": {
      const w = Math.max(70, 26 + prefs.stamp.length * 15);
      return {
        ...base,
        ...who,
        kind: "stamp",
        label: prefs.stamp,
        color: colors.stamp,
        box: clicked ? around(w, 34) : fitInto(w, 34),
      };
    }
    case "redact":
      return clicked || shown.w < 3 || shown.h < 3 ? null : { ...base, kind: "redact", rect: r };
    case "text": {
      const look = {
        family: prefs.family,
        size: prefs.size,
        bold: prefs.bold,
        italic: prefs.italic,
        align: prefs.align,
        color: colors.text,
      };
      const topLeft = apply(back, [
        shown.x,
        shown.y - (clicked ? prefs.size * 0.7 * Math.hypot(view[0], view[1]) : 0),
      ]);
      const side = page.turn % 180 !== 0;
      const wide = clicked ? 200 : Math.max(20, side ? r.h : r.w);
      return fitText({
        ...base,
        ...look,
        kind: "text",
        text: "",
        box: textBoxAt(topLeft, page.turn, wide, look.size * LINE),
      });
    }
    case "field-text":
    case "field-check":
    case "field-choice": {
      const type = tool.slice(6) as Field["type"];
      const [w, h] = type === "check" ? [14, 14] : [150, 22];
      const names = new Set(
        s.doc.pages.flatMap((p) => p.marks.flatMap((m) => (m.kind === "field" ? [m.name] : []))),
      );
      const word = { text: "Text", check: "Tick", choice: "Choice" }[type];
      let n = 1;
      while (names.has(`${word} ${n}`)) n++;
      const box = clicked ? around(w, h) : boxFrom(r, page.turn);
      return {
        ...base,
        kind: "field",
        type,
        name: `${word} ${n}`,
        options: type === "choice" ? ["First", "Second"] : [],
        multiline: type === "text" && box.h > 40,
        required: false,
        box,
      };
    }
    case "place": {
      if (!placing) return null;
      if (placing.kind === "date") {
        const look = {
          family: prefs.family,
          size: prefs.size,
          bold: false,
          italic: false,
          color: colors.text,
        };
        const text = today(),
          w = naturalWidth(text, look) + 1;
        return {
          ...base,
          ...look,
          kind: "text",
          text,
          align: "left",
          box: around(w, look.size * LINE),
        };
      }
      if (placing.kind === "picture") {
        const size = { w: placing.w * 0.5, h: placing.h * 0.5 },
          k = Math.min(1, (page.view.w * 0.5) / size.w, (page.view.h * 0.5) / size.h);
        return {
          ...base,
          kind: "picture",
          asset: placing.asset,
          label: placing.label,
          box: clicked ? around(size.w * k, size.h * k) : fitInto(placing.w, placing.h),
        };
      }
      const w = (placing.height * placing.vw) / placing.vh;
      return {
        ...base,
        kind: "drawing",
        d: placing.d,
        vw: placing.vw,
        vh: placing.vh,
        stroke: placing.stroke,
        color: placing.color,
        label: placing.label,
        box: clicked ? around(w, placing.height) : fitInto(placing.vw, placing.vh),
      };
    }
    default:
      return null;
  }
};

/** Typing straight on the page. The field lies exactly over the text it stands for. */
const TextEditor = ({ mark, view }: { mark: TextBox; view: Matrix }) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.focus({ preventScroll: true });
    el?.select();
    endStep();
    return () => {
      endStep();
      // React may put the field straight back. Only a box that is really left empty goes.
      setTimeout(() => {
        const { doc, typing } = get();
        const now = doc.pages.flatMap((p) => p.marks).find((m) => m.id === mark.id);
        if (typing !== mark.id && now?.kind === "text" && !now.text.trim()) removeMark(mark.id);
      });
    };
  }, [mark.id]);
  const m = boxToView(mark.box, view);
  return (
    <textarea
      ref={ref}
      className="typing"
      aria-label="Text"
      value={mark.text}
      spellCheck={false}
      style={{
        width: mark.box.w,
        height: mark.box.h,
        transform: `matrix(${m.join()})`,
        fontFamily: `"${CSS_FAMILY[mark.family]}"`,
        fontSize: mark.size,
        lineHeight: LINE,
        fontWeight: mark.bold ? 700 : 400,
        fontStyle: mark.italic ? "italic" : "normal",
        textAlign: mark.align,
        color: mark.color,
      }}
      onChange={(e) => {
        const next = fitText({ ...mark, text: e.target.value });
        changeMark(mark.id, { text: next.text, box: next.box }, `type-${mark.id}`);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          set({ typing: null });
          e.stopPropagation();
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
    />
  );
};

interface Drag {
  kind: "make" | "move" | "pull" | "end";
  from: Point;
  /** In page coordinates, for pen strokes. */
  points: Point[];
  mark?: Mark;
  handle?: Handle;
  end?: "from" | "to";
  moved: boolean;
}
export const MarkLayer = ({ page, scale }: { page: Page; scale: number }) => {
  const tool = useStore((s) => s.tool),
    sel = useStore((s) => s.sel),
    typing = useStore((s) => s.typing),
    prefs = useStore((s) => s.prefs),
    placing = useStore((s) => s.placing);
  const view = useMemo(
    () => pageToView(page.view, page.turn, scale),
    [page.view, page.turn, scale],
  );
  const svg = useRef<SVGSVGElement>(null),
    drag = useRef<Drag | null>(null);
  const [live, setLive] = useState<Mark | null>(null);
  const drawing = DRAWS.has(tool);

  const spot = (e: { clientX: number; clientY: number }): Point => {
    const r = (svg.current as SVGSVGElement).getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const begin = (e: React.PointerEvent, d: Omit<Drag, "from" | "points" | "moved">) => {
    if (e.button) return;
    e.stopPropagation();
    e.preventDefault();
    const at = spot(e);
    (document.activeElement as HTMLElement | null)?.blur();
    drag.current = { ...d, from: at, points: [apply(invert(view), at)], moved: false };
    svg.current?.setPointerCapture(e.pointerId);
  };
  const shaped = (e: React.PointerEvent, from: Point, to: Point): Point => {
    if (!e.shiftKey) return to;
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    if (tool === "line" || tool === "arrow") {
      const a = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI) / 4,
        len = Math.hypot(dx, dy);
      return [from[0] + len * Math.cos(a), from[1] + len * Math.sin(a)];
    }
    const s = Math.max(Math.abs(dx), Math.abs(dy));
    return [from[0] + Math.sign(dx || 1) * s, from[1] + Math.sign(dy || 1) * s];
  };
  const result = (e: React.PointerEvent, d: Drag): Mark | null => {
    const back = invert(view),
      at = spot(e);
    const [a, b] = [apply(back, d.from), apply(back, at)];
    if (d.kind === "move" && d.mark) return moveMark(d.mark, b[0] - a[0], b[1] - a[1]);
    if (d.kind === "end" && d.mark && d.end) return { ...d.mark, [d.end]: b } as Mark;
    if (d.kind === "pull" && d.mark && d.handle) {
      const r = pull(
        viewRect(d.mark, view),
        d.handle,
        at[0] - d.from[0],
        at[1] - d.from[1],
        keepsShape(d.mark) !== e.shiftKey,
      );
      return resizeMark(d.mark, mapRect(back, r));
    }
    if (tool === "ink")
      return {
        ...fresh(),
        kind: "ink",
        strokes: [d.points],
        width: prefs.inkWidth,
        color: prefs.colors.ink,
        author: prefs.author,
        note: "",
      };
    return makeMark(page, a, apply(back, shaped(e, d.from, at)), view, !d.moved);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const at = spot(e);
    if (!d.moved && Math.hypot(at[0] - d.from[0], at[1] - d.from[1]) < 3) return;
    d.moved = true;
    if (tool === "ink" && d.kind === "make") {
      const back = invert(view);
      const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const x of events.length ? events : [e]) {
        const p = spot(x),
          last = apply(view, d.points[d.points.length - 1]);
        if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 2.5) d.points.push(apply(back, p));
      }
    }
    setLive(result(e, d));
  };
  const finish = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setLive(null);
    if (!d) return;
    const mark = result(e, d);
    if (d.kind !== "make") {
      if (d.moved && mark && d.mark) changeMark<Mark>(d.mark.id, mark);
      return;
    }
    if (!mark) {
      set({ sel: null });
      if (
        !d.moved &&
        (tool === "rect" ||
          tool === "ellipse" ||
          tool === "line" ||
          tool === "arrow" ||
          tool === "redact")
      )
        toast("Drag to draw.");
      return;
    }
    if (tool === "ink") {
      // Strokes right after each other belong to one drawing.
      const last = page.marks[page.marks.length - 1];
      if (
        last?.kind === "ink" &&
        mark.kind === "ink" &&
        Date.now() - last.changed < 1500 &&
        last.color === mark.color &&
        last.width === mark.width
      )
        changeMark(last.id, { strokes: [...last.strokes, ...mark.strokes] });
      else addMark(page.id, mark, false);
      return;
    }
    addMark(page.id, mark, tool !== "redact");
    if (tool === "text") set({ typing: mark.id, tool: "content" });
    else if (tool === "note") set({ panel: "comments", tool: "select" });
    else if (tool === "place" && !(placing?.kind === "drawing" && placing.stay))
      set({ tool: get().mode === "edit" ? "content" : "select", placing: null });
    else if (tool === "stamp") set({ tool: "select" });
    else if (tool.startsWith("field")) set({ tool: "select" });
  };

  const marks = page.marks.map((m) => (live && m.id === live.id ? live : m));
  const extra = live && !page.marks.some((m) => m.id === live.id) ? live : null;
  const chosen = marks.find((m) => m.id === sel);
  const text = marks.find((m): m is TextBox => m.id === typing && m.kind === "text");
  const pickable = tool === "select" || tool === "content";
  return (
    <>
      {tool === "content" && <ContentLayer page={page} scale={scale} />}
      {/* biome-ignore lint/a11y/noSvgWithoutTitle: the marks inside carry the names. */}
      <svg
        ref={svg}
        className={`marks${drawing ? " drawing" : ""}${pickable ? " pickable" : ""}`}
        onPointerDown={(e) => drawing && begin(e, { kind: "make" })}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={() => {
          drag.current = null;
          setLive(null);
        }}
      >
        {marks.map((m) => (
          // biome-ignore lint/a11y/noStaticElementInteractions: the Comments panel and Tab offer the same by keyboard.
          <g
            key={m.id}
            className={`mark mark-${m.kind}${m.id === sel ? " on" : ""}`}
            data-mark={m.id}
            onPointerDown={(e) => {
              if (!pickable) return;
              set({ sel: m.id, pick: null, typing: typing === m.id ? typing : null });
              if (canMove(m)) begin(e, { kind: "move", mark: m });
              else e.stopPropagation();
            }}
            onDoubleClick={() => {
              if (!pickable) return;
              if (m.kind === "text") set({ typing: m.id });
              else if ("note" in m) set({ panel: "comments" });
            }}
          >
            <MarkArt mark={m} view={view} typing={typing === m.id} />
          </g>
        ))}
        {extra && <MarkArt mark={extra} view={view} />}
        {chosen && pickable && (
          <>
            <Frame
              r={viewRect(chosen, view)}
              handles={
                !canResize(chosen) || chosen.kind === "line" || chosen.kind === "arrow"
                  ? []
                  : chosen.kind === "text"
                    ? HANDLES.filter((h) => h[1] === 0)
                    : HANDLES
              }
              onPull={(e, handle) => begin(e, { kind: "pull", mark: chosen, handle })}
            />
            {(chosen.kind === "line" || chosen.kind === "arrow") &&
              (["from", "to"] as const).map((end) => {
                const [x, y] = apply(view, chosen[end]);
                return (
                  <circle
                    key={end}
                    className="end"
                    cx={x}
                    cy={y}
                    r={6}
                    onPointerDown={(e) => begin(e, { kind: "end", mark: chosen, end })}
                  />
                );
              })}
          </>
        )}
      </svg>
      {text && <TextEditor mark={text} view={view} />}
    </>
  );
};

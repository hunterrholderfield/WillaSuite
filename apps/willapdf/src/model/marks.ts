import { textFace } from "../pdf/fontFiles";
import { commentRect } from "../pdf/marks";
import { bounds, boxFrom, boxMatrix, boxRect, mapRect, mul } from "./geometry";
import { LINE, textWidth, wrapText } from "./text";
import type { Box, CommentMark, Mark, Matrix, Point, Rect, TextBox, TextLook } from "./types";

const COMMENTS = new Set([
  "highlight",
  "underline",
  "strike",
  "note",
  "ink",
  "rect",
  "ellipse",
  "line",
  "arrow",
  "stamp",
]);
export const isComment = (m: Mark): m is CommentMark => COMMENTS.has(m.kind);
export const hasBox = (m: Mark): m is Extract<Mark, { box: Box }> => "box" in m;

/** The part of the page that a mark covers. */
export const markRect = (m: Mark): Rect =>
  hasBox(m) ? boxRect(m.box) : m.kind === "redact" ? m.rect : commentRect(m);

export const moveMark = <M extends Mark>(m: M, dx: number, dy: number): M => {
  const p = ([x, y]: Point): Point => [x + dx, y + dy];
  const x = m as Mark;
  if (hasBox(x))
    return { ...x, box: { ...x.box, cx: x.box.cx + dx, cy: x.box.cy + dy } } as unknown as M;
  if (x.kind === "redact")
    return { ...x, rect: { ...x.rect, x: x.rect.x + dx, y: x.rect.y + dy } } as unknown as M;
  if (x.kind === "note") return { ...x, at: p(x.at) } as unknown as M;
  if (x.kind === "ink") return { ...x, strokes: x.strokes.map((s) => s.map(p)) } as unknown as M;
  if ("from" in x) return { ...x, from: p(x.from), to: p(x.to) } as unknown as M;
  // Marks on text stay on their words.
  return m;
};
export const canMove = (m: Mark) => !("quads" in m);
export const canResize = (m: Mark) => canMove(m) && m.kind !== "note" && m.kind !== "ink";
/** These keep their shape when a corner is pulled. */
export const keepsShape = (m: Mark) =>
  m.kind === "picture" || m.kind === "drawing" || m.kind === "stamp";

/** Fits a mark into another rectangle on the page. */
export const resizeMark = (m: Mark, to: Rect): Mark => {
  if (m.kind === "text") return fitText({ ...m, box: boxFrom(to, m.box.turn) });
  if (hasBox(m)) return { ...m, box: boxFrom(to, m.box.turn) } as Mark;
  if (m.kind === "redact") return { ...m, rect: to };
  if ("from" in m && (m.kind === "rect" || m.kind === "ellipse")) {
    const inset = m.width;
    return {
      ...m,
      from: [to.x + inset, to.y + inset],
      to: [to.x + Math.max(inset + 1, to.w - inset), to.y + Math.max(inset + 1, to.h - inset)],
    };
  }
  return m;
};

/** Makes a text box as tall as its lines. The top edge stays where it is. */
export const fitText = (m: TextBox): TextBox => {
  const h = Math.max(1, wrapText(m.text, m, m.box.w).length) * LINE * m.size;
  const grow = h - m.box.h;
  if (Math.abs(grow) < 0.01) return m;
  const t = boxMatrix(m.box);
  return {
    ...m,
    box: { ...m.box, h, cx: m.box.cx - (t[2] * grow) / 2, cy: m.box.cy - (t[3] * grow) / 2 },
  };
};
/** A new text box whose top left corner is at a point, for a page turned by `turn`. */
export const textBoxAt = (at: Point, turn: number, w: number, h: number): Box => {
  const t = boxMatrix({ cx: 0, cy: 0, w: 0, h: 0, turn });
  return {
    cx: at[0] + (t[0] * w) / 2 - (t[2] * h) / 2,
    cy: at[1] + (t[1] * w) / 2 - (t[3] * h) / 2,
    w,
    h,
    turn,
  };
};
export const naturalWidth = (text: string, look: TextLook) =>
  Math.max(
    0,
    ...text
      .split("\n")
      .map((l) => textWidth(l, textFace(look.family, look.bold, look.italic), look.size)),
  );

/** From inside a box, origin at the top left and y down, to the screen. */
export const boxToView = (b: Box, view: Matrix): Matrix =>
  mul([1, 0, 0, -1, 0, b.h], mul(boxMatrix(b), view));
export const viewRect = (m: Mark, view: Matrix) => mapRect(view, markRect(m));
export { bounds };

export const COMMENT_LABEL: Record<CommentMark["kind"], string> = {
  highlight: "Highlight",
  underline: "Underline",
  strike: "Strikeout",
  note: "Note",
  ink: "Drawing",
  rect: "Rectangle",
  ellipse: "Ellipse",
  line: "Line",
  arrow: "Arrow",
  stamp: "Stamp",
};

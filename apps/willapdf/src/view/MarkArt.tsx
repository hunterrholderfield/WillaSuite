import { memo } from "react";
import { arrowHead, NOTE_LINES, NOTE_PATH, NOTE_SIZE, smooth, stampSize } from "../model/look";
import { boxToView } from "../model/marks";
import { BASE, LINE, textWidth, wrapText } from "../model/text";
import type { Mark, Matrix, Point } from "../model/types";
import { textFace } from "../pdf/fontFiles";
import { asset } from "./sources";

export const CSS_FAMILY = { sans: "WillaPDF Sans", serif: "WillaPDF Serif", mono: "WillaPDF Mono" };
const css = (m: Matrix) => `matrix(${m.join(" ")})`;
const xy = (p: Point) => `${p[0]} ${p[1]}`;
const inkPath = (s: Point[]) => {
  if (s.length === 1) return `M${xy(s[0])}L${xy(s[0])}`;
  const { start, curves } = smooth(s);
  return `M${xy(start)}${curves.map((c) => `C${c.map(xy).join(" ")}`).join("")}`;
};

/** One mark, drawn like the saved file draws it. `view` goes from the page to the screen. */
export const MarkArt = memo(
  ({ mark: m, view, typing }: { mark: Mark; view: Matrix; typing?: boolean }) => {
    const line = {
      fill: "none",
      strokeLinecap: "round",
      strokeLinejoin: "round",
    } as const;
    switch (m.kind) {
      case "highlight":
        return (
          <g transform={css(view)} style={{ mixBlendMode: "multiply" }} fill={m.color}>
            {m.quads.map(([a, b, c, d], i) => (
              <path key={i} d={`M${xy(a)}L${xy(b)}L${xy(d)}L${xy(c)}Z`} />
            ))}
          </g>
        );
      case "underline":
      case "strike":
        return (
          <g transform={css(view)}>
            {m.quads.map(([a, b, c, d], i) => {
              const h = Math.hypot(a[0] - c[0], a[1] - c[1]),
                k = m.kind === "underline" ? 0.08 : 0.42;
              const mid = (p: Point, q: Point): Point => [
                q[0] + (p[0] - q[0]) * k,
                q[1] + (p[1] - q[1]) * k,
              ];
              return (
                <g key={i}>
                  <path d={`M${xy(a)}L${xy(b)}L${xy(d)}L${xy(c)}Z`} fill="#fff" fillOpacity={0} />
                  <path
                    d={`M${xy(mid(a, c))}L${xy(mid(b, d))}`}
                    stroke={m.color}
                    strokeWidth={Math.max(0.7, h * 0.07)}
                  />
                </g>
              );
            })}
          </g>
        );
      case "ink":
        return (
          <g transform={css(view)}>
            {m.strokes.map((s, i) => (
              <g key={i} {...line}>
                <path d={inkPath(s)} stroke="#fff" strokeOpacity={0} strokeWidth={m.width + 6} />
                <path d={inkPath(s)} stroke={m.color} strokeWidth={m.width} />
              </g>
            ))}
          </g>
        );
      case "rect":
      case "ellipse": {
        const [x, y] = [Math.min(m.from[0], m.to[0]), Math.min(m.from[1], m.to[1])],
          [w, h] = [Math.abs(m.to[0] - m.from[0]), Math.abs(m.to[1] - m.from[1])];
        const look = { fill: m.fill ?? "none", stroke: m.color, strokeWidth: m.width };
        return (
          <g transform={css(view)}>
            {m.kind === "rect" ? (
              <rect x={x} y={y} width={w} height={h} {...look} />
            ) : (
              <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} {...look} />
            )}
          </g>
        );
      }
      case "line":
      case "arrow":
        return (
          <g transform={css(view)} {...line}>
            <path
              d={`M${xy(m.from)}L${xy(m.to)}`}
              stroke="#fff"
              strokeOpacity={0}
              strokeWidth={m.width + 8}
            />
            <path d={`M${xy(m.from)}L${xy(m.to)}`} stroke={m.color} strokeWidth={m.width} />
            {m.kind === "arrow" && (
              <path
                d={`M${arrowHead(m).map(xy).join("L")}`}
                stroke={m.color}
                strokeWidth={m.width}
              />
            )}
          </g>
        );
      case "note":
        return (
          <g
            transform={css(
              boxToView(
                { cx: m.at[0], cy: m.at[1], w: NOTE_SIZE, h: NOTE_SIZE, turn: m.turn },
                view,
              ),
            )}
            stroke="#262626"
            strokeLinejoin="round"
            strokeLinecap="round"
          >
            <path d={NOTE_PATH} fill={m.color} strokeWidth={0.8} />
            <path d={NOTE_LINES} fill="none" strokeWidth={1.3} />
          </g>
        );
      case "stamp": {
        const { w, h } = m.box,
          size = stampSize(w, h, textWidth(m.label, textFace("sans", true, false), 1));
        return (
          <g transform={css(boxToView(m.box, view))}>
            <rect
              x={h * 0.03}
              y={h * 0.03}
              width={w - h * 0.06}
              height={h * 0.94}
              rx={h * 0.18}
              fill="#fff"
              fillOpacity={0}
              stroke={m.color}
              strokeWidth={h * 0.06}
            />
            <text
              x={w / 2}
              y={(h + size * 0.72) / 2}
              textAnchor="middle"
              fontFamily={CSS_FAMILY.sans}
              fontWeight={700}
              fontSize={size}
              fill={m.color}
            >
              {m.label}
            </text>
          </g>
        );
      }
      case "text":
        return (
          <g transform={css(boxToView(m.box, view))}>
            <rect width={m.box.w} height={m.box.h} fill="#fff" fillOpacity={0} />
            {!typing &&
              wrapText(m.text, m, m.box.w).map((l, i) => (
                <text
                  key={i}
                  x={m.align === "center" ? m.box.w / 2 : m.align === "right" ? m.box.w : 0}
                  y={(i * LINE + BASE) * m.size}
                  textAnchor={
                    m.align === "center" ? "middle" : m.align === "right" ? "end" : "start"
                  }
                  fontFamily={CSS_FAMILY[m.family]}
                  fontSize={m.size}
                  fontWeight={m.bold ? 700 : 400}
                  fontStyle={m.italic ? "italic" : "normal"}
                  fill={m.color}
                  className="page-text"
                >
                  {l}
                </text>
              ))}
          </g>
        );
      case "picture":
        return (
          <g transform={css(boxToView(m.box, view))}>
            <image
              href={asset(m.asset)?.url}
              width={m.box.w}
              height={m.box.h}
              preserveAspectRatio="none"
            />
          </g>
        );
      case "drawing":
        return (
          <g transform={css(boxToView(m.box, view))}>
            <rect width={m.box.w} height={m.box.h} fill="#fff" fillOpacity={0} />
            <path
              d={m.d}
              transform={`scale(${m.box.w / m.vw} ${m.box.h / m.vh})`}
              fill={m.stroke ? "none" : m.color}
              stroke={m.stroke ? m.color : "none"}
              strokeWidth={m.stroke || undefined}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        );
      case "redact":
        return (
          <g transform={css(view)}>
            <rect x={m.rect.x} y={m.rect.y} width={m.rect.w} height={m.rect.h} fill="#000" />
          </g>
        );
      case "field":
        return (
          <g transform={css(boxToView(m.box, view))} className="field-art">
            <rect
              width={m.box.w}
              height={m.box.h}
              fill="#4650c8"
              fillOpacity={0.13}
              stroke="#4650c8"
              strokeWidth={0.75}
            />
            {m.type !== "check" && (
              <text
                x={4}
                y={Math.min(m.box.h / 2 + 3.5, 14)}
                fontSize={10}
                fontFamily={CSS_FAMILY.sans}
                fill="#38409f"
              >
                {m.name}
                {m.type === "choice" ? " ▾" : ""}
              </text>
            )}
          </g>
        );
    }
  },
);

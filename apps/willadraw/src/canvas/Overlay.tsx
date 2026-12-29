import { Fragment } from "react";
import { boundsOf, frameOf, subsOf } from "../model/geometry";
import { mapSubs, toPathData } from "../model/pathData";
import { find, leaves, pick } from "../model/tree";
import type { Node, Pt } from "../model/types";
import { isShape } from "../model/types";
import { anchorKey } from "../state/actions";
import { useStore, type View } from "../state/store";
import { framePoint, gradientLine, outline, shownHandles, visibleHandles } from "./tools";

const poly = (pts: Pt[]) => pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
const Outline = ({ n, v, cls }: { n: Node; v: View; cls: string }) => {
  const to = (p: Pt): Pt => ({ x: p.x * v.z + v.x, y: p.y * v.z + v.y });
  const shapes = leaves(n)
    .filter((l) => l.visible)
    .slice(0, 300);
  return (
    <g className={cls}>
      {shapes.map((l) =>
        isShape(l) ? (
          <path key={l.id} d={toPathData(mapSubs(subsOf(l), [v.z, 0, 0, v.z, v.x, v.y]))} />
        ) : (
          outline(l).map((c, i) => <polygon key={l.id + i} points={poly(c.map(to))} />)
        ),
      )}
    </g>
  );
};

/** Everything drawn on top of the art, in screen pixels so that it stays the same size at any zoom. */
export const Overlay = () => {
  const s = useStore(),
    v = s.view;
  const to = (p: Pt): Pt => ({ x: p.x * v.z + v.x, y: p.y * v.z + v.y });
  const ns = pick(s.doc, s.sel),
    hover = s.hover && !s.gesture && !s.sel.includes(s.hover) ? find(s.doc, s.hover) : null;
  const scope = s.scope ? find(s.doc, s.scope) : null,
    scopeBox = scope && boundsOf(scope);
  const frame = !s.editing && s.tool !== "nodes" && s.tool !== "pen" ? frameOf(ns) : null;
  const shapes = s.tool === "nodes" || s.tool === "pen" ? ns.flatMap(leaves).filter(isShape) : [];
  const on = new Set(s.anchors);
  const pen = s.pen ? find(s.doc, s.pen.id) : null,
    last = pen?.type === "path" ? pen.subs[s.pen!.sub]?.nodes.at(-1) : null;
  const grad = s.tool === "gradient" && ns.length ? gradientLine(leaves(ns[0])[0]) : null;
  const box = (a: Pt, b: Pt) => {
    const p = to(a),
      q = to(b);
    return {
      x: Math.min(p.x, q.x),
      y: Math.min(p.y, q.y),
      width: Math.abs(p.x - q.x),
      height: Math.abs(p.y - q.y),
    };
  };

  return (
    <g className="overlay" pointerEvents="none">
      {s.doc.guides.map((g) =>
        g.axis === "x" ? (
          <line
            key={g.id}
            className="guide"
            x1={g.pos * v.z + v.x}
            x2={g.pos * v.z + v.x}
            y1={0}
            y2={s.viewport.h}
          />
        ) : (
          <line
            key={g.id}
            className="guide"
            y1={g.pos * v.z + v.y}
            y2={g.pos * v.z + v.y}
            x1={0}
            x2={s.viewport.w}
          />
        ),
      )}
      {scopeBox && (
        <rect
          className="scope"
          {...box(scopeBox, { x: scopeBox.x + scopeBox.w, y: scopeBox.y + scopeBox.h })}
        />
      )}
      {hover && <Outline n={hover} v={v} cls="hover" />}
      {!s.editing && ns.map((n) => <Outline key={n.id} n={n} v={v} cls="picked" />)}
      {frame && (
        <>
          <polygon
            className="frame"
            points={poly(
              [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 1],
              ].map(([x, y]) => to(framePoint(frame, x, y))),
            )}
          />
          {s.tool === "select" &&
            visibleHandles(frame).map(([x, y]) => {
              const p = to(framePoint(frame, x, y));
              return (
                <circle
                  key={`${x}${y}`}
                  className="grip"
                  cx={p.x}
                  cy={p.y}
                  r={x === 0.5 || y === 0.5 ? 3.5 : 4.5}
                />
              );
            })}
        </>
      )}
      {shapes.map((n) => {
        const subs = subsOf(n);
        return (
          <Fragment key={n.id}>
            {shownHandles(n.id, subs).map((h) => {
              const a = to(h.a),
                p = to(h.p);
              return (
                <g key={`${h.si}/${h.i}/${h.side}`} className="handle">
                  <line x1={a.x} y1={a.y} x2={p.x} y2={p.y} />
                  <circle cx={p.x} cy={p.y} r={3.5} />
                </g>
              );
            })}
            {subs.map((sub, si) =>
              sub.nodes.map((a, i) => {
                const p = to(a),
                  key = anchorKey(n.id, si, i),
                  cls = on.has(key) ? "anchor on" : "anchor";
                return a.smooth ? (
                  <circle key={key} className={cls} cx={p.x} cy={p.y} r={4} />
                ) : (
                  <rect
                    key={key}
                    className={cls}
                    x={p.x - 3.5}
                    y={p.y - 3.5}
                    width={7}
                    height={7}
                  />
                );
              }),
            )}
          </Fragment>
        );
      })}
      {last &&
        s.penHover &&
        (() => {
          const a = to(last),
            h = to(last.ho ?? last),
            b = to(s.penHover);
          return (
            <path
              className="rubber"
              d={`M${a.x} ${a.y}C${h.x} ${h.y} ${b.x} ${b.y} ${b.x} ${b.y}`}
            />
          );
        })()}
      {last?.ho &&
        (() => {
          const a = to(last),
            h = to(last.ho);
          return (
            <g className="handle">
              <line x1={a.x} y1={a.y} x2={h.x} y2={h.y} />
              <circle cx={h.x} cy={h.y} r={3.5} />
            </g>
          );
        })()}
      {grad &&
        (() => {
          const a = to(grad.a),
            b = to(grad.b),
            st = grad.g.stops;
          return (
            <g className="gradline">
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
              <circle cx={a.x} cy={a.y} r={6} fill={st[0].color} />
              <circle cx={b.x} cy={b.y} r={6} fill={st[st.length - 1].color} />
            </g>
          );
        })()}
      {s.snapLines.map((l) =>
        l.axis === "x" ? (
          <line
            key={`x${l.pos}`}
            className="snapline"
            x1={l.pos * v.z + v.x}
            x2={l.pos * v.z + v.x}
            y1={0}
            y2={s.viewport.h}
          />
        ) : (
          <line
            key={`y${l.pos}`}
            className="snapline"
            y1={l.pos * v.z + v.y}
            y2={l.pos * v.z + v.y}
            x1={0}
            x2={s.viewport.w}
          />
        ),
      )}
      {s.marquee && <rect className="marquee" {...box(s.marquee.a, s.marquee.b)} />}
    </g>
  );
};

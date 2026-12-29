import { memo } from "react";
import { gradientAttrs, paintBox } from "../io/svgExport";
import { fontStack, layoutText, subsOf } from "../model/geometry";
import { css } from "../model/matrix";
import { toPathData } from "../model/pathData";
import type { Box, Node, Paint, Style } from "../model/types";
import { isShape } from "../model/types";

const paintRef = (p: Paint, id: string) =>
  p.type === "none" ? "none" : p.type === "solid" ? p.color : `url(#${id})`;
const Def = ({ p, id, box }: { p: Paint; id: string; box: Box }) => {
  if (p.type !== "linear" && p.type !== "radial") return null;
  const Tag = `${p.type}Gradient` as "linearGradient";
  return (
    <Tag id={id} gradientUnits="userSpaceOnUse" {...gradientAttrs(p, box)}>
      {[...p.stops]
        .sort((a, b) => a.offset - b.offset)
        .map((s, i) => (
          <stop key={i} offset={s.offset} stopColor={s.color} stopOpacity={s.alpha} />
        ))}
    </Tag>
  );
};
const styleProps = (s: Style, id: string) => ({
  fill: paintRef(s.fill, `${id}-f`),
  fillOpacity: s.fill.type === "solid" ? s.fill.alpha : undefined,
  stroke: s.strokeWidth > 0 ? paintRef(s.stroke, `${id}-s`) : "none",
  strokeOpacity: s.stroke.type === "solid" ? s.stroke.alpha : undefined,
  strokeWidth: s.strokeWidth,
  strokeLinecap: s.cap,
  strokeLinejoin: s.join,
  strokeDasharray: s.dash.length ? s.dash.join(" ") : undefined,
});
const WIRE = {
  fill: "none",
  stroke: "var(--wire)",
  strokeWidth: 1,
  vectorEffect: "non-scaling-stroke" as const,
};

const Shape = ({ n, wire, plain }: { n: Node; wire: boolean; plain?: boolean }) => {
  const look = (s: Style) => (plain ? {} : wire ? WIRE : styleProps(s, n.id));
  if (isShape(n)) {
    const rule = n.type === "path" ? n.rule : undefined;
    return <path d={toPathData(subsOf(n))} fillRule={rule} clipRule={rule} {...look(n.style)} />;
  }
  if (n.type === "text") {
    const t = layoutText(n);
    return (
      <text
        transform={css(n.m)}
        fontFamily={fontStack(n.font)}
        fontSize={n.size}
        fontWeight={n.weight}
        fontStyle={n.italic ? "italic" : undefined}
        letterSpacing={n.tracking || undefined}
        textAnchor={n.align === "center" ? "middle" : n.align === "right" ? "end" : undefined}
        style={{ whiteSpace: "pre" }}
        {...look(n.style)}
      >
        {t.lines.map((l, i) => (
          <tspan key={i} x={0} y={t.baseline + i * t.step}>
            {l}
          </tspan>
        ))}
      </text>
    );
  }
  if (n.type === "image")
    return wire ? (
      <path
        transform={css(n.m)}
        d={`M0 0H${n.w}V${n.h}H0ZL${n.w} ${n.h}M${n.w} 0L0 ${n.h}`}
        {...WIRE}
      />
    ) : (
      <image
        transform={css(n.m)}
        href={n.href}
        width={n.w}
        height={n.h}
        preserveAspectRatio="none"
      />
    );
  return null;
};

/** Draws one node. Nodes are immutable, so memo skips everything an edit did not touch. */
export const NodeView = memo(function NodeView({
  n,
  wire,
  editing,
}: {
  n: Node;
  wire: boolean;
  editing: string | null;
}) {
  if (!n.visible || n.id === editing) return null;
  const shared = {
    opacity: wire || n.opacity === 1 ? undefined : n.opacity,
    style: wire || n.blend === "normal" ? undefined : { mixBlendMode: n.blend },
    pointerEvents: n.locked ? ("none" as const) : undefined,
  };
  if (n.type === "group") {
    const clip = n.clip && n.children.length > 0,
      id = `${n.id}-c`;
    return (
      <g {...shared} clipPath={clip ? `url(#${id})` : undefined}>
        {clip && (
          <clipPath id={id}>
            <Shape n={n.children[0]} wire={false} plain />
          </clipPath>
        )}
        {(clip ? n.children.slice(1) : n.children).map((c) => (
          <NodeView key={c.id} n={c} wire={wire} editing={editing} />
        ))}
      </g>
    );
  }
  const styled = n.type !== "image" && !wire ? n : null,
    box = styled && paintBox(styled);
  return (
    <g data-id={n.id} {...shared}>
      {styled && box && (
        <>
          <Def p={styled.style.fill} id={`${n.id}-f`} box={box} />
          <Def p={styled.style.stroke} id={`${n.id}-s`} box={box} />
        </>
      )}
      <Shape n={n} wire={wire} />
    </g>
  );
});

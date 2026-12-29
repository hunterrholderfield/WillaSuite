import { useMemo } from "react";
import type { CharProps } from "../model/types";
import { useStore } from "../state/store";
import { faceFor } from "../text/fonts";
import type { Face } from "../text/types";

const cache = new Map<string, { d: [string, number][]; w: number }>();
const outline = (face: Face, text: string) => {
  const key = `${face.id}|${text}`;
  let hit = cache.get(key);
  if (!hit) {
    if (cache.size > 800) cache.clear();
    const { glyphs, positions } = face.font.layout(text);
    let x = 0;
    hit = {
      d: glyphs.map((g, i) => {
        const at = x;
        x += positions[i].xAdvance;
        return [g.path.toSVG(), at];
      }),
      w: x,
    };
    cache.set(key, hit);
  }
  return hit;
};

/** A few words drawn with the real font file, exactly as they will look on the page. */
export const TextSample = ({
  text,
  look,
  size,
  color = "currentColor",
}: {
  text: string;
  look: Pick<CharProps, "family" | "weight" | "italic"> & Partial<Pick<CharProps, "caps">>;
  size: number;
  color?: string;
}) => {
  const rev = useStore((s) => s.fontsRev);
  const words = look.caps === "all" ? text.toUpperCase() : text;
  // `rev` is here because a finished font load changes the face.
  const face = useMemo(
    () => faceFor(look.family, look.weight, look.italic),
    [look.family, look.weight, look.italic, rev],
  );
  if (!face) return <span className="cut">{text}</span>;
  const { d, w } = outline(face, words),
    k = size / face.unitsPerEm;
  const h = Math.ceil(size * 1.4),
    line = size * 1.02;
  return (
    <span className="sample">
      <span className="sr">{text}</span>
      <svg width={Math.ceil(w * k) + 2} height={h} aria-hidden="true" fill={color}>
        <g transform={`translate(1 ${line}) scale(${k} ${-k})`}>
          {d.map(([path, x], i) => (
            <path key={i} d={path} transform={`translate(${x} 0)`} />
          ))}
        </g>
      </svg>
    </span>
  );
};

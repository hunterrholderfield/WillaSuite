import { memo } from "react";
import { BINS, type Histogram as Counts } from "../../engine/auto";
import { set, useApp } from "../../state/store";

const shape = (v: number[]) =>
  `M0 100${v.map((n, i) => `L${((i + 0.5) / BINS) * 256} ${(100 - n * 98).toFixed(1)}`).join("")}L256 100Z`;

export const Curves3 = memo(function Curves3({ counts }: { counts: Counts }) {
  return (
    <g className="counts">
      <path d={shape(counts.red)} fill="#e5484d" />
      <path d={shape(counts.green)} fill="#46a758" />
      <path d={shape(counts.blue)} fill="#3e7bdf" />
    </g>
  );
});

const share = (n: number) => `${(n * 100).toFixed(n < 0.01 ? 2 : 1)}%`;

/** How much of the photo is dark, medium and bright. */
export function Histogram() {
  const counts = useApp((s) => s.histogram),
    clipping = useApp((s) => s.clipping),
    flip = () => set({ clipping: !clipping }),
    corner = (side: "dark" | "bright", n: number) => (
      <button
        type="button"
        className={`lost ${side} ${n > 0.0005 ? "is-on" : ""}`}
        aria-pressed={clipping}
        aria-label={side === "dark" ? "Show lost shadows" : "Show lost highlights"}
        title={`${side === "dark" ? "Pure black" : "Pure white"}: ${share(n)} (J)`}
        onClick={flip}
      />
    );
  return (
    <div className="histogram">
      <svg viewBox="0 0 256 100" preserveAspectRatio="none" aria-hidden="true">
        <path className="lines" d="M64 0V100M128 0V100M192 0V100" />
        {counts && <Curves3 counts={counts} />}
      </svg>
      {counts && corner("dark", counts.black)}
      {counts && corner("bright", counts.white)}
    </div>
  );
}

import { useMemo } from "react";
import { TRANSITIONS, type TransitionDef } from "../../core/effects";
import { applyTransition } from "../../state/actions";
import { grab } from "./parts";
import { Sample } from "./Sample";
import { CUT, transitionSample } from "./samples";

function Card({ def }: { def: TransitionDef }) {
  const seq = useMemo(() => transitionSample(def.id), [def]);
  return (
    <button
      type="button"
      className="card"
      title={def.hint}
      {...grab({ type: "transition", id: def.id }, def.label, () => applyTransition(def.id))}
    >
      <Sample seq={seq} still={CUT - 1} play={[CUT - 14, CUT + 12]} />
      <span>{def.label}</span>
    </button>
  );
}

export function TransitionsPanel() {
  return (
    <div className="scroll">
      <p className="note hint">
        Click to add at the cut nearest the playhead, or drag onto a cut. Sound gets a crossfade.
      </p>
      <div className="cards">
        {TRANSITIONS.map((d) => (
          <Card key={d.id} def={d} />
        ))}
      </div>
    </div>
  );
}

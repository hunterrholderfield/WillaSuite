import { type RightTab, set, useStore } from "../state/store";
import { Tabs } from "./controls";
import { ClipInspector } from "./inspector/ClipInspector";
import { Mixer } from "./inspector/Mixer";
import { Scopes } from "./inspector/Scopes";
import { SequenceInspector, TransitionInspector } from "./inspector/SequenceInspector";

const TABS: [RightTab, string][] = [
  ["inspector", "Inspector"],
  ["mixer", "Mixer"],
  ["scopes", "Scopes"],
];

export function Inspector() {
  const tab = useStore((s) => s.right);
  const selection = useStore((s) => s.selection);
  const transition = useStore((s) => s.transition);
  return (
    <section className="inspector" aria-label="Inspector">
      <Tabs label="Inspector" value={tab} options={TABS} onChange={(right) => set({ right })} />
      {tab === "mixer" && <Mixer />}
      {tab === "scopes" && <Scopes />}
      {tab === "inspector" &&
        (selection.length ? (
          <ClipInspector selection={selection} />
        ) : transition ? (
          <TransitionInspector id={transition} />
        ) : (
          <SequenceInspector />
        ))}
    </section>
  );
}

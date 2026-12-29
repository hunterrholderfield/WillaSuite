import { type LeftTab, set, useStore } from "../state/store";
import { Tabs } from "./controls";
import { CaptionsPanel } from "./library/CaptionsPanel";
import { EffectsPanel } from "./library/EffectsPanel";
import { MediaPanel } from "./library/MediaPanel";
import { TitlesPanel } from "./library/TitlesPanel";
import { TransitionsPanel } from "./library/TransitionsPanel";

const TABS: [LeftTab, string][] = [
  ["media", "Media"],
  ["titles", "Titles"],
  ["effects", "Effects"],
  ["transitions", "Transitions"],
  ["captions", "Captions"],
];
const PANELS = {
  media: MediaPanel,
  titles: TitlesPanel,
  effects: EffectsPanel,
  transitions: TransitionsPanel,
  captions: CaptionsPanel,
};

export function Library() {
  const tab = useStore((s) => s.left);
  const Panel = PANELS[tab];
  return (
    <section className="library" aria-label="Library">
      <Tabs label="Library" value={tab} options={TABS} onChange={(left) => set({ left })} />
      <Panel />
    </section>
  );
}

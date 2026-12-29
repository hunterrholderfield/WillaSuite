import "./mix.css";
import { type CSSProperties, memo } from "react";
import { effectById } from "../../dsp/effects";
import type { Effect, Id, Track } from "../../model/types";
import { addBus, addTrack, toggleEffect } from "../../state/mix";
import { get, set, useStore } from "../../state/store";
import { AddEffect } from "../effects/AddEffect";
import { openEffect } from "../effects/open";
import { LevelMeter } from "../meter/LevelMeter";
import { Icon } from "./icons";
import { DB_MARKS, dbToPos } from "./levels";
import {
  MainFader,
  OutputSelect,
  PanFader,
  Sends,
  TrackName,
  TrackSwitches,
  trackColor,
  VolumeFader,
} from "./parts";

/** One upright strip per track, bus and the main output. Fills its parent and scrolls sideways. */
export function MixerView() {
  const tracks = useStore((s) => s.project.tracks),
    buses = tracks.some((t) => t.kind === "bus");
  return (
    <section className="mx-mixer" aria-label="Mixer">
      <div className="mx-strips">
        {tracks
          .filter((t) => t.kind === "audio")
          .map((t) => (
            <Strip key={t.id} track={t} number={tracks.indexOf(t) + 1} />
          ))}
        {buses && <hr />}
        {tracks
          .filter((t) => t.kind === "bus")
          .map((t) => (
            <Strip key={t.id} track={t} number={tracks.indexOf(t) + 1} />
          ))}
        <div className="mx-more">
          <button type="button" className="mx-tool" onClick={() => addTrack()}>
            <Icon name="plus" /> Track
          </button>
          <button type="button" className="mx-tool" onClick={addBus}>
            <Icon name="bus" /> Bus
          </button>
        </div>
      </div>
      <MainStrip />
    </section>
  );
}

const Strip = memo(function Strip({ track, number }: { track: Track; number: number }) {
  const chosen = useStore((s) => s.track === track.id);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be a grid in every browser.
    <div
      className="mx-strip"
      role="group"
      aria-label={track.name}
      data-chosen={chosen || undefined}
      style={trackColor(track.color)}
      onPointerDown={() => set({ track: track.id })}
      onFocus={() => {
        if (get().track !== track.id) set({ track: track.id });
      }}
    >
      <header>
        <b>{number}</b>
        <TrackName track={track} />
      </header>
      <div className="mx-strip-scroll">
        <Slots owner={track.id} effects={track.effects} />
        <Sends track={track} />
      </div>
      <OutputSelect track={track} />
      <div className="mx-strip-pan">
        <PanFader track={track} />
      </div>
      <TrackSwitches track={track} />
      <div className="mx-strip-level">
        <DbScale />
        <VolumeFader track={track} direction="up" field />
        <LevelMeter id={track.id} />
      </div>
    </div>
  );
});

function MainStrip() {
  const effects = useStore((s) => s.project.master.effects),
    chosen = useStore((s) => s.track === "main");
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be a grid in every browser.
    <div
      className="mx-strip mx-strip-main"
      role="group"
      aria-label="Main output"
      data-chosen={chosen || undefined}
      onPointerDown={() => set({ track: "main" })}
      onFocus={() => set({ track: "main" })}
    >
      <header>
        <button type="button" className="mx-name">
          Main
        </button>
      </header>
      <div className="mx-strip-scroll">
        <Slots owner="main" effects={effects} />
      </div>
      <div className="mx-strip-level">
        <DbScale />
        <MainFader />
        <LevelMeter id="main" />
      </div>
    </div>
  );
}

const DbScale = () => (
  <div className="mx-db" aria-hidden="true">
    {DB_MARKS.map((db) => (
      <span key={db} style={{ "--at": dbToPos(db) } as CSSProperties}>
        {db > 0 ? `+${db}` : db}
      </span>
    ))}
  </div>
);

/** The effects of a strip in order. A click opens one in the inspector, the light turns it on or off. */
function Slots({ owner, effects }: { owner: Id | "main"; effects: Effect[] }) {
  return (
    <div className="mx-slots">
      {effects.map((e) => {
        const name = effectById(e.type)?.name ?? "Unknown effect";
        return (
          <div key={e.id} data-off={!e.on || undefined}>
            <button
              type="button"
              className="mx-light"
              aria-label={`${name} on`}
              title={e.on ? `Turn ${name} off` : `Turn ${name} on`}
              aria-pressed={e.on}
              onClick={() => toggleEffect(owner, e.id)}
            />
            <button type="button" title={`Edit ${name}`} onClick={() => openEffect(owner, e.id)}>
              {name}
            </button>
          </div>
        );
      })}
      <AddEffect owner={owner} className="mx-add">
        Add effect
      </AddEffect>
    </div>
  );
}

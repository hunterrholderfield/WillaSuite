/** The controls of one track, shared by the timeline, the mixer and the inspector. */
import { type CSSProperties, useId, useState } from "react";
import { listInputs } from "../../engine/record";
import {
  type Effect,
  type Id,
  laneValue,
  MIN_DB,
  type Project,
  type Track,
} from "../../model/types";
import { lanePoints, laneTargets, setMasterVolume, setSend, setTrack } from "../../state/mix";
import { get, set, useStore } from "../../state/store";
import { position } from "../../state/transport";
import { useLive } from "../meter/loop";
import { Fader, oneStep, Popover, Select, TextField, ValueField } from "./controls";
import { dbScale, formatDb, formatPan } from "./levels";

/** One per track color in app.css. */
const COLOR_NAMES = ["Collar", "Tag", "Teal", "Rose", "Rust", "Blue", "Violet", "Stone"];
export const trackColor = (color: number) =>
  ({ "--track": `var(--track-${color})` }) as CSSProperties;
/** The name shown for a track that has none. */
export const nameOf = (t: Track) => t.name || (t.kind === "bus" ? "Bus" : "Track");

export function ColorPicker({ track }: { track: Track }) {
  const name = useId();
  return (
    <div className="mx-colors" role="radiogroup" aria-label="Color">
      {COLOR_NAMES.map((color, i) => (
        <input
          key={color}
          type="radio"
          name={name}
          checked={track.color === i}
          aria-label={color}
          title={color}
          style={trackColor(i)}
          onChange={() => setTrack(track.id, { color: i })}
        />
      ))}
    </div>
  );
}

export const TrackName = ({ track }: { track: Track }) => (
  <TextField
    className="mx-name"
    label={track.kind === "bus" ? "Bus name" : "Track name"}
    text={track.name}
    onText={(name) => {
      if (name.trim()) setTrack(track.id, { name: name.trim() });
    }}
  />
);

/** Mute, solo and, on audio tracks, whether the track records. */
export function TrackSwitches({ track }: { track: Track }) {
  const recording = useStore((s) => s.transport === "recording");
  return (
    <div className="mx-switches">
      {track.kind === "audio" && (
        <button
          type="button"
          className="mx-arm"
          aria-label="Record on this track"
          title="Record on this track"
          aria-pressed={track.armed}
          disabled={recording}
          onClick={() => setTrack(track.id, { armed: !track.armed })}
        >
          <i />
        </button>
      )}
      <button
        type="button"
        className="mx-mute"
        aria-label="Mute"
        title="Mute"
        aria-pressed={track.mute}
        onClick={() => setTrack(track.id, { mute: !track.mute })}
      >
        M
      </button>
      <button
        type="button"
        className="mx-solo"
        aria-label="Solo"
        title="Solo: hear only this"
        aria-pressed={track.solo}
        onClick={() => setTrack(track.id, { solo: !track.solo })}
      >
        S
      </button>
    </div>
  );
}

/** The value automation gives at the cursor or playback position, or null without automation. */
const useAutomated = (track: Track, target: string): number | null => {
  const points = lanePoints(track, target),
    at = useStore((s) => s.mixCursor),
    [, refresh] = useState(0);
  const now = () =>
    points.length ? laneValue(points, get().transport === "stopped" ? at : position("mix")) : null;
  const value = now();
  useLive(() => {
    const next = now();
    if (next !== null && Math.abs(next - (value ?? 0)) > 0.02) refresh((n) => n + 1);
  });
  return value;
};
const AUTOMATED = "Set by automation. Clear the automation to use this control.";

export function VolumeFader({
  track,
  direction,
  field,
}: {
  track: Track;
  direction: "up" | "right";
  /** Shows the number as text that can be edited. */
  field?: boolean;
}) {
  const auto = useAutomated(track, "volume"),
    [{ spec }] = laneTargets(track),
    value = auto ?? track.volume,
    bind = oneStep("Change volume", (volume: number) => setTrack(track.id, { volume }));
  return (
    <>
      <Fader
        spec={spec}
        scale={dbScale}
        origin={0}
        steps={[0.1, 0.5, 3]}
        value={value}
        direction={direction}
        label={`Volume of ${nameOf(track)}`}
        disabled={auto !== null}
        title={auto !== null ? AUTOMATED : undefined}
        {...bind}
      />
      {field ? (
        <ValueField spec={spec} value={value} disabled={auto !== null} {...bind} />
      ) : (
        <output className="mx-readout">{formatDb(value)}</output>
      )}
    </>
  );
}
export function PanFader({ track }: { track: Track }) {
  const auto = useAutomated(track, "pan"),
    { spec } = laneTargets(track)[1],
    value = auto ?? track.pan;
  return (
    <>
      <Fader
        spec={spec}
        steps={[0.01, 0.05, 0.25]}
        value={value}
        label={`Pan of ${nameOf(track)}`}
        disabled={auto !== null}
        title={auto !== null ? AUTOMATED : undefined}
        {...oneStep("Change pan", (pan: number) => setTrack(track.id, { pan }))}
      />
      <output className="mx-readout">{formatPan(value)}</output>
    </>
  );
}
export function MainFader({ direction = "up" }: { direction?: "up" | "right" }) {
  const value = useStore((s) => s.project.master.volume),
    spec = {
      id: "volume",
      label: "Main volume",
      min: MIN_DB,
      max: 12,
      default: 0,
      step: 0.1,
      unit: "dB" as const,
    },
    bind = oneStep("Change volume", setMasterVolume);
  return (
    <>
      <Fader
        spec={spec}
        scale={dbScale}
        origin={0}
        steps={[0.1, 0.5, 3]}
        value={value}
        direction={direction}
        {...bind}
      />
      <ValueField spec={spec} value={value} {...bind} />
    </>
  );
}

export const busesOf = (p: Project) => p.tracks.filter((t) => t.kind === "bus");
export function OutputSelect({ track }: { track: Track }) {
  const project = useStore((s) => s.project);
  if (track.kind === "bus")
    return (
      <span className="mx-fixed" title="Buses always go to the main output">
        Main
      </span>
    );
  return (
    <Select
      label="Output"
      value={track.output ?? ""}
      onChange={(v) => setTrack(track.id, { output: v || null })}
    >
      <option value="">Main</option>
      {busesOf(project).map((b) => (
        <option key={b.id} value={b.id}>
          {nameOf(b)}
        </option>
      ))}
    </Select>
  );
}

/** Of the input device, as far as is known. */
let inputCount = 2;
export function InputSelect({ track }: { track: Track }) {
  const [count, setCount] = useState(inputCount),
    device = useStore((s) => s.device),
    most = Math.max(count, ...track.input.map((c) => c + 1));
  // Asking for devices can bring up a permission request, so it waits until someone reaches for the list.
  const look = () => {
    void listInputs().then(
      (all) => {
        const used = all.find((d) => (device ? d.id === device : d.isDefault)) ?? all[0];
        if (!used) return;
        inputCount = Math.max(1, used.channels);
        setCount(inputCount);
      },
      () => {},
    );
  };
  return (
    <Select
      label="Input to record"
      value={track.input.join("+")}
      onFocus={look}
      onChange={(v) => setTrack(track.id, { input: v.split("+").map(Number) })}
    >
      {Array.from({ length: most }, (_, i) => (
        <option key={`m${i + 1}`} value={String(i)}>
          Input {i + 1}
        </option>
      ))}
      {Array.from({ length: Math.floor(most / 2) }, (_, i) => (
        <option key={`s${i + 1}`} value={`${i * 2}+${i * 2 + 1}`}>
          Stereo {i * 2 + 1} and {i * 2 + 2}
        </option>
      ))}
    </Select>
  );
}

export const showLane = (track: Id, target: string | null) => {
  const { [track]: _, ...rest } = get().shownLanes;
  set({ shownLanes: target ? { ...rest, [track]: target } : rest });
};
/** Picks which automation is drawn over the clips. A dot marks what is automated. */
export function LaneSelect({ track }: { track: Track }) {
  const shown = useStore((s) => s.shownLanes[track.id]),
    targets = laneTargets(track),
    known = targets.some((t) => t.target === shown);
  return (
    <Select
      label="Automation to show"
      value={known ? (shown as string) : ""}
      onChange={(v) => showLane(track.id, v || null)}
    >
      <option value="">{track.lanes.length ? "Automation •" : "Automation"}</option>
      {targets.map((t) => (
        <option key={t.target} value={t.target}>
          {t.label}
          {lanePoints(track, t.target).length ? " •" : ""}
        </option>
      ))}
    </Select>
  );
}

const SEND = {
  id: "volume",
  label: "Send",
  min: MIN_DB,
  max: 12,
  default: 0,
  step: 0.1,
  unit: "dB" as const,
};
/** How much of a track also goes to each bus. */
export function Sends({ track }: { track: Track }) {
  const buses = busesOf(useStore((s) => s.project)),
    free = buses.filter((b) => !track.sends.some((s) => s.bus === b.id));
  if (track.kind === "bus") return null;
  return (
    <div className="mx-sends">
      {track.sends.map((s) => {
        const bus = buses.find((b) => b.id === s.bus);
        if (!bus) return null;
        return (
          <div key={s.bus} style={trackColor(bus.color)}>
            <span title={nameOf(bus)}>{nameOf(bus)}</span>
            <output className="mx-readout">{formatDb(s.level)}</output>
            <button
              type="button"
              className="mx-tiny"
              aria-label={`Remove send to ${nameOf(bus)}`}
              title={`Remove send to ${nameOf(bus)}`}
              onClick={() => setSend(track.id, s.bus, null)}
            >
              ×
            </button>
            <Fader
              spec={SEND}
              scale={dbScale}
              origin={0}
              steps={[0.1, 0.5, 3]}
              value={s.level}
              label={`Send to ${nameOf(bus)}`}
              {...oneStep("Change send", (v: number) => setSend(track.id, s.bus, v))}
            />
          </div>
        );
      })}
      {free.length > 0 && (
        <Popover label="Add send" button="Add send" className="mx-add">
          {(close) => (
            <div className="mx-menu">
              {free.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    setSend(track.id, b.id, -6);
                    close();
                  }}
                >
                  {nameOf(b)}
                </button>
              ))}
            </div>
          )}
        </Popover>
      )}
    </div>
  );
}

export const effectCount = (list: Effect[]) =>
  list.length === 1 ? "1 effect" : `${list.length} effects`;

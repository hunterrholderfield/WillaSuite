import "./effects.css";
import { Switch } from "@willasuite/ui";
import type { ParamSpec } from "../../dsp/types";
import type { Clip, FadeShape } from "../../model/types";
import { crossfade, joinClips, setClip } from "../../state/mix";
import { useStore } from "../../state/store";
import { oneStep, Select, TextField } from "../mix/controls";
import { formatTime, parseTime } from "../time/format";
import { ParamList } from "./ParamList";

const GAIN: ParamSpec = {
  id: "gain",
  label: "Volume",
  min: -48,
  max: 24,
  default: 0,
  step: 0.1,
  unit: "dB",
};
const SHAPES: { id: FadeShape; label: string }[] = [
  { id: "equal", label: "Even loudness" },
  { id: "linear", label: "Straight" },
  { id: "smooth", label: "Smooth" },
  { id: "fast", label: "Fast start" },
  { id: "slow", label: "Slow start" },
];

/** The settings of the selected clips. With several, a change applies to all of them. */
export function ClipInspector() {
  const project = useStore((s) => s.project),
    ids = useStore((s) => s.clips),
    format = useStore((s) => s.timeFormat),
    clips = project.tracks.flatMap((t) => t.clips.filter((c) => ids.includes(c.id))),
    [first] = clips,
    one = clips.length === 1;
  if (!first) return null;
  const field = (
      label: string,
      value: number,
      put: (at: number) => Partial<Clip>,
      // Lengths are always clock time, because bars and beats count from one.
      as: typeof format = "time",
    ) => (
      <div className="fx-choice">
        <span aria-hidden="true">{label}</span>
        <TextField
          className="mx-value"
          label={label}
          text={formatTime(value, project, as, true)}
          onText={(text) => {
            const at = parseTime(text, project, as);
            if (at !== null) setClip(put(at));
          }}
        />
      </div>
    ),
    fade = (label: string, key: "fadeIn" | "fadeOut") => (
      <div className="fx-fade">
        {field(label, first[key].length, (length) => ({ [key]: { ...first[key], length } }))}
        <Select
          label={`${label} shape`}
          value={first[key].shape}
          onChange={(v) => setClip({ [key]: { ...first[key], shape: v as FadeShape } })}
        >
          {SHAPES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </Select>
      </div>
    );
  return (
    <section className="fx-inspect" aria-label="Clip">
      {one ? (
        <TextField
          className="fx-title"
          label="Clip name"
          text={first.name}
          onText={(name) => {
            if (name.trim()) setClip({ name: name.trim() });
          }}
        />
      ) : (
        <h3>{clips.length} clips</h3>
      )}
      {one && (
        <>
          {field("Start", first.start, (start) => ({ start }), format)}
          {field("Length", first.length, (length) => ({ length }))}
          {field("Starts in the sound at", first.offset, (offset) => ({ offset }))}
        </>
      )}
      <ParamList
        params={[GAIN]}
        values={{ gain: first.gain }}
        {...oneStep("Change clip volume", (v: Record<string, number>) => setClip({ gain: v.gain }))}
      />
      {fade("Fade in", "fadeIn")}
      {fade("Fade out", "fadeOut")}
      <Switch
        label="Muted"
        checked={clips.every((c) => c.muted)}
        onChange={(muted) => setClip({ muted })}
      />
      {!one && (
        <div className="fx-buttons">
          <button type="button" className="w-button" onClick={() => crossfade()}>
            Crossfade
          </button>
          <button type="button" className="w-button" onClick={joinClips}>
            Join
          </button>
        </div>
      )}
    </section>
  );
}

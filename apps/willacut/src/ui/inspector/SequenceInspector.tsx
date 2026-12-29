import { TRANSITIONS } from "../../core/effects";
import { RATES, sequenceLength, timecode, transitionSpan } from "../../core/time";
import type { Marker, Rate } from "../../core/types";
import {
  clearMarks,
  patchMarker,
  patchTransition,
  removeMarker,
  removeTransition,
} from "../../state/actions";
import { edit, endGesture, set, setFrame, useSequence } from "../../state/store";
import { IconButton, NumberField, Section, Select, TimeField } from "../controls";

const rateLabel = (rate: Rate) =>
  RATES.find((r) => r.rate[0] === rate[0] && r.rate[1] === rate[1])?.label ??
  String(Math.round((rate[0] / rate[1]) * 1000) / 1000);

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <span>{name}</span>
      <span className="value">{children}</span>
    </div>
  );
}

export function SequenceInspector() {
  const seq = useSequence();
  const clips = [...seq.video, ...seq.audio].reduce((n, t) => n + t.clips.length, 0);
  const { in: from, out: to } = seq.range;
  const length = sequenceLength(seq);
  return (
    <div className="scroll">
      <div className="clip-name">
        <input
          key={seq.id + seq.name}
          type="text"
          aria-label="Sequence name"
          defaultValue={seq.name}
          spellCheck={false}
          onBlur={(e) => {
            const name = e.currentTarget.value.trim();
            if (!name) e.currentTarget.value = seq.name;
            else if (name !== seq.name)
              edit((_p, s) => {
                s.name = name;
              });
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") e.currentTarget.value = seq.name;
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
        />
      </div>
      <p className="note under">Sequence. Select a clip to change it here.</p>
      <Section title="Picture">
        <Fact name="Size">
          {seq.width} × {seq.height}
        </Fact>
        <Fact name="Frame rate">{rateLabel(seq.rate)} fps</Fact>
        <Fact name="Length">
          <span className="mono">{timecode(seq.rate, length)}</span>
        </Fact>
        <Fact name="Contents">
          {clips} {clips === 1 ? "clip" : "clips"}, {seq.video.length} video, {seq.audio.length}{" "}
          audio
        </Fact>
        <div className="links">
          <button type="button" className="link" onClick={() => set({ dialog: "sequence" })}>
            Sequence settings
          </button>
        </div>
      </Section>
      {(from !== null || to !== null) && (
        <Section title="Marked range">
          <Fact name="From">
            <span className="mono">{timecode(seq.rate, from ?? 0)}</span>
          </Fact>
          <Fact name="To">
            <span className="mono">{timecode(seq.rate, to ?? length)}</span>
          </Fact>
          <div className="links">
            <button type="button" className="link" onClick={clearMarks}>
              Clear
            </button>
          </div>
        </Section>
      )}
      <Section title="Markers">
        {seq.markers.length ? (
          <ul className="markers">
            {[...seq.markers]
              .sort((a, b) => a.frame - b.frame)
              .map((m) => (
                <MarkerRow key={m.id} marker={m} rate={seq.rate} />
              ))}
          </ul>
        ) : (
          <p className="note">Add markers with the button under the picture.</p>
        )}
      </Section>
    </div>
  );
}

function MarkerRow({ marker, rate }: { marker: Marker; rate: Rate }) {
  return (
    <li>
      <label className="dot" style={{ background: marker.color }}>
        <input
          type="color"
          aria-label="Marker color"
          value={marker.color.slice(0, 7)}
          onChange={(e) => patchMarker(marker.id, { color: e.target.value }, `marker-${marker.id}`)}
          onBlur={endGesture}
        />
      </label>
      <input
        type="text"
        aria-label="Marker name"
        placeholder="Marker"
        value={marker.name}
        onChange={(e) => patchMarker(marker.id, { name: e.target.value }, `name-${marker.id}`)}
        onBlur={endGesture}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
      />
      <button
        type="button"
        className="link mono"
        title="Go to marker"
        onClick={() => setFrame(marker.frame)}
      >
        {timecode(rate, marker.frame)}
      </button>
      <IconButton icon="trash" label="Delete marker" onClick={() => removeMarker(marker.id)} />
    </li>
  );
}

export function TransitionInspector({ id }: { id: string }) {
  const seq = useSequence();
  const track = [...seq.video, ...seq.audio].find((t) => t.transitions.some((x) => x.id === id));
  const tr = track?.transitions.find((x) => x.id === id);
  if (!track || !tr) return null;
  const span = transitionSpan(track, tr);
  const name = (clip: string | null) => track.clips.find((c) => c.id === clip)?.name;
  const [left, right] = [name(tr.left), name(tr.right)];
  const def = TRANSITIONS.find((d) => d.id === tr.type);
  const sound = track.kind === "audio";
  return (
    <div className="scroll">
      <h3 className="big-name">{sound ? "Crossfade" : (def?.label ?? tr.type)}</h3>
      <p className="note under">
        {left && right
          ? `From ${left} to ${right}.`
          : right
            ? `Opens ${right}.`
            : `Closes ${left ?? "the clip"}.`}
      </p>
      <Section title="Transition">
        {!sound && (
          <div className="field">
            <span>Type</span>
            <Select
              label="Transition type"
              value={tr.type}
              options={TRANSITIONS.map((d) => [d.id, d.label])}
              onChange={(type) => patchTransition(id, { type })}
            />
          </div>
        )}
        <div className="field">
          <span>Length</span>
          <span className="pair">
            <NumberField
              label="Length in frames"
              value={tr.length}
              min={2}
              unit="f"
              onChange={(v) => patchTransition(id, { length: Math.round(v) }, `length-${id}`)}
            />
            <TimeField
              label="Length"
              rate={seq.rate}
              frame={tr.length}
              onChange={(f) => patchTransition(id, { length: Math.max(2, f) })}
            />
          </span>
        </div>
        {span && (
          <Fact name="Starts at">
            <button type="button" className="link mono" onClick={() => setFrame(span[0])}>
              {timecode(seq.rate, span[0])}
            </button>
          </Fact>
        )}
        {def && !sound && <p className="note">{def.hint}</p>}
        <div className="links">
          <button type="button" className="link" onClick={() => removeTransition(id)}>
            Remove transition
          </button>
        </div>
      </Section>
    </div>
  );
}

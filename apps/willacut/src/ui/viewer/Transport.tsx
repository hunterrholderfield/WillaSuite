import { useEffect, useRef } from "react";
import {
  nearestRate,
  parseTimecode,
  sequenceLength,
  timecode,
  toFrames,
  toSeconds,
} from "../../core/time";
import type { MediaRef, Rate } from "../../core/types";
import { addMarker, jumpToEdit, mark, type PlaceMode, placeMedia } from "../../state/actions";
import {
  activeSequence,
  get,
  type State,
  set,
  setFrame,
  useSequence,
  useStore,
} from "../../state/store";
import { shuttle, step, togglePlay } from "../../state/transport";
import { Icon, IconButton } from "../controls";
import { openExport } from "../ExportDialog";

/** Frames of a file are counted at its own rate. Sounds use the sequence's. */
export const sourceRate = (m: MediaRef | undefined): Rate =>
  m?.fps ? nearestRate(m.fps) : activeSequence(get().project).rate;

export const seekSource = (m: MediaRef, seconds: number) =>
  set({ sourceTime: Math.min(m.duration, Math.max(0, seconds)), shuttle: 0 });

/** The position as timecode. Written straight to the page, because it changes with every frame. */
function Position(p: { rate: Rate; read: (s: State) => number; go: (frame: number) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const latest = useRef(p);
  latest.current = p;
  const show = () => {
    const { rate, read } = latest.current;
    const text = timecode(rate, read(get()));
    if (ref.current && ref.current !== document.activeElement && ref.current.value !== text)
      ref.current.value = text;
  };
  useEffect(() => useStore.subscribe(show), []);
  useEffect(show);
  return (
    <input
      ref={ref}
      className="tc now"
      type="text"
      aria-label="Position"
      title="Type a time, or +10 to go ten frames on"
      spellCheck={false}
      onFocus={(e) => e.target.select()}
      onBlur={show}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          const f = parseTimecode(p.rate, e.currentTarget.value, p.read(get()));
          if (f !== null) p.go(f);
        }
        if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
      }}
    />
  );
}

function PlayButtons() {
  const speed = useStore((s) => s.shuttle);
  return (
    <>
      <IconButton icon="stepBack" label="Back one frame" keys="Left" onClick={() => step(-1)} />
      <IconButton
        icon="back"
        label="Play backwards"
        keys="J"
        on={speed < 0}
        onClick={() => shuttle(-1)}
      />
      <button
        type="button"
        className="play"
        aria-label={speed ? "Pause" : "Play"}
        title={speed ? "Pause (Space or K)" : "Play (Space)"}
        onClick={togglePlay}
      >
        <Icon name={speed ? "pause" : "play"} />
      </button>
      <IconButton
        icon="play"
        label="Play, press again to go faster"
        keys="L"
        on={speed > 1}
        onClick={() => shuttle(1)}
      />
      <IconButton icon="stepOn" label="Forward one frame" keys="Right" onClick={() => step(1)} />
    </>
  );
}

function Loop() {
  const loop = useStore((s) => s.loop);
  return <IconButton icon="loop" label="Loop" on={loop} onClick={() => set({ loop: !loop })} />;
}

function Marks() {
  return (
    <>
      <IconButton icon="markIn" label="Mark in" keys="I" onClick={() => mark("in")} />
      <IconButton icon="markOut" label="Mark out" keys="O" onClick={() => mark("out")} />
    </>
  );
}

export function SequenceTransport() {
  const seq = useSequence();
  return (
    <div className="transport">
      <div className="keys">
        <Position rate={seq.rate} read={(s) => s.frame} go={setFrame} />
        <Marks />
        <IconButton icon="marker" label="Add marker" keys="M" onClick={() => addMarker()} />
      </div>
      <div className="keys">
        <IconButton icon="first" label="Previous edit" keys="Up" onClick={() => jumpToEdit(-1)} />
        <PlayButtons />
        <IconButton icon="last" label="Next edit" keys="Down" onClick={() => jumpToEdit(1)} />
      </div>
      <div className="keys end">
        <Loop />
        <IconButton
          icon="camera"
          label="Save this frame as an image"
          onClick={() => openExport("png")}
        />
        <span className="tc total" title="Length">
          {timecode(seq.rate, sequenceLength(seq))}
        </span>
      </div>
    </div>
  );
}

const PLACES: [PlaceMode, string, string][] = [
  ["insert", "Insert", "Insert at the playhead and push later clips along"],
  ["overwrite", "Overwrite", "Place at the playhead over what is there"],
  ["append", "Add to end", "Add after the last clip"],
];

export function ClipTransport({ item }: { item: MediaRef }) {
  const rate = sourceRate(item);
  return (
    <div className="transport">
      <div className="keys">
        <Position
          rate={rate}
          read={(s) => Math.round(toFrames(rate, s.sourceTime))}
          go={(f) => seekSource(item, toSeconds(rate, f))}
        />
        <Marks />
      </div>
      <div className="keys">
        <PlayButtons />
      </div>
      <div className="keys end">
        <Loop />
        {PLACES.map(([mode, label, hint]) => (
          <button
            key={mode}
            type="button"
            className="place"
            title={hint}
            aria-label={label}
            onClick={() => placeMedia([item.id], mode)}
          >
            <Icon name={mode} />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

import { useState } from "react";
import { sequenceLength } from "../core/time";
import type { MediaRef } from "../core/types";
import { mountSequencePreview, mountSourcePreview } from "../engine/preview";
import { set, useSequence, useStore } from "../state/store";
import { Icon, IconButton, Select } from "./controls";
import { chooseMedia } from "./library/MediaPanel";
import { ClipBar, Wave } from "./viewer/ClipBar";
import { Handles } from "./viewer/Handles";
import { Stage, type Zoom } from "./viewer/Stage";
import { ClipTransport, SequenceTransport } from "./viewer/Transport";

const ZOOMS: [string, string][] = [
  ["fit", "Fit"],
  ...[0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 4].map((z): [string, string] => [String(z), `${z * 100}%`]),
];
const QUALITY: [string, string][] = [
  ["1", "Full"],
  ["0.5", "Half"],
  ["0.25", "Quarter"],
];

function Speed() {
  const speed = useStore((s) => s.shuttle);
  return speed === 0 || speed === 1 ? null : (
    <output className="speed">{speed < 0 ? `Back ${-speed}×` : `${speed}×`}</output>
  );
}

function SafeAreas() {
  return (
    <svg className="safe" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <rect x="5" y="5" width="90" height="90" />
      <rect x="10" y="10" width="80" height="80" />
      <path d="M50 47v6M48 50h4" />
    </svg>
  );
}

export function Viewer() {
  const viewer = useStore((s) => s.viewer);
  const item = useStore((s) => s.project.media.find((m) => m.id === s.sourceId));
  const quality = useStore((s) => s.quality);
  const safe = useStore((s) => s.safeAreas);
  const seq = useSequence();
  const [zooms, setZooms] = useState<Record<"source" | "sequence", Zoom>>({
    source: "fit",
    sequence: "fit",
  });
  const [crop, setCrop] = useState(false);
  const clip = viewer === "source";
  const zoom = zooms[viewer];
  return (
    <section className="viewer" aria-label="Viewer">
      <header>
        {/* biome-ignore lint/a11y/useSemanticElements: A fieldset brings its own layout. */}
        <div className="switch" role="group" aria-label="Viewer shows">
          <button type="button" aria-pressed={clip} onClick={() => set({ viewer: "source" })}>
            Clip
          </button>
          <button type="button" aria-pressed={!clip} onClick={() => set({ viewer: "sequence" })}>
            Sequence
          </button>
        </div>
        <span className="title" title={clip ? item?.name : seq.name}>
          {clip ? item?.name : seq.name}
        </span>
        {!clip && (
          <>
            <IconButton
              icon="crop"
              label="Crop on the picture"
              on={crop}
              onClick={() => setCrop(!crop)}
            />
            <IconButton
              icon="safe"
              label="Safe areas"
              on={safe}
              onClick={() => set({ safeAreas: !safe })}
            />
          </>
        )}
        <Select
          label="Zoom"
          value={String(zoom)}
          options={ZOOMS}
          onChange={(v) => setZooms({ ...zooms, [viewer]: v === "fit" ? v : Number(v) })}
        />
        <Select
          label="Preview quality"
          value={String(quality)}
          options={QUALITY}
          onChange={(v) => set({ quality: Number(v) as typeof quality })}
        />
      </header>
      {clip ? <ClipView item={item} zoom={zoom} /> : <SequenceView zoom={zoom} crop={crop} />}
    </section>
  );
}

function SequenceView({ zoom, crop }: { zoom: Zoom; crop: boolean }) {
  const seq = useSequence();
  const safe = useStore((s) => s.safeAreas);
  const anyMedia = useStore((s) => s.project.media.length > 0);
  const empty = sequenceLength(seq) === 0;
  return (
    <>
      <Stage
        width={seq.width}
        height={seq.height}
        zoom={zoom}
        mount={mountSequencePreview}
        over={(k) =>
          empty ? null : (
            <>
              {safe && <SafeAreas />}
              <Handles k={k} crop={crop} />
            </>
          )
        }
      >
        <Speed />
        {empty && (
          <div className="blank">
            <Icon name={anyMedia ? "insert" : "import"} />
            <h2>{anyMedia ? "This sequence is empty" : "Start with your footage"}</h2>
            {anyMedia ? (
              <p>Drag a file from the library to the timeline below to place the first clip.</p>
            ) : (
              <>
                <p>Drop video, sound or images anywhere in this window.</p>
                <button type="button" className="big-button" onClick={chooseMedia}>
                  Import files
                </button>
              </>
            )}
          </div>
        )}
      </Stage>
      <SequenceTransport />
    </>
  );
}

function ClipView({ item, zoom }: { item: MediaRef | undefined; zoom: Zoom }) {
  const lost = useStore((s) => item !== undefined && s.offline.includes(item.id));
  const why = useStore((s) => (item ? s.unreadable[item.id] : undefined));
  if (!item || lost)
    return (
      <div className="stage">
        <div className="blank">
          <Icon name={lost ? "warn" : "video"} />
          <h2>
            {lost ? (why ? "This file cannot be opened" : "This file is missing") : "No clip open"}
          </h2>
          <p>
            {lost
              ? (why ?? "It was moved, renamed or deleted. Find it to use it again.")
              : "Double-click a file in the library to watch it, mark a part, and place it."}
          </p>
          {lost && (
            <button type="button" className="big-button" onClick={() => set({ dialog: "relink" })}>
              Find the file
            </button>
          )}
        </div>
      </div>
    );
  const sound = item.kind === "audio";
  return (
    <>
      <Stage
        key={item.id}
        width={sound ? 640 : item.width}
        height={sound ? 200 : item.height}
        zoom={sound ? "fit" : zoom}
        mount={mountSourcePreview}
        over={sound ? () => <SoundCard item={item} /> : undefined}
      >
        <Speed />
      </Stage>
      {item.kind !== "image" && <ClipBar item={item} />}
      <ClipTransport item={item} />
    </>
  );
}

function SoundCard({ item }: { item: MediaRef }) {
  return (
    <div className="sound-card">
      <Wave item={item} />
      <b>{item.name}</b>
    </div>
  );
}

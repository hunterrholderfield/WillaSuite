import { useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { parseTimecode, timecode } from "../../core/time";
import { addMarker, duplicateSequence, removeSequence } from "../../state/actions";
import {
  activeSequence,
  get,
  openSequence,
  set,
  setFrame,
  type Tool,
  useStore,
} from "../../state/store";
import { IconButton, type IconName } from "../controls";
import { setView, useView, zoomBy, zoomRange, zoomTo, zoomToFit } from "./view";

/** The keys are wired by the app. They are named here so that people can learn them. */
const TOOLS: { id: Tool; label: string; keys: string }[] = [
  { id: "select", label: "Select and move", keys: "V" },
  { id: "cut", label: "Cut", keys: "C" },
  { id: "ripple", label: "Ripple trim, later clips follow", keys: "B" },
  { id: "roll", label: "Roll, move a cut", keys: "N" },
  { id: "slip", label: "Slip, change what a clip shows", keys: "Y" },
  { id: "slide", label: "Slide between neighbors", keys: "U" },
  { id: "hand", label: "Hand, move the view", keys: "H" },
];

export function Toolbar() {
  const s = useStore(useShallow(({ tool, snap, linked, zoom }) => ({ tool, snap, linked, zoom })));
  useView((v) => v.width);
  const [low, high] = zoomRange();
  // Equal distances on the slider are equal factors of zoom.
  const place = Math.log(Math.max(low, s.zoom) / low) / Math.log(high / low);
  return (
    <div className="tl-bar" role="toolbar" aria-label="Timeline tools">
      <Timecode />
      <span className="tl-group">
        {TOOLS.map((t) => (
          <IconButton
            key={t.id}
            icon={t.id as IconName}
            label={t.label}
            keys={t.keys}
            on={s.tool === t.id}
            onClick={() => set({ tool: t.id })}
          />
        ))}
      </span>
      <span className="tl-group">
        <IconButton
          icon="magnet"
          label="Snap to cuts, markers and the playhead"
          keys="S"
          on={s.snap}
          onClick={() => set({ snap: !s.snap })}
        />
        <IconButton
          icon="link"
          label="Edit linked picture and sound together"
          on={s.linked}
          onClick={() => set({ linked: !s.linked })}
        />
        <IconButton icon="marker" label="Add marker" keys="M" onClick={() => addMarker()} />
      </span>
      <Tabs />
      <span className="tl-group tl-zoom">
        <IconButton icon="fit" label="Fit the whole sequence" onClick={zoomToFit} />
        <IconButton icon="minus" label="Zoom out" onClick={() => zoomBy(1 / 1.5)} />
        <input
          type="range"
          aria-label="Timeline zoom"
          min={0}
          max={1}
          step={0.005}
          value={place}
          onChange={(e) => {
            const zoom = low * (high / low) ** Number(e.target.value);
            zoomTo(zoom);
          }}
        />
        <IconButton icon="plus" label="Zoom in" onClick={() => zoomBy(1.5)} />
      </span>
    </div>
  );
}

function Timecode() {
  const [draft, setDraft] = useState<string | null>(null);
  const fresh = useRef(false);
  const text = useStore((s) => timecode(activeSequence(s.project).rate, s.frame));
  const commit = () => {
    const to = draft && parseTimecode(activeSequence(get().project).rate, draft, get().frame);
    if (typeof to === "number") setFrame(to);
    setDraft(null);
  };
  return (
    <input
      type="text"
      className="tl-time"
      aria-label="Playhead position"
      title="Type a time, or +10 and -10 to move by frames"
      spellCheck={false}
      value={draft ?? text}
      onFocus={(e) => {
        setDraft(text);
        fresh.current = true;
        e.currentTarget.select();
      }}
      onClick={(e) => {
        // The press that brought focus here would otherwise leave only a caret.
        if (fresh.current) e.currentTarget.select();
        fresh.current = false;
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        const field = e.currentTarget;
        if (e.key === "Enter") field.blur();
        if (e.key === "Escape") {
          setDraft(null);
          // Leaves the field once the old text is back, so that nothing is applied.
          requestAnimationFrame(() => field.blur());
        }
      }}
    />
  );
}

function Tabs() {
  const list = useStore(useShallow((s) => s.project.sequences.flatMap((q) => [q.id, q.name])));
  const active = useStore((s) => activeSequence(s.project).id);
  if (list.length <= 2) return <span className="tl-tabs" />;
  const tabs = list.flatMap((id, i) => (i % 2 ? [] : [{ id, name: list[i + 1] }]));
  return (
    <span className="tl-tabs" role="tablist" aria-label="Sequences">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={t.id === active}
          onClick={() => openSequence(t.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            setView({
              menu: {
                x: e.clientX,
                y: e.clientY,
                items: [
                  { label: "Duplicate sequence", run: () => duplicateSequence(t.id) },
                  { label: "Delete sequence", run: () => removeSequence(t.id) },
                ],
              },
            });
          }}
        >
          {t.name}
        </button>
      ))}
    </span>
  );
}

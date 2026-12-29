import { type PointerEvent as RPointerEvent, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { tracksOf } from "../../core/edit";
import { addTrack, patchTrack, removeTrack, targetTracks } from "../../state/actions";
import { activeSequence, set, useStore } from "../../state/store";
import { Icon, IconButton, NumberField } from "../controls";
import { follow } from "./interact";
import { type Row, setView, useView } from "./view";

const MIN_HEIGHT = 26;
const MAX_HEIGHT = 220;

export function Headers() {
  const layout = useView((v) => v.layout);
  const height = layout.height;
  const last = layout.rows[layout.rows.length - 1];
  const bottom = last ? last.top + last.height : layout.middle;
  return (
    <div className="tl-heads" style={{ height }}>
      <button
        type="button"
        className="tl-add"
        style={{ top: Math.max(0, layout.above - 19) }}
        onClick={() => addTrack("video")}
      >
        <Icon name="plus" />
        Video track
      </button>
      {layout.rows.map((row) => (
        <Header key={row.id} row={row} />
      ))}
      <button
        type="button"
        className="tl-add"
        style={{ top: bottom }}
        onClick={() => addTrack("audio")}
      >
        <Icon name="plus" />
        Audio track
      </button>
    </div>
  );
}

function Header({ row }: { row: Row }) {
  const { id, kind, top, height, index } = row;
  const [naming, setNaming] = useState(false);
  // Only the fields on show, so that editing clips does not redraw the headers.
  const track = useStore(
    useShallow((s) => {
      const t = tracksOf(activeSequence(s.project)).find((x) => x.id === id);
      return (
        t && { name: t.name, muted: t.muted, solo: t.solo, locked: t.locked, volume: t.volume }
      );
    }),
  );
  const target = useStore((s) => s.project && targetTracks().some((t) => t.id === id));
  // A track that a drag is about to make has no header yet.
  if (!track) return <div className="tl-head new" style={{ top, height }} />;
  const audio = kind === "audio";
  const code = `${audio ? "A" : "V"}${index + 1}`;

  const resize = (e: RPointerEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    follow(e, {
      move: (_e, _dx, dy) =>
        patchTrack(
          id,
          { height: Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(height + dy))) },
          "track height",
        ),
      up: () => {},
      cancel: () => patchTrack(id, { height }, "track height"),
    });
  };
  const menu = (e: React.MouseEvent) => {
    e.preventDefault();
    setView({
      menu: {
        x: e.clientX,
        y: e.clientY,
        items: [
          { label: "Rename track", run: () => setNaming(true) },
          { label: `Add ${kind} track`, run: () => addTrack(kind) },
          null,
          {
            label: "Taller",
            run: () => patchTrack(id, { height: Math.min(MAX_HEIGHT, height + 24) }),
          },
          {
            label: "Shorter",
            run: () => patchTrack(id, { height: Math.max(MIN_HEIGHT, height - 24) }),
          },
          null,
          { label: "Remove track", run: () => removeTrack(id) },
        ],
      },
    });
  };
  const name = (
    <input
      className="tl-name"
      // biome-ignore lint/a11y/noAutofocus: The field appears because the person asked to rename.
      autoFocus
      type="text"
      aria-label="Track name"
      defaultValue={track.name}
      onFocus={(e) => e.target.select()}
      onBlur={(e) => {
        const v = e.target.value.trim();
        if (v && v !== track.name) patchTrack(id, { name: v });
        setNaming(false);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") e.currentTarget.value = track.name;
        if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
  return (
    <fieldset
      className={`tl-head${height < 46 ? " short" : ""}`}
      style={{ top, height }}
      aria-label={track.name}
      onContextMenu={menu}
    >
      <button
        type="button"
        className="tl-target"
        aria-pressed={target}
        aria-label={`Add new clips to ${track.name}`}
        title={target ? "New clips go here" : "Send new clips here"}
        onClick={() => set(audio ? { targetAudio: id } : { targetVideo: id })}
      >
        {code}
      </button>
      {naming ? (
        name
      ) : (
        <button
          type="button"
          className="tl-name"
          title="Double-click to rename"
          onDoubleClick={() => setNaming(true)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== "F2") return;
            e.preventDefault();
            setNaming(true);
          }}
        >
          {track.name}
        </button>
      )}
      <span className="tl-buttons">
        {audio && height >= 46 && (
          <NumberField
            label={`${track.name} volume`}
            unit="dB"
            min={-60}
            max={12}
            step={0.5}
            value={track.volume}
            onChange={(volume) => patchTrack(id, { volume }, `volume ${id}`)}
          />
        )}
        {audio && (
          <IconButton
            icon="solo"
            label={`Solo ${track.name}`}
            on={track.solo}
            onClick={() => patchTrack(id, { solo: !track.solo })}
          />
        )}
        <IconButton
          icon={audio ? (track.muted ? "mute" : "sound") : track.muted ? "hidden" : "eye"}
          label={`${audio ? "Mute" : "Hide"} ${track.name}`}
          on={track.muted}
          onClick={() => patchTrack(id, { muted: !track.muted })}
        />
        <IconButton
          icon={track.locked ? "lock" : "unlock"}
          label={`Lock ${track.name}`}
          on={track.locked}
          onClick={() => patchTrack(id, { locked: !track.locked })}
        />
      </span>
      <div className="tl-resize" onPointerDown={resize} title="Drag to change the height" />
    </fieldset>
  );
}

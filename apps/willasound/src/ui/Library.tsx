import { Button, IconButton } from "@willasuite/ui";
import { memo, useState } from "react";
import { effects } from "../dsp/effects";
import { processes } from "../dsp/processes";
import { readPeaks } from "../model/audio";
import { type Sound, trackById } from "../model/types";
import { run } from "../state/commands";
import { addEffect } from "../state/mix";
import { openSound, removeSound, renameSound } from "../state/session";
import { get, set, toast, useStore } from "../state/store";
import { openEffect } from "./effects/open";
import { Icon } from "./icons";
import { TextField } from "./mix/controls";
import { Icon as Small } from "./mix/icons";
import { SOUND_TYPE } from "./mix/Lanes";
import { cssColor, useCanvas } from "./time/canvas";
import { clock } from "./time/format";

const never = () => false;

/** The whole sound, small. */
const Thumb = memo(function Thumb({ sound }: { sound: Sound }) {
  const { ref } = useCanvas((ctx, width, height) => {
    const columns = Math.floor(width / 3),
      peaks = readPeaks(sound, 0, 0, sound.length / columns, columns);
    ctx.fillStyle = cssColor("var(--w-ink-soft)");
    for (let i = 0; i < columns; i++) {
      const size = Math.max(1.5, ((peaks[i * 2 + 1] - peaks[i * 2]) / 2) * height);
      ctx.fillRect(i * 3, (height - size) / 2, 2, size);
    }
  }, never);
  return <canvas ref={ref} />;
});

function Row({ sound }: { sound: Sound }) {
  const open = useStore((s) => s.open === sound.id && s.view === "wave"),
    uses = useStore((s) =>
      s.project.tracks.reduce((n, t) => n + t.clips.filter((c) => c.sound === sound.id).length, 0),
    ),
    rate = useStore((s) => s.project.rate),
    [naming, setNaming] = useState(false);
  return (
    <li className="sound" data-open={open || undefined}>
      {naming ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: only notices when the field is left.
        <div className="sound-name" onBlur={() => setNaming(false)}>
          <TextField
            label="Name of the sound"
            text={sound.name}
            onText={(t) => renameSound(sound.id, t)}
          />
        </div>
      ) : (
        <button
          type="button"
          className="sound-open"
          draggable
          title="Click to edit. Drag to the timeline to use it."
          onClick={() => openSound(sound.id)}
          onDoubleClick={() => setNaming(true)}
          onDragStart={(e) => {
            e.dataTransfer.setData(SOUND_TYPE, sound.id);
            e.dataTransfer.effectAllowed = "copy";
          }}
        >
          <strong>{sound.name}</strong>
          <Thumb sound={sound} />
          <small>
            {clock(sound.length / rate, 1)} {sound.channels === 2 ? "stereo" : "mono"}
            {!uses && ", not on the timeline"}
          </small>
        </button>
      )}
      <button
        type="button"
        className="sound-remove"
        aria-label={`Remove ${sound.name}`}
        title={uses ? "Remove, also from the timeline" : "Remove"}
        onClick={() => removeSound(sound.id)}
      >
        <Small name="close" />
      </button>
    </li>
  );
}

const Sounds = () => {
  const sounds = useStore((s) => s.project.sounds);
  return (
    <>
      {sounds.length > 0 ? (
        <ul className="sounds">
          {sounds.map((s) => (
            <Row key={s.id} sound={s} />
          ))}
        </ul>
      ) : (
        <div className="blank">
          <p>Files you import and takes you record are kept here.</p>
          <Button onClick={() => run("example")}>Try the example</Button>
        </div>
      )}
      <div className="library-foot">
        <Button onClick={() => run("import")}>Import audio</Button>
      </div>
    </>
  );
};

/** Live effects and one-off processes in one searchable list. What a click does depends on the view. */
const Tools = () => {
  const [query, setQuery] = useState(""),
    wave = useStore((s) => s.view === "wave" && !!s.open),
    target = useStore((s) =>
      s.track === "main" ? "the main output" : (trackById(s.project, s.track)?.name ?? null),
    ),
    q = query.trim().toLowerCase(),
    match = (x: { name: string; summary: string; group: string }) =>
      !q || `${x.name} ${x.summary} ${x.group}`.toLowerCase().includes(q);
  const list = [
      ...effects.map((e) => ({ ...e, live: true })),
      ...(wave ? processes.map((p) => ({ ...p, live: false })) : []),
    ].filter(match),
    groups = [...new Set(list.map((x) => x.group))];
  const use = (id: string, live: boolean) => {
    if (!live) return run(`process.${id}`);
    if (wave) return set({ dialog: { kind: "effect", id } });
    const owner = get().track;
    if (!owner) return toast("Select a track first. The effect is added to it.");
    openEffect(owner, addEffect(owner, id));
  };
  return (
    <>
      <label className="search">
        <Icon name="search" />
        <input
          type="text"
          placeholder="Find an effect"
          aria-label="Find an effect"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <p className="soft tools-hint">
        {wave
          ? "Changes the selection, or all of the sound."
          : target
            ? `Adds to ${target}.`
            : "Select a track to add effects to it."}
      </p>
      <div className="tools">
        {groups.map((g) => (
          <section key={g} aria-label={g}>
            <h3>{g}</h3>
            {list
              .filter((x) => x.group === g)
              .map((x) => (
                <button key={`${x.live}${x.id}`} type="button" onClick={() => use(x.id, x.live)}>
                  <strong>{x.name}</strong>
                  <small>{x.summary}</small>
                </button>
              ))}
          </section>
        ))}
        {!list.length && <p className="soft">Nothing fits "{query}".</p>}
      </div>
    </>
  );
};

export function Library() {
  const [tab, setTab] = useState<"sounds" | "tools">("sounds"),
    count = useStore((s) => s.project.sounds.length);
  return (
    <aside className="library" aria-label="Sounds and effects">
      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "sounds"}
          onClick={() => setTab("sounds")}
        >
          Sounds {count > 0 && <span className="soft">{count}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "tools"}
          onClick={() => setTab("tools")}
        >
          Effects
        </button>
        <IconButton label="Import audio" onClick={() => run("import")}>
          <Icon name="plus" />
        </IconButton>
      </div>
      <div className="library-body" role="tabpanel">
        {tab === "sounds" ? <Sounds /> : <Tools />}
      </div>
    </aside>
  );
}

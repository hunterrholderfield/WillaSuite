import { useState } from "react";
import { AUDIO_EFFECTS, type EffectDef, VIDEO_EFFECTS } from "../../core/effects";
import { applyEffect } from "../../state/actions";
import { useStore } from "../../state/store";
import { Icon } from "../controls";
import { grab, matches, Search } from "./parts";

function Group({ name, list, sound }: { name: string; list: EffectDef[]; sound: boolean }) {
  return (
    <>
      <h3 className="group">{name}</h3>
      {list.map((d) => (
        <button
          key={d.id}
          type="button"
          className="fx-item"
          title={d.hint}
          {...grab({ type: "effect", id: d.id }, d.label, () => applyEffect(d.id))}
        >
          <Icon name={sound ? "sound" : "fx"} />
          <span>
            <b>{d.label}</b>
            <small>{d.hint}</small>
          </span>
        </button>
      ))}
    </>
  );
}

export function EffectsPanel() {
  const [query, setQuery] = useState("");
  const some = useStore((s) => s.selection.length > 0);
  const groups = (defs: EffectDef[]) => {
    const found = defs.filter((d) => matches(query, d.label, d.group, d.hint));
    return [...new Set(found.map((d) => d.group))].map(
      (g) => [g, found.filter((d) => d.group === g)] as const,
    );
  };
  const video = groups(VIDEO_EFFECTS);
  const audio = groups(AUDIO_EFFECTS);
  return (
    <>
      <div className="bar">
        <Search value={query} onChange={setQuery} label="Search effects" />
      </div>
      <div className="scroll">
        <p className="note hint">
          {some
            ? "Click to add to the selected clips, or drag onto a clip."
            : "Drag onto a clip, or select clips and click."}
        </p>
        {video.map(([name, list]) => (
          <Group key={name} name={name} list={list} sound={false} />
        ))}
        {audio.map(([name, list]) => (
          <Group key={`a${name}`} name={name} list={list} sound />
        ))}
        {!video.length && !audio.length && (
          <p className="note empty">No effects match "{query}".</p>
        )}
      </div>
    </>
  );
}

import "./effects.css";
import { type ReactNode, useState } from "react";
import { effects } from "../../dsp/effects";
import type { EffectGroup } from "../../dsp/types";
import type { Id } from "../../model/types";
import { addEffect } from "../../state/mix";
import { Popover } from "../mix/controls";
import { openEffect } from "./open";

const GROUPS: EffectGroup[] = ["Tone", "Dynamics", "Space", "Color", "Repair", "Utility"];

/** A button that lists every effect by group and adds the chosen one. */
export function AddEffect({
  owner,
  className,
  children,
}: {
  owner: Id | "main";
  className?: string;
  children: ReactNode;
}) {
  return (
    <Popover label="Add effect" button={children} className={className}>
      {(close) => (
        <Picker
          onPick={(type) => {
            close();
            openEffect(owner, addEffect(owner, type));
          }}
        />
      )}
    </Popover>
  );
}

function Picker({ onPick }: { onPick: (type: string) => void }) {
  const [search, setSearch] = useState(""),
    words = search.toLowerCase().split(/\s+/).filter(Boolean),
    found = effects.filter((e) => {
      const text = `${e.name} ${e.group} ${e.summary}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  return (
    <div className="fx-picker">
      <input
        type="text"
        className="mx-text"
        placeholder="Search effects"
        aria-label="Search effects"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && found[0]) onPick(found[0].id);
        }}
      />
      <div>
        {GROUPS.map((group) => {
          const list = found.filter((e) => e.group === group);
          return (
            list.length > 0 && (
              <section key={group} aria-label={group}>
                <h3>{group}</h3>
                {list.map((e) => (
                  <button key={e.id} type="button" onClick={() => onPick(e.id)}>
                    <b>{e.name}</b>
                    <span>{e.summary}</span>
                  </button>
                ))}
              </section>
            )
          );
        })}
        {!found.length && <p>No effect matches. Try a shorter word.</p>}
      </div>
    </div>
  );
}

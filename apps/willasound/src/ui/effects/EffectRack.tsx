import "./effects.css";
import { type KeyboardEvent, type PointerEvent, useRef } from "react";
import { effectById } from "../../dsp/effects";
import { type Effect, type Id, trackById } from "../../model/types";
import {
  copyChain,
  moveEffect,
  removeEffect,
  setEffectParams,
  toggleEffect,
} from "../../state/mix";
import { beginGesture, cancelGesture, endGesture, useStore } from "../../state/store";
import { oneStep, Popover } from "../mix/controls";
import { Icon } from "../mix/icons";
import { effectCount, nameOf, trackColor } from "../mix/parts";
import { followPointer } from "../mix/pointer";
import { AddEffect } from "./AddEffect";
import { EffectEditor } from "./EffectEditor";
import { useOpenEffect } from "./open";

const NONE: Effect[] = [];

/** The effects of a track or the main output, from first to last. */
export function EffectRack({ owner }: { owner: Id | "main" }) {
  const project = useStore((s) => s.project),
    effects =
      owner === "main" ? project.master.effects : (trackById(project, owner)?.effects ?? NONE),
    others = [...project.tracks.filter((t) => t.id !== owner && t.effects.length)],
    list = useRef<HTMLOListElement>(null);
  const drag = (e: PointerEvent<HTMLButtonElement>, id: Id) => {
    if (e.button !== 0) return;
    followPointer(e, {
      move: (m) => {
        const rows = [...(list.current?.children ?? [])],
          from = rows.findIndex((r) => (r as HTMLElement).dataset.id === id),
          // Changes places once the pointer is past the middle of a neighbour's title.
          to = rows.reduce((n, r, i) => {
            const middle = r.getBoundingClientRect().top + 18;
            return (i < n && m.clientY < middle) || (i > from && m.clientY > middle) ? i : n;
          }, from);
        if (to === from) return;
        beginGesture();
        moveEffect(owner, id, to);
      },
      end: () => endGesture("Move effect"),
      cancel: cancelGesture,
    });
  };
  return (
    <section className="fx-rack" aria-label="Effects">
      <header>
        <h3>Effects</h3>
        {others.length > 0 && (
          <Popover label="Copy effects from another track" button="Copy from" className="mx-add">
            {(close) => (
              <div className="mx-menu">
                {others.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    style={trackColor(t.color)}
                    onClick={() => {
                      copyChain(t.id, owner);
                      close();
                    }}
                  >
                    {nameOf(t)} <small>{effectCount(t.effects)}</small>
                  </button>
                ))}
              </div>
            )}
          </Popover>
        )}
      </header>
      {effects.length > 0 && (
        <ol ref={list}>
          {effects.map((e, i) => (
            <Row key={e.id} owner={owner} effect={e} index={i} onGrip={drag} />
          ))}
        </ol>
      )}
      <AddEffect owner={owner} className="fx-add">
        <Icon name="plus" /> Add effect
      </AddEffect>
    </section>
  );
}

function Row({
  owner,
  effect,
  index,
  onGrip,
}: {
  owner: Id | "main";
  effect: Effect;
  index: number;
  onGrip: (e: PointerEvent<HTMLButtonElement>, id: Id) => void;
}) {
  const def = effectById(effect.type),
    open = useOpenEffect((s) => s.id === effect.id),
    lanes = useStore((s) => trackById(s.project, owner)?.lanes),
    name = def?.name ?? "Unknown effect",
    keys = (e: KeyboardEvent) => {
      const by = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
      if (!by) return;
      e.preventDefault();
      e.stopPropagation();
      moveEffect(owner, effect.id, index + by);
    };
  return (
    <li data-id={effect.id} data-off={!effect.on || undefined}>
      <div className="fx-row">
        <button
          type="button"
          className="fx-grip"
          aria-label={`Move ${name}. Use the up and down keys, or drag`}
          title="Drag to change the order"
          onPointerDown={(e) => onGrip(e, effect.id)}
          onKeyDown={keys}
        >
          <Icon name="grip" />
        </button>
        <button
          type="button"
          className="fx-name"
          aria-expanded={open}
          onClick={() => useOpenEffect.setState({ id: open ? null : effect.id })}
        >
          <Icon name="caret" />
          <span>{name}</span>
        </button>
        <button
          type="button"
          className="fx-power"
          aria-label={`${name} on`}
          title={effect.on ? "Turn off" : "Turn on"}
          aria-pressed={effect.on}
          onClick={() => toggleEffect(owner, effect.id)}
        >
          <Icon name="power" />
        </button>
        <button
          type="button"
          className="fx-remove"
          aria-label={`Remove ${name}`}
          title="Remove"
          onClick={() => removeEffect(owner, effect.id)}
        >
          <Icon name="close" />
        </button>
      </div>
      {open &&
        (def ? (
          <EffectEditor
            def={def}
            params={effect.params}
            effectId={effect.id}
            locked={lanes?.flatMap((l) => {
              const [id, param] = l.target.split("/");
              return id === effect.id ? [param] : [];
            })}
            {...oneStep("Change effect", (params: Effect["params"]) =>
              setEffectParams(owner, effect.id, params),
            )}
          />
        ) : (
          <p className="fx-note">
            This version of WillaSound does not have this effect. It stays in the file and makes no
            sound.
          </p>
        ))}
    </li>
  );
}

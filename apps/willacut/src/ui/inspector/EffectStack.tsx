import { useState } from "react";
import { effectDef, makeEffect, type ParamDef } from "../../core/effects";
import type { Clip, Effect } from "../../core/types";
import { pickFiles } from "../../engine/files";
import { parseCube } from "../../engine/lut";
import { copyEffects, pasteEffects } from "../../state/actions";
import { edit, endGesture, notify, set, useStore } from "../../state/store";
import { ColorField, Icon, IconButton, Section, Select } from "../controls";
import { AnimRow } from "./AnimRow";
import { editEffects, peerEffect } from "./model";

const setText = (clips: Clip[], effect: Effect, key: string, value: string, merge?: string) =>
  editEffects(
    clips,
    effect,
    (list, i) => {
      list[i].params[key] = value;
    },
    merge,
  );

async function loadLut(clips: Clip[], effect: Effect, key: string) {
  try {
    const [file] = await pickFiles([{ name: "Color look-up table", extensions: ["cube"] }], false);
    if (!file) return;
    const text = new TextDecoder().decode(await file.read(0, file.size));
    const lut = parseCube(text, file.name.replace(/\.cube$/i, ""));
    const targets = clips.flatMap((c) => peerEffect(clips[0], effect, c)?.id ?? []);
    edit((p, seq) => {
      p.luts.push(lut);
      for (const c of [...seq.video, ...seq.audio].flatMap((t) => t.clips))
        for (const e of c.effects) if (targets.includes(e.id)) e.params[key] = lut.id;
    });
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), true);
  }
}

function Param({ def, clips, effect }: { def: ParamDef; clips: Clip[]; effect: Effect }) {
  const luts = useStore((s) => s.project.luts);
  if (def.type === "number")
    return (
      <AnimRow
        label={def.label}
        targets={clips.flatMap((clip) => {
          const e = peerEffect(clips[0], effect, clip);
          return e ? [{ clip, path: `${e.id}/${def.key}` as const }] : [];
        })}
        min={def.min}
        max={def.max}
        step={def.step}
        unit={def.unit}
        slider={def.min !== undefined && def.max !== undefined}
        reset={typeof def.default === "number" ? def.default : undefined}
      />
    );
  const value = String(effect.params[def.key] ?? def.default);
  return (
    <div className="field">
      <span>{def.label}</span>
      {def.type === "color" && (
        <ColorField
          label={def.label}
          value={value}
          onChange={(v) => setText(clips, effect, def.key, v, `${effect.id}-${def.key}`)}
        />
      )}
      {def.type === "choice" && (
        <Select
          label={def.label}
          value={value}
          options={def.options ?? []}
          onChange={(v) => setText(clips, effect, def.key, v)}
        />
      )}
      {def.type === "lut" && (
        <span className="pair">
          <Select
            label={def.label}
            value={value}
            options={[["", "None"], ...luts.map((l): [string, string] => [l.id, l.name])]}
            onChange={(v) => setText(clips, effect, def.key, v)}
          />
          <button
            type="button"
            className="small-button"
            onClick={() => loadLut(clips, effect, def.key)}
          >
            Load
          </button>
        </span>
      )}
    </div>
  );
}

function Card(p: { effect: Effect; clips: Clip[]; first: boolean; last: boolean }) {
  const { effect, clips } = p;
  const [open, setOpen] = useState(true);
  const def = effectDef(effect.type);
  const name = def?.label ?? effect.type;
  const move = (by: -1 | 1) =>
    editEffects(clips, effect, (list, i) => {
      if (!list[i + by]) return;
      [list[i], list[i + by]] = [list[i + by], list[i]];
    });
  return (
    <div className={effect.enabled ? "fx" : "fx off"}>
      <header>
        <IconButton
          icon={effect.enabled ? "eye" : "hidden"}
          label={effect.enabled ? `Turn off ${name}` : `Turn on ${name}`}
          onClick={() =>
            editEffects(clips, effect, (list, i) => {
              list[i].enabled = !effect.enabled;
            })
          }
        />
        <button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span>{name}</span>
          <Icon name={open ? "open" : "closed"} />
        </button>
        <span className="quiet">
          <IconButton
            icon="up"
            label={`Move ${name} up`}
            disabled={p.first}
            onClick={() => move(-1)}
          />
          <IconButton
            icon="down"
            label={`Move ${name} down`}
            disabled={p.last}
            onClick={() => move(1)}
          />
          <IconButton
            icon="reset"
            label={`Reset ${name}`}
            disabled={!def}
            onClick={() =>
              editEffects(clips, effect, (list, i) => {
                list[i].params = makeEffect(effect.type).params;
              })
            }
          />
          <IconButton
            icon="trash"
            label={`Remove ${name}`}
            onClick={() => {
              editEffects(clips, effect, (list, i) => list.splice(i, 1));
              endGesture();
            }}
          />
        </span>
      </header>
      {open && (
        <div className="fx-body">
          {!def && <p className="note">This version of WillaCut does not have this effect.</p>}
          {def && !def.params.length && <p className="note">{def.hint}</p>}
          {def?.params.map((d) => (
            <Param key={d.key} def={d} clips={clips} effect={effect} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Effects of the first clip. Changes reach the same effects on the other clips. */
export function EffectStack({ clips, title }: { clips: Clip[]; title: string }) {
  const { effects } = clips[0];
  return (
    <Section title={title}>
      {effects.map((e, i) => (
        <Card key={e.id} effect={e} clips={clips} first={i === 0} last={i === effects.length - 1} />
      ))}
      {!effects.length && <p className="note">No effects yet.</p>}
      <div className="links">
        <button type="button" className="link" onClick={() => set({ left: "effects" })}>
          Add effect
        </button>
        {effects.length > 0 && (
          <button type="button" className="link" onClick={copyEffects}>
            Copy
          </button>
        )}
        <button type="button" className="link" onClick={pasteEffects}>
          Paste
        </button>
      </div>
    </Section>
  );
}

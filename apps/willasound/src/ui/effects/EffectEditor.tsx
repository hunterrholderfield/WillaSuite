import "./effects.css";
import { useId, useState } from "react";
import { defaults, type EffectDef } from "../../dsp/types";
import type { Id, Params } from "../../model/types";
import { ReductionMeter } from "../meter/LevelMeter";
import { Select } from "../mix/controls";
import { Curve, nodesOf, paramsOf } from "./Curve";
import { ParamList } from "./ParamList";

/** Effects that can lower the level, so that their meter means something. */
const REDUCES = new Set(["Dynamics"]);

/**
 * The settings of one effect: presets, a curve where there is one, and a row per parameter. It keeps no
 * values itself, so it also works for an effect that is not in the session yet.
 */
export function EffectEditor({
  def,
  params,
  onChange,
  onCommit,
  effectId,
  locked,
}: {
  def: EffectDef;
  params: Params;
  onChange: (params: Params) => void;
  /** Called once after the last change of a drag, key press or choice. */
  onCommit?: () => void;
  /** The effect in the session, for its meter. */
  effectId?: Id;
  /** Ids of parameters that automation controls. */
  locked?: string[];
}) {
  const nodes = def.response ? nodesOf(def) : [],
    [chosen, setChosen] = useState("b1"),
    name = useId(),
    base = defaults(def.params),
    preset = def.presets.findIndex((p) => {
      const full = { ...base, ...p.params };
      return def.params.every((s) => (params[s.id] ?? s.default) === full[s.id]);
    }),
    untouched = def.params.every((s) => (params[s.id] ?? s.default) === s.default),
    // An equalizer has too many parameters for one list, so only the chosen band's are shown.
    byBand = def.id === "eq",
    band = nodes.find((n) => n.id === chosen) ?? nodes[0],
    owned = new Set(nodes.flatMap(paramsOf)),
    shown = byBand
      ? [
          ...paramsOf(band).flatMap((id) => def.params.filter((p) => p.id === id)),
          ...def.params.filter((p) => !owned.has(p.id)),
        ]
      : def.params;
  return (
    <div className="fx-editor">
      <Select
        label={`Presets for ${def.name}`}
        value={preset >= 0 ? String(preset) : untouched ? "start" : "own"}
        onChange={(v) => {
          onChange(v === "start" ? base : { ...base, ...def.presets[Number(v)].params });
          onCommit?.();
        }}
      >
        {preset < 0 && !untouched && <option value="own">Your own settings</option>}
        <option value="start">Starting point</option>
        {def.presets.map((p, i) => (
          <option key={p.name} value={i}>
            {p.name}
          </option>
        ))}
      </Select>
      {def.response && (
        <Curve
          def={def}
          params={params}
          nodes={nodes}
          chosen={byBand ? band.id : undefined}
          onChoose={setChosen}
          onChange={onChange}
          onCommit={onCommit}
        />
      )}
      {byBand && (
        <div className="fx-bands" role="radiogroup" aria-label="Band to change">
          {nodes.map((n) => (
            <label key={n.id} title={n.label}>
              <input
                type="radio"
                name={name}
                aria-label={n.label}
                checked={n === band}
                onChange={() => setChosen(n.id)}
              />
              <span>{n.mark}</span>
            </label>
          ))}
        </div>
      )}
      {effectId && REDUCES.has(def.group) && <ReductionMeter effect={effectId} />}
      <ParamList
        params={shown}
        values={params}
        onChange={onChange}
        onCommit={onCommit}
        locked={locked}
      />
    </div>
  );
}

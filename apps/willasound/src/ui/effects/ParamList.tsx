import "./effects.css";
import { Switch } from "@willasuite/ui";
import type { ParamSpec } from "../../dsp/types";
import type { Params } from "../../model/types";
import { Fader, Select, ValueField } from "../mix/controls";

const isSwitch = (p: ParamSpec) => p.options?.join() === "Off,On";

/** One row per parameter: a slider with a number that can be typed, a switch or a list of choices. */
export function ParamList({
  params,
  values,
  onChange,
  onCommit,
  locked,
}: {
  params: ParamSpec[];
  values: Params;
  /** Gets all values, with the changed one replaced. */
  onChange: (values: Params) => void;
  /** Called once after the last change of a drag, key press or choice. */
  onCommit?: () => void;
  /** Ids of parameters that automation controls. */
  locked?: string[];
}) {
  return (
    <div className="fx-params">
      {params.map((p) => {
        const value = values[p.id] ?? p.default,
          change = (v: number) => onChange({ ...values, [p.id]: v }),
          pick = (v: number) => {
            change(v);
            onCommit?.();
          },
          disabled = locked?.includes(p.id);
        if (isSwitch(p))
          return (
            <Switch key={p.id} label={p.label} checked={value > 0.5} onChange={(on) => pick(+on)} />
          );
        if (p.options)
          return (
            <div key={p.id} className="fx-choice">
              <span aria-hidden="true">{p.label}</span>
              <Select
                label={p.label}
                value={String(Math.round(value))}
                onChange={(v) => pick(Number(v))}
              >
                {p.options.map((o, i) => (
                  <option key={o} value={i}>
                    {o}
                  </option>
                ))}
              </Select>
            </div>
          );
        return (
          <div key={p.id} className="fx-param">
            <span aria-hidden="true">{p.label}</span>
            <ValueField
              spec={p}
              value={value}
              disabled={disabled}
              onChange={change}
              onCommit={onCommit}
            />
            <Fader
              spec={p}
              value={value}
              disabled={disabled}
              title={
                disabled
                  ? "Set by automation. Clear the automation to use this control."
                  : undefined
              }
              onChange={change}
              onCommit={onCommit}
            />
          </div>
        );
      })}
    </div>
  );
}

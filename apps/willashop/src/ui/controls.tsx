import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { ParamSpec, Params } from "../engine/adjustments";
import { parseHex } from "../engine/color";
import { clamp } from "../engine/geometry";
import { ColorPicker } from "./ColorPicker";

interface RangeProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  track?: string;
  neutral?: number;
  onChange: (v: number) => void;
}

/** A slider whose number can also be typed. Double-click the slider to go back to `neutral`. */
export function Range({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  track,
  neutral,
  onChange,
}: RangeProps) {
  const [draft, setDraft] = useState<string | null>(null),
    id = useId();
  const digits = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
  const send = (n: number) => {
    const v = Number(clamp(n, min, max).toFixed(digits));
    if (v !== value) onChange(v);
  };
  const finish = () => {
    const n = Number(draft?.replace(",", "."));
    if (draft?.trim() && Number.isFinite(n)) send(n);
    setDraft(null);
  };
  const from = min < 0 && max > 0 ? (-min / (max - min)) * 100 : 0,
    at = ((value - min) / (max - min)) * 100;
  return (
    <div className="range">
      <label htmlFor={id}>{label}</label>
      <span className="range-value">
        <input
          type="text"
          inputMode="decimal"
          aria-label={`${label} value`}
          value={draft ?? value.toFixed(digits)}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={finish}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              finish();
              e.currentTarget.blur();
            }
            if (e.key === "Escape") {
              setDraft(null);
              e.stopPropagation();
            }
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              setDraft(null);
              send(value + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
            }
          }}
        />
        {unit && <span aria-hidden="true">{unit}</span>}
      </span>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => send(Number(e.target.value))}
        onDoubleClick={() => neutral !== undefined && send(neutral)}
        style={
          {
            "--track":
              track ??
              `linear-gradient(90deg, var(--w-line) ${Math.min(from, at)}%, var(--w-accent) ${Math.min(from, at)}% ${Math.max(from, at)}%, var(--w-line) ${Math.max(from, at)}%)`,
          } as React.CSSProperties
        }
      />
    </div>
  );
}

/** Size sliders need fine control at the small end and reach at the large end. */
export function SizeRange({
  label,
  value,
  max,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  onChange: (v: number) => void;
}) {
  const id = useId(),
    pos = Math.log(value) / Math.log(max);
  return (
    <div className="range">
      <label htmlFor={id}>{label}</label>
      <NumberBox
        label={`${label} value`}
        value={value}
        min={1}
        max={max}
        unit="px"
        onChange={onChange}
      />
      <input
        id={id}
        type="range"
        min={0}
        max={1}
        step={0.002}
        value={pos}
        aria-valuetext={`${value} pixels`}
        onChange={(e) => onChange(Math.max(1, Math.round(max ** Number(e.target.value))))}
        style={
          {
            "--track": `linear-gradient(90deg, var(--w-accent) ${pos * 100}%, var(--w-line) ${pos * 100}%)`,
          } as React.CSSProperties
        }
      />
    </div>
  );
}

export function NumberBox({
  label,
  value,
  min,
  max,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const finish = () => {
    const n = Number(draft?.replace(",", "."));
    if (draft?.trim() && Number.isFinite(n)) onChange(clamp(Math.round(n), min, max));
    setDraft(null);
  };
  return (
    <span className="range-value">
      <input
        type="text"
        inputMode="numeric"
        aria-label={label}
        value={draft ?? String(value)}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            finish();
            if (!e.currentTarget.form) e.currentTarget.blur();
          }
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            setDraft(null);
            onChange(
              clamp(value + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1), min, max),
            );
          }
        }}
      />
      {unit && <span aria-hidden="true">{unit}</span>}
    </span>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed in as a child.
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}) {
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, ReactNode, string?])[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="segments" role="radiogroup" aria-label={label}>
      {options.map(([v, text, title]) => (
        // biome-ignore lint/a11y/useSemanticElements: a button keeps keyboard shortcuts working after a click.
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={v === value}
          aria-label={title}
          title={title}
          onClick={() => onChange(v)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

/** A swatch that opens the color picker beside it. */
export function ColorWell({
  label,
  value,
  onChange,
  className = "",
}: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
  className?: string;
}) {
  const id = useId(),
    pop = useRef<HTMLDivElement>(null),
    button = useRef<HTMLButtonElement>(null),
    [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open || !pop.current || !button.current) return;
    const b = button.current.getBoundingClientRect(),
      p = pop.current.getBoundingClientRect();
    pop.current.style.left = `${clamp(b.left + b.width / 2 - p.width / 2, 8, innerWidth - p.width - 8)}px`;
    pop.current.style.top = `${b.top - p.height - 8 > 8 ? b.top - p.height - 8 : Math.min(b.bottom + 8, innerHeight - p.height - 8)}px`;
  }, [open]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`well ${className}`}
        popoverTarget={id}
        aria-label={`${label}: ${value}`}
        title={label}
        style={{ background: value }}
      />
      <div
        ref={pop}
        id={id}
        popover="auto"
        className="popover"
        onToggle={(e) => setOpen(e.newState === "open")}
      >
        {open && <ColorPicker value={value} onChange={onChange} />}
      </div>
    </>
  );
}

export function ParamFields({
  specs,
  params,
  defaults,
  onChange,
}: {
  specs: ParamSpec[];
  params: Params;
  defaults: Params;
  onChange: (p: Params) => void;
}) {
  return specs.map((s) => {
    const set = (v: Params[string]) => onChange({ ...params, [s.key]: v });
    if (s.kind === "range")
      return (
        <Range
          key={s.key}
          label={s.label}
          min={s.min ?? 0}
          max={s.max ?? 100}
          step={s.step}
          unit={s.unit}
          track={s.track}
          neutral={defaults[s.key] as number}
          value={params[s.key] as number}
          onChange={set}
        />
      );
    if (s.kind === "toggle")
      return <Check key={s.key} label={s.label} checked={params[s.key] === true} onChange={set} />;
    if (s.kind === "color")
      return (
        <Field key={s.key} label={s.label}>
          <ColorWell
            label={s.label}
            value={String(params[s.key])}
            onChange={(v) => parseHex(v) && set(v)}
          />
        </Field>
      );
    return null;
  });
}

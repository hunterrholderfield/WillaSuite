import { useId, useState } from "react";

export interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}

/** Picks one of a few options that are all visible. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: SegmentedProps<T>) {
  const name = useId();
  return (
    <div className="w-segmented" role="radiogroup" aria-label={label}>
      <span aria-hidden="true">{label}</span>
      <div>
        {options.map((option) => (
          <label key={option.value}>
            <input
              type="radio"
              name={name}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

export interface SwitchProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export function Switch({ label, checked, onChange }: SwitchProps) {
  return (
    <label className="w-switch">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        aria-checked={checked}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

interface NumberProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Shown after the number, for example "px". */
  unit?: string;
  onChange: (value: number) => void;
}

export interface NumberFieldProps extends NumberProps {}

/** A number typed or stepped by the user, applied on Enter or when the field loses focus. */
export function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  onChange,
}: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const set = (next: number) => {
    // Avoids 0.1 + 0.2 = 0.30000000000000004.
    const clamped = Number(Math.min(max, Math.max(min, next)).toFixed(6));
    if (clamped !== value) onChange(clamped);
  };
  const commit = () => {
    const typed = Number(draft?.replace(",", "."));
    if (draft?.trim() && Number.isFinite(typed)) set(typed);
    setDraft(null);
  };
  return (
    <label className="w-number">
      <span>{label}</span>
      <span className="w-number-box">
        <input
          type="text"
          inputMode="decimal"
          role="spinbutton"
          aria-valuenow={value}
          aria-valuemin={min}
          aria-valuemax={max}
          value={draft ?? String(value)}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit();
            else if (event.key === "Escape") setDraft(null);
            else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault();
              const by = step * (event.shiftKey ? 10 : 1);
              setDraft(null);
              set(value + (event.key === "ArrowUp" ? by : -by));
            }
          }}
        />
        {unit && <span aria-hidden="true">{unit}</span>}
      </span>
    </label>
  );
}

export interface SliderProps extends NumberProps {}

export function Slider({ label, value, min, max, step = 1, unit = "", onChange }: SliderProps) {
  return (
    <label className="w-slider">
      <span>{label}</span>
      <output>
        {value}
        {unit}
      </output>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

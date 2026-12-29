/** Small fields that the panels and dialogs are built from. */
import { IconButton } from "@willasuite/ui";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cssPaint, swatchOf } from "../model/style";
import type { Doc, Id, Paint, Unit } from "../model/types";
import { BLACK } from "../model/types";
import { type Command, canRun, command, keyLabel, run } from "../state/commands";
import { breakMerge, useStore } from "../state/store";
import { Icon } from "./icons";
import { setLocal, useLocal } from "./local";
import { evaluate, STEP, show, toUnit } from "./units";

export const useDoc = () => useStore((s) => s.doc);

/* ---------- numbers ---------- */

export interface NumProps {
  label: string;
  /** Points when the field has a unit. */
  value: number | null;
  /** A length in this unit. */
  unit?: Unit;
  /** Shown after a plain number, such as "%". */
  after?: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  title?: string;
  /** Shown for null: values that differ, or a value that is worked out. */
  empty?: string;
  /** Where stepping starts when there is no value. */
  base?: number;
  /** Allows an empty field, for a value that is worked out. */
  onEmpty?(): void;
  /** `merge` is set while stepping, so that a row of steps is one undo. */
  onChange(value: number, merge?: string): void;
}
/** Limits are in the same terms as `value`. */
export const Num = ({
  label,
  value,
  unit,
  after,
  min = -1e5,
  max = 1e5,
  step,
  disabled,
  title,
  empty = "Mixed",
  base,
  onEmpty,
  onChange,
}: NumProps) => {
  const [draft, setDraft] = useState<string | null>(null),
    [bad, setBad] = useState(false);
  const shown = value === null ? "" : show(value, unit ?? null);
  const put = (n: number, merge?: string) => {
    const to = Math.min(max, Math.max(min, n));
    if (value === null || Math.abs(to - value) > 1e-9) onChange(to, merge);
  };
  const commit = (): boolean => {
    if (onEmpty && draft !== null && /^\s*(auto)?\s*$/i.test(draft) && value !== null) onEmpty();
    if (draft === null || draft === shown || /^\s*(auto)?\s*$/i.test(draft)) {
      setDraft(null);
      setBad(false);
      return true;
    }
    const n = evaluate(draft, unit ?? null);
    if (n === null) return false;
    put(n);
    setDraft(null);
    setBad(false);
    return true;
  };
  return (
    <label className="w-number" title={title}>
      <span>{label}</span>
      <span className={bad ? "w-number-box bad" : "w-number-box"}>
        <input
          type="text"
          inputMode="decimal"
          role="spinbutton"
          aria-valuenow={
            value === null ? undefined : +(unit ? toUnit(value, unit) : value).toFixed(3)
          }
          aria-valuetext={value === null ? empty : `${shown} ${unit ?? after ?? ""}`}
          aria-invalid={bad || undefined}
          disabled={disabled}
          placeholder={value === null ? empty : undefined}
          value={draft ?? shown}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            setDraft(e.target.value);
            setBad(false);
          }}
          onBlur={() => {
            if (!commit()) {
              setDraft(null);
              setBad(false);
            }
            breakMerge();
          }}
          onKeyDown={(e) => {
            const input = e.currentTarget;
            if (e.key === "Enter") {
              e.preventDefault();
              // Leaving the field gives the keyboard back to the text on the page.
              if (commit()) input.blur();
              else setBad(true);
            } else if (e.key === "Escape") {
              e.stopPropagation();
              e.preventDefault();
              if (draft === null) input.blur();
              setDraft(null);
              setBad(false);
            } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const from =
                (draft === null ? null : evaluate(draft, unit ?? null)) ?? value ?? base ?? null;
              if (from === null) return;
              const one = (step ?? (unit ? STEP[unit] : 1)) / (unit ? toUnit(1, unit) : 1);
              const by = one * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);
              setDraft(null);
              put(from + (e.key === "ArrowUp" ? by : -by), `step ${label}`);
              requestAnimationFrame(() => document.activeElement === input && input.select());
            }
          }}
        />
        {(unit || after) && <span aria-hidden="true">{after ?? unit}</span>}
      </span>
    </label>
  );
};
/** A length in the document's unit. */
export const Len = (p: Omit<NumProps, "unit">) => {
  const unit = useStore((s) => s.doc.setup.unit);
  return <Num {...p} unit={unit} />;
};

/* ---------- choices ---------- */

/** Gives the keyboard back to the text on the page, if some is being edited. */
export const release = (el: HTMLElement) => {
  if (!el.closest("dialog")) el.blur();
};
export const Select = <T extends string | number>({
  label,
  value,
  options,
  disabled,
  bare,
  onChange,
}: {
  label: string;
  /** Null shows an empty choice, for values that differ. */
  value: T | null;
  options: readonly (readonly [T, string])[];
  disabled?: boolean;
  /** Without a visible label. */
  bare?: boolean;
  onChange(v: T): void;
}) => (
  <label className={bare ? "field bare" : "field"}>
    {!bare && <span>{label}</span>}
    <select
      aria-label={bare ? label : undefined}
      title={bare ? label : undefined}
      disabled={disabled}
      value={value === null ? "\u0000" : String(value)}
      onChange={(e) => {
        const hit = options.find(([v]) => String(v) === e.target.value);
        if (hit) onChange(hit[0]);
        release(e.currentTarget);
      }}
    >
      {value === null && <option value={"\u0000"}>Mixed</option>}
      {options.map(([v, l]) => (
        <option key={v} value={String(v)}>
          {l}
        </option>
      ))}
    </select>
  </label>
);
export const Check = ({
  label,
  checked,
  mixed,
  onChange,
}: {
  label: string;
  checked: boolean;
  mixed?: boolean;
  onChange(v: boolean): void;
}) => (
  <label className="check">
    <input
      type="checkbox"
      ref={(el) => {
        if (el) el.indeterminate = !!mixed;
      }}
      checked={checked}
      onChange={(e) => {
        onChange(e.target.checked);
        release(e.currentTarget);
      }}
    />
    <span>{label}</span>
  </label>
);
/** Buttons of which one is on. */
export const Icons = <T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | null;
  options: readonly (readonly [T, string, string])[];
  onChange(v: T): void;
}) => (
  // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be laid out as a row everywhere.
  <div className="kinds" role="group" aria-label={label}>
    {options.map(([v, l, icon]) => (
      <button
        type="button"
        key={v}
        title={l}
        aria-label={l}
        aria-pressed={v === value}
        onClick={() => onChange(v)}
      >
        <Icon name={icon} />
      </button>
    ))}
  </div>
);
export const Kinds = <T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | null;
  options: readonly (readonly [T, string])[];
  onChange(v: T): void;
}) => (
  // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be laid out as a row everywhere.
  <div className="kinds" role="group" aria-label={label}>
    {options.map(([v, l]) => (
      <button type="button" key={v} aria-pressed={v === value} onClick={() => onChange(v)}>
        {l}
      </button>
    ))}
  </div>
);
/** Text that is applied when the field is left. */
export const TextField = ({
  label,
  value,
  bare,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  bare?: boolean;
  placeholder?: string;
  onChange(v: string): void;
}) => {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className={bare ? "field wide bare" : "field wide"}>
      {!bare && <span>{label}</span>}
      <input
        type="text"
        aria-label={bare ? label : undefined}
        placeholder={placeholder}
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== null && draft !== value) onChange(draft.trim());
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            e.stopPropagation();
            setDraft(null);
          }
        }}
      />
    </label>
  );
};

/** A button for a command, with its name, shortcut and state. */
export const Action = ({ id, icon }: { id: string; icon: string }) => {
  const x: Command = command(id),
    on = useStore((s) => canRun(x, s)),
    checked = useStore((s) => x.checked?.(s));
  return (
    <IconButton
      label={x.key ? `${x.label} (${keyLabel(x.key)})` : x.label}
      pressed={checked}
      disabled={!on}
      onClick={() => run(x)}
    >
      <Icon name={icon} />
    </IconButton>
  );
};

/* ---------- sections ---------- */

/** Part of a panel that opens and closes, and remembers it. */
export const Fold = ({
  id,
  title,
  open: first = false,
  note,
  children,
}: {
  id: string;
  title: string;
  open?: boolean;
  /** Shown at the right while closed, to say what is set inside. */
  note?: ReactNode;
  children: ReactNode;
}) => {
  const open = useLocal((s) => s.folds[id] ?? first),
    body = useId();
  return (
    <section className="fold-section">
      <button
        type="button"
        className="fold-head"
        aria-expanded={open}
        aria-controls={body}
        onClick={() => setLocal((s) => ({ folds: { ...s.folds, [id]: !open } }))}
      >
        <Icon name="caret" />
        <h2>{title}</h2>
        {!open && note && <span className="fold-note">{note}</span>}
      </button>
      {open && (
        <div className="fold-body" id={body}>
          {children}
        </div>
      )}
    </section>
  );
};

/** A button that opens a small panel over everything else. Clicking outside or Escape closes it. */
export const Popover = ({
  label,
  className = "",
  button,
  width = 260,
  children,
}: {
  label: string;
  className?: string;
  button: ReactNode;
  width?: number;
  children(close: () => void): ReactNode;
}) => {
  const [open, setOpen] = useState(false),
    from = useRef<HTMLButtonElement>(null),
    box = useRef<HTMLDivElement>(null);
  // The browser closes an open popover on the press, before the click arrives.
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    const el = box.current,
      b = from.current?.getBoundingClientRect();
    if (!open || !el || !b) return;
    el.showPopover();
    const h = el.offsetHeight,
      below = innerHeight - b.bottom - 10;
    el.style.left = `${Math.max(8, Math.min(b.left, innerWidth - width - 8))}px`;
    el.style.top = `${h <= below ? b.bottom + 4 : Math.max(8, Math.min(b.top - h - 4, innerHeight - h - 8))}px`;
  }, [open, width]);
  const close = () => {
    box.current?.hidePopover();
    setOpen(false);
  };
  const style: CSSProperties = { width };
  return (
    <>
      <button
        ref={from}
        type="button"
        className={className}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onPointerDown={() => {
          wasOpen.current = open;
        }}
        onClick={(e) => {
          if (open || (wasOpen.current && e.detail)) close();
          else setOpen(true);
          wasOpen.current = false;
        }}
      >
        {button}
      </button>
      {open && (
        <div
          ref={box}
          popover="auto"
          role="dialog"
          aria-label={label}
          className="popover"
          style={style}
          onToggle={(e) => {
            if (e.newState === "closed") setOpen(false);
          }}
        >
          {children(close)}
        </div>
      )}
    </>
  );
};

/* ---------- color ---------- */

/** The color as the page shows it now. */
export const useCss = (doc: Doc, paint: Paint | null) => {
  const proof = useStore((s) => s.proof);
  // Paints again when the profile has loaded.
  useStore((s) => s.colorRev);
  return paint ? cssPaint(doc, paint, proof) : undefined;
};
export const Chip = ({ doc, paint }: { doc: Doc; paint: Paint | null }) => (
  <span className={paint ? "chip" : "chip chip-none"}>
    <span style={{ background: useCss(doc, paint) }} />
  </span>
);
export const SwatchGrid = ({
  value,
  none,
  onPick,
}: {
  value: Id | null | undefined;
  none?: boolean;
  onPick(id: Id | null): void;
}) => {
  const doc = useDoc();
  return (
    <div className="swatch-grid">
      {none && (
        <button
          type="button"
          title="None"
          aria-label="None"
          aria-pressed={value === null}
          onClick={() => onPick(null)}
        >
          <Chip doc={doc} paint={null} />
        </button>
      )}
      {doc.swatches.map((s) => (
        <button
          type="button"
          key={s.id}
          title={s.spot ? `${s.name} (spot ink)` : s.name}
          aria-label={s.name}
          aria-pressed={value === s.id}
          onClick={() => onPick(s.id)}
        >
          <Chip doc={doc} paint={{ swatch: s.id, tint: 100 }} />
        </button>
      ))}
    </div>
  );
};
/** A swatch and its tint. `onChange` gets null only when `none` is allowed. */
export const PaintField = ({
  label,
  value,
  none,
  mixed,
  onChange,
}: {
  label: string;
  value: Paint | null;
  none?: boolean;
  mixed?: boolean;
  onChange(p: Paint | null, merge?: string): void;
}) => {
  const doc = useDoc();
  const name = mixed
    ? "Mixed"
    : value
      ? (swatchOf(doc, value.swatch)?.name ?? "Missing color")
      : "None";
  return (
    <div className="paint-field">
      <span className="paint-label">{label}</span>
      <Popover
        label={`${label}: ${name}`}
        className="paint-button"
        width={289}
        button={
          <>
            <Chip doc={doc} paint={mixed ? null : value} />
            <span className="cut">{name}</span>
          </>
        }
      >
        {(close) => (
          <>
            <SwatchGrid
              value={mixed ? undefined : (value?.swatch ?? null)}
              none={none}
              onPick={(id) => {
                onChange(id ? { swatch: id, tint: value?.tint ?? 100 } : null);
                close();
              }}
            />
            <button
              type="button"
              className="text-button"
              onClick={() => {
                close();
                setLocal({ tab: "colors", swatch: value?.swatch ?? BLACK });
              }}
            >
              Edit colors…
            </button>
          </>
        )}
      </Popover>
      {value && !mixed && (
        <Num
          label="Tint"
          after="%"
          min={0}
          max={100}
          step={5}
          value={value.tint}
          onChange={(tint, merge) => onChange({ ...value, tint }, merge)}
        />
      )}
    </div>
  );
};

/** Text that turns into a field when it is double-clicked, or with F2. */
export const EditableName = ({
  name,
  editing,
  onDone,
}: {
  name: string;
  editing: boolean;
  onDone(name: string | null): void;
}) => {
  const done = useRef(false);
  useEffect(() => {
    if (editing) done.current = false;
  }, [editing]);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v?.trim() && v.trim() !== name ? v.trim() : null);
  };
  return editing ? (
    <input
      type="text"
      className="name-input"
      ref={(el) => el?.focus()}
      defaultValue={name}
      aria-label="Name"
      onFocus={(e) => e.target.select()}
      onBlur={(e) => finish(e.currentTarget.value)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(e.currentTarget.value);
        if (e.key === "Escape") finish(null);
      }}
    />
  ) : (
    <span className="cut">{name}</span>
  );
};

import {
  type ReactNode,
  type PointerEvent as RPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { parseTimecode, timecode } from "../core/time";
import type { Rate } from "../core/types";
import { endGesture } from "../state/store";

/** Follows a pointer until it is released, then closes the undo step. */
export function startDrag(
  e: RPointerEvent | PointerEvent,
  onMove: (e: PointerEvent, dx: number, dy: number) => void,
  onUp?: (e: PointerEvent, moved: boolean) => void,
) {
  const { clientX: x, clientY: y, pointerId } = e;
  let moved = false;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    if (!moved && Math.hypot(ev.clientX - x, ev.clientY - y) < 3) return;
    moved = true;
    onMove(ev, ev.clientX - x, ev.clientY - y);
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    onUp?.(ev, moved);
    endGesture();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/** Two decimals for small numbers and one for large ones, which keeps fields narrow. */
const show = (v: number) => {
  const k = Math.abs(v) < 100 ? 100 : 10;
  return String(Math.round(v * k) / k);
};

/** Reads a typed number or a sum such as 1920/2. Null when it makes no sense. */
export function calculate(text: string): number | null {
  const tokens = text.replace(/,/g, ".").match(/\d+\.?\d*|\.\d+|[-+*/()]|\S/g) ?? [];
  let i = 0;
  const atom = (): number => {
    const t = tokens[i++];
    if (t === "-") return -atom();
    if (t === "+") return atom();
    if (t === "(") {
      const v = sum();
      return tokens[i++] === ")" ? v : Number.NaN;
    }
    return t === undefined ? Number.NaN : Number(t);
  };
  const product = (): number => {
    let v = atom();
    while (tokens[i] === "*" || tokens[i] === "/")
      v = tokens[i++] === "*" ? v * atom() : v / atom();
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (tokens[i] === "+" || tokens[i] === "-")
      v = tokens[i++] === "+" ? v + product() : v - product();
    return v;
  };
  const v = sum();
  return i === tokens.length && Number.isFinite(v) ? v : null;
}

/** A number you can drag, type into, or give a sum such as 1920/2. */
export function NumberField(p: {
  value: number;
  onChange: (v: number) => void;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
  /** Several things are being edited and their numbers differ. */
  mixed?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const step = p.step ?? 1;
  const clamp = (v: number) => Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, v));
  const change = (v: number) => p.onChange(clamp(Math.round(v * 1000) / 1000));
  const commit = () => {
    const v = draft === null ? null : calculate(draft);
    if (v !== null && show(v) !== show(p.value)) {
      change(v);
      endGesture();
    }
    setDraft(null);
  };
  if (draft !== null)
    return (
      <input
        className="num editing"
        // biome-ignore lint/a11y/noAutofocus: The field appears because the person clicked the number.
        autoFocus
        value={draft}
        aria-label={p.label}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") commit();
          if (e.key === "Escape") setDraft(null);
        }}
      />
    );
  return (
    <span
      className={`num${p.mixed ? " mixed" : ""}`}
      title={p.mixed ? "The selected clips have different values" : undefined}
      role="spinbutton"
      tabIndex={p.disabled ? -1 : 0}
      aria-label={p.label}
      aria-valuenow={p.value}
      aria-valuemin={p.min}
      aria-valuemax={p.max}
      aria-disabled={p.disabled}
      onPointerDown={(e) => {
        if (p.disabled || e.button) return;
        const from = p.value;
        startDrag(
          e,
          (ev, dx) =>
            change(from + Math.round(dx / 2) * step * (ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1)),
          (_e, moved) => {
            if (!moved) setDraft(show(p.value));
          },
        );
      }}
      onKeyDown={(e) => {
        if (p.disabled) return;
        const dir = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
        if (dir) {
          e.preventDefault();
          e.stopPropagation();
          change(p.value + dir * step * (e.shiftKey ? 10 : 1));
        }
        if (e.key === "Enter") {
          e.preventDefault();
          setDraft(show(p.value));
        }
      }}
    >
      {show(p.value)}
      <i>{p.unit}</i>
    </span>
  );
}

export function ColorField(p: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const alpha = p.value.length === 9 ? p.value.slice(7) : "";
  const commit = () => {
    const v = draft?.trim().replace(/^#?/, "#") ?? "";
    if (/^#([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(v)) {
      p.onChange(v.length === 4 ? `#${[...v.slice(1)].map((c) => c + c).join("")}` : v);
      endGesture();
    }
    setDraft(null);
  };
  return (
    <span className="color">
      <label style={{ "--c": p.value } as React.CSSProperties}>
        <input
          type="color"
          aria-label={p.label}
          disabled={p.disabled}
          value={p.value.slice(0, 7)}
          onChange={(e) => p.onChange(e.target.value + alpha)}
          onBlur={endGesture}
        />
      </label>
      <input
        className="hex"
        aria-label={`${p.label} hex code`}
        disabled={p.disabled}
        spellCheck={false}
        value={draft ?? p.value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") commit();
          if (e.key === "Escape") setDraft(null);
        }}
      />
    </span>
  );
}

export function Select<T extends string>(p: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label={p.label}
      value={p.value}
      disabled={p.disabled}
      onChange={(e) => p.onChange(e.target.value as T)}
    >
      {p.options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

export function Check(p: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={p.checked}
        disabled={p.disabled}
        onChange={(e) => p.onChange(e.target.checked)}
      />
      {p.children}
    </label>
  );
}

export function IconButton(p: {
  icon: IconName;
  label: string;
  onClick?: () => void;
  on?: boolean;
  disabled?: boolean;
  keys?: string;
}) {
  return (
    <button
      type="button"
      className={`icon${p.on ? " on" : ""}`}
      aria-label={p.label}
      aria-pressed={p.on}
      disabled={p.disabled}
      title={p.keys ? `${p.label} (${keyLabel(p.keys)})` : p.label}
      onClick={p.onClick}
    >
      <Icon name={p.icon} />
    </button>
  );
}

/** A plain slider that forms one undo step per drag. */
export function Slider(p: {
  value: number;
  min: number;
  max: number;
  step?: number;
  label: string;
  onChange: (v: number) => void;
  disabled?: boolean;
  vertical?: boolean;
  /** Double-click goes back to this. */
  reset?: number;
}) {
  const at = (Math.min(p.max, Math.max(p.min, p.value)) - p.min) / (p.max - p.min);
  return (
    <input
      type="range"
      className={p.vertical ? "slider vertical" : "slider"}
      style={{ "--at": at } as React.CSSProperties}
      min={p.min}
      max={p.max}
      step={p.step ?? 1}
      value={p.value}
      aria-label={p.label}
      disabled={p.disabled}
      onChange={(e) => p.onChange(Number(e.target.value))}
      onPointerUp={endGesture}
      onBlur={endGesture}
      onKeyDown={(e) => e.stopPropagation()}
      onDoubleClick={() => {
        if (p.reset === undefined) return;
        p.onChange(p.reset);
        endGesture();
      }}
    />
  );
}

/** A frame number shown and typed as timecode. */
export function TimeField(p: {
  rate: Rate;
  frame: number;
  onChange: (frame: number) => void;
  label: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = timecode(p.rate, p.frame);
  const commit = () => {
    const f = draft === null ? null : parseTimecode(p.rate, draft, p.frame);
    if (f !== null && f !== p.frame) {
      p.onChange(f);
      endGesture();
    }
    setDraft(null);
  };
  return (
    <input
      className="tc"
      type="text"
      aria-label={p.label}
      disabled={p.disabled}
      spellCheck={false}
      value={draft ?? text}
      onFocus={(e) => {
        setDraft(text);
        e.target.select();
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          commit();
          e.currentTarget.blur();
        }
        if (e.key === "Escape") {
          setDraft(null);
          e.currentTarget.value = text;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** A row of tabs. Arrow keys move between them. */
export function Tabs<T extends string>(p: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div
      className="tabs"
      role="tablist"
      aria-label={p.label}
      onKeyDown={(e) => {
        const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!by) return;
        e.preventDefault();
        e.stopPropagation();
        const i = p.options.findIndex(([v]) => v === p.value);
        const next = (i + by + p.options.length) % p.options.length;
        p.onChange(p.options[next][0]);
        (e.currentTarget.children[next] as HTMLElement).focus();
      }}
    >
      {p.options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={v === p.value}
          tabIndex={v === p.value ? 0 : -1}
          onClick={() => p.onChange(v)}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

/** Sections that are closed. Kept here so that they stay so as the selection changes. */
const closed = new Set<string>(["Caption style"]);

export function Section(p: { title: string; children: ReactNode; actions?: ReactNode }) {
  const [open, setOpen] = useState(!closed.has(p.title));
  return (
    <section className="sect">
      <header>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            if (open) closed.add(p.title);
            else closed.delete(p.title);
            setOpen(!open);
          }}
        >
          <Icon name={open ? "open" : "closed"} />
          {p.title}
        </button>
        {p.actions}
      </header>
      {open && <div className="sect-body">{p.children}</div>}
    </section>
  );
}

/** Shortcuts are written for Windows and Linux. A Mac has its own names for the same keys. */
const mac = /Mac/.test(navigator.userAgent);
export const keyLabel = (keys: string) =>
  mac ? keys.replace("Ctrl", "⌘").replace("Shift", "⇧").replace("Alt", "⌥") : keys;

export interface MenuItem {
  label: string;
  keys?: string;
  run: () => void;
  disabled?: boolean;
  checked?: boolean;
}

export function Menu(p: { label: string; items: (MenuItem | null)[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    ref.current?.querySelector<HTMLButtonElement>("[role^=menuitem]:not(:disabled)")?.focus();
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Handles keys for the menu buttons inside it.
    <div
      className="menu"
      ref={ref}
      onKeyDown={(e) => {
        if (!open) return;
        e.stopPropagation();
        if (e.key === "Escape") {
          setOpen(false);
          ref.current?.querySelector("button")?.focus();
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const all = [
            ...ref.current!.querySelectorAll<HTMLButtonElement>("[role^=menuitem]:not(:disabled)"),
          ];
          const i = all.indexOf(document.activeElement as HTMLButtonElement);
          all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
        }
      }}
    >
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {p.label}
      </button>
      {open && (
        <div role="menu" className="sheet">
          {p.items.map((it, i) =>
            it === null ? (
              <hr key={i} />
            ) : (
              // biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-checked is set only for checkbox items.
              <button
                key={it.label}
                type="button"
                role={it.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                aria-checked={it.checked}
                disabled={it.disabled}
                onClick={() => {
                  setOpen(false);
                  it.run();
                }}
              >
                <span>
                  {it.checked ? "✓ " : ""}
                  {it.label}
                </span>
                <kbd>{it.keys && keyLabel(it.keys)}</kbd>
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

/* Icons are drawn on a 16 unit grid with a 1.5 unit line. */
const ICONS = {
  select: "M4 2.5 12.5 8 8.6 9 6.8 13z",
  cut: "M4 13.2a2 2 0 1 0 0-4 2 2 0 0 0 0 4M12 13.2a2 2 0 1 0 0-4 2 2 0 0 0 0 4M5.2 9.6 11 2M10.8 9.6 5 2",
  ripple: "M3 3v10M6 8h7M10 5l3 3-3 3",
  roll: "M8 2.5v11M5 5 2 8l3 3M11 5l3 3-3 3",
  slip: "M3 3v10M13 3v10M5.5 8h5M7 6 5 8l2 2M9 6l2 2-2 2",
  slide: "M5.5 4h5v8h-5zM3.2 6 1.5 8l1.7 2M12.8 6l1.7 2-1.7 2",
  hand: "M5 8V4.2a1 1 0 0 1 2 0V7m0-3.6a1 1 0 0 1 2 0V7m0-2.6a1 1 0 0 1 2 0V8m0-1.6a1 1 0 0 1 2 0V10c0 2.5-1.5 4-4 4-2 0-3-1-4-2.8L3 8.8a1 1 0 0 1 1.7-1L5 8",
  magnet: "M3 3v5a5 5 0 0 0 10 0V3h-3v5a2 2 0 0 1-4 0V3zM3 5.5h3M10 5.5h3",
  link: "M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-.8.8M9.2 6.8a2.6 2.6 0 0 0-3.7 0L3.3 9A2.6 2.6 0 0 0 7 12.7l.8-.8",
  play: "M4.5 2.5 13 8l-8.5 5.5z",
  pause: "M5 3v10M11 3v10",
  first: "M4 3v10M12.5 3.5 7 8l5.5 4.5z",
  last: "M12 3v10M3.5 3.5 9 8l-5.5 4.5z",
  prev: "M10 3.5 5.5 8l4.5 4.5",
  next: "M6 3.5 10.5 8 6 12.5",
  loop: "M3 8a4 4 0 0 1 4-4h5M10 2l2 2-2 2M13 8a4 4 0 0 1-4 4H4M6 14l-2-2 2-2",
  markIn: "M9.5 3H6v10h3.5M12 8H8.5",
  markOut: "M6.5 3H10v10H6.5M4 8h3.5",
  marker: "M4.5 2.5h7V10L8 13.5 4.5 10z",
  insert: "M2 11.5h4M10 11.5h4M8 2.5v7M5.5 7 8 9.5 10.5 7M6 13.5h4",
  overwrite: "M2 10.5h12v3H2zM8 2.5v5.5M5.5 5.5 8 8l2.5-2.5",
  eye: "M1.5 8S4 3.8 8 3.8 14.5 8 14.5 8 12 12.2 8 12.2 1.5 8 1.5 8M9.8 8a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0",
  hidden: "M2 6.5C3.5 9 5.5 10.2 8 10.2S12.5 9 14 6.5M4.5 9.3 3.3 11.2M8 10.2v2.3M11.5 9.3l1.2 1.9",
  sound: "M3 6.3v3.4h2L8.5 13V3L5 6.3zM11 5.8a3 3 0 0 1 0 4.4",
  mute: "M3 6.3v3.4h2L8.5 13V3L5 6.3zM11 6.3l3 3.4m0-3.4-3 3.4",
  solo: "M3 9V8a5 5 0 0 1 10 0v1M3 9h2v4H3zM11 9h2v4h-2z",
  lock: "M4 7.5h8V13H4zM5.5 7.5V5.3a2.5 2.5 0 0 1 5 0v2.2",
  unlock: "M4 7.5h8V13H4zM5.5 7.5V5.3a2.5 2.5 0 0 1 4.8-1",
  open: "M4 6l4 4 4-4",
  closed: "M6 4l4 4-4 4",
  up: "M4 9.5 8 5.5l4 4",
  down: "M4 6.5l4 4 4-4",
  trash: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5 5 13.5h6l.5-9",
  plus: "M8 3v10M3 8h10",
  minus: "M3 8h10",
  close: "M4 4l8 8M12 4l-8 8",
  reset: "M3.5 8a4.5 4.5 0 1 0 1.6-3.4M5 2v3h3",
  search: "M11 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M10 10l3.5 3.5",
  folder: "M2 4h4l1.5 1.5H14V13H2z",
  video: "M2 4h8.5v8H2zM10.5 7 14 5v6l-3.5-2",
  audio:
    "M6 12.5V4l7-1.5V11M6 12.5a1.8 1.5 0 1 1-3.5 0 1.8 1.5 0 0 1 3.5 0M13 11a1.8 1.5 0 1 1-3.5 0A1.8 1.5 0 0 1 13 11",
  image: "M2.5 3h11v10h-11zM3 11l3.5-3.5L9 10l2-2 2.5 2.5M10.8 5.8h.01",
  text: "M3.5 4.5V3h9v1.5M8 3v10M6 13h4",
  solid: "M2 3h12v10H2zM2 10l7-7M5 13l9-9",
  adjust: "M4 2.5v4M4 9.5v4M2.5 8h3M8 2.5V4M8 7v6.5M6.5 5.5h3M12 2.5V9M12 12v1.5M10.5 10.5h3",
  fx: "M8 2v4M8 10v4M2 8h4M10 8h4M4 4l1.8 1.8M10.2 10.2 12 12M12 4l-1.8 1.8M5.8 10.2 4 12",
  transition: "M2 4h12v8H2zM2 12 14 4",
  caption: "M2 3.5h12v9H2zM4.5 9.5h4M10.5 9.5h1M4.5 7h2M8.5 7h3",
  fit: "M2.5 6V3h3M13.5 6V3h-3M2.5 10v3h3M13.5 10v3h-3",
  back: "M11.5 2.5 3 8l8.5 5.5z",
  stepBack: "M12.5 3.5 8 8l4.5 4.5zM5 3.5v9",
  stepOn: "M3.5 3.5 8 8l-4.5 4.5zM11 3.5v9",
  append: "M2 5h6v6H2zM14 3v10M10 8h3M11.2 6.2 13 8l-1.8 1.8",
  camera: "M2 5h3l1-1.8h4L11 5h3v8H2zM10.2 9a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0",
  crop: "M4.5 1.5v10h10M1.5 4.5h10v10",
  safe: "M2 3h12v10H2zM4.5 5.5h7v5h-7z",
  list: "M2.5 4h2M6.5 4h7M2.5 8h2M6.5 8h7M2.5 12h2M6.5 12h7",
  grid: "M2.5 3h4.5v4H2.5zM9 3h4.5v4H9zM2.5 9h4.5v4H2.5zM9 9h4.5v4H9z",
  import: "M8 2.5v7.5M5 7l3 3 3-3M2.5 11v2.5h11V11",
  export: "M8 10V2.5M5 5.5l3-3 3 3M2.5 11v2.5h11V11",
  split: "M8 2v12M6 5H2v6h4M10 5h4v6h-4",
  merge: "M2 4h12v8H2zM5 8h6M9.5 6.3 11 8 9.5 9.7M6.5 6.3 5 8l1.5 1.7",
  pencil: "M3 13l.7-3L10.5 3.2l2.3 2.3L6 12.3z",
  newBin: "M2 4h4l1.5 1.5H14V13H2zM8 7.3v4M6 9.3h4",
  warn: "M8 2.5 14 13H2zM8 6.5v3M8 11.3h.01",
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="ic" viewBox="0 0 16 16" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

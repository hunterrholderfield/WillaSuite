import {
  type ReactNode,
  type PointerEvent as RPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { checkExpression, runExpression } from "../engine/expr";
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

const calcEnv = (value: number) => ({
  value,
  axis: 0,
  t: 0,
  frame: 0,
  fps: 30,
  seed: 0,
  sample: () => value,
  keyRange: null,
  link: () => value,
});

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
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const step = p.step ?? 1;
  const clamp = (v: number) => Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, v));
  const change = (v: number) => p.onChange(clamp(Math.round(v * 1000) / 1000));
  const commit = () => {
    if (draft?.trim() && !checkExpression(draft)) {
      const v = runExpression(draft, calcEnv(p.value));
      if (show(v) !== show(p.value)) {
        change(v);
        endGesture();
      }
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
      className="num"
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
      title={p.keys ? `${p.label} (${p.keys})` : p.label}
      onClick={p.onClick}
    >
      <Icon name={p.icon} />
    </button>
  );
}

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
                <kbd>{it.keys}</kbd>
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
  hand: "M5 8V4.2a1 1 0 0 1 2 0V7m0-3.6a1 1 0 0 1 2 0V7m0-2.6a1 1 0 0 1 2 0V8m0-1.6a1 1 0 0 1 2 0V10c0 2.5-1.5 4-4 4-2 0-3-1-4-2.8L3 8.8a1 1 0 0 1 1.7-1L5 8",
  pivot: "M8 2v3m0 6v3M2 8h3m6 0h3M10.5 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0",
  rect: "M3 4h10v8H3z",
  ellipse: "M14 8A6 5 0 1 1 2 8a6 5 0 0 1 12 0",
  polygon: "M8 2.5 13.5 6.6 11.4 13H4.6L2.5 6.6z",
  star: "M8 2l1.7 4 4.3.3-3.3 2.8 1 4.2L8 11l-3.7 2.3 1-4.2L2 6.3 6.3 6z",
  pen: "M3 13l1-4 6.5-6.5 3 3L7 12z M9 4l3 3",
  text: "M3.5 4.5V3h9v1.5M8 3v10M6 13h4",
  play: "M4.5 2.5 13 8l-8.5 5.5z",
  pause: "M5 3v10M11 3v10",
  first: "M4 3v10M12.5 3.5 7 8l5.5 4.5z",
  last: "M12 3v10M3.5 3.5 9 8l-5.5 4.5z",
  prev: "M10 3.5 5.5 8l4.5 4.5",
  next: "M6 3.5 10.5 8 6 12.5",
  loop: "M3 8a4 4 0 0 1 4-4h5M10 2l2 2-2 2M13 8a4 4 0 0 1-4 4H4M6 14l-2-2 2-2",
  eye: "M1.5 8S4 3.8 8 3.8 14.5 8 14.5 8 12 12.2 8 12.2 1.5 8 1.5 8M9.8 8a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0",
  hidden: "M2 6.5C3.5 9 5.5 10.2 8 10.2S12.5 9 14 6.5M4.5 9.3 3.3 11.2M8 10.2v2.3M11.5 9.3l1.2 1.9",
  sound: "M3 6.3v3.4h2L8.5 13V3L5 6.3zM11 5.8a3 3 0 0 1 0 4.4",
  mute: "M3 6.3v3.4h2L8.5 13V3L5 6.3zM11 6.3l3 3.4m0-3.4-3 3.4",
  lock: "M4 7.5h8V13H4zM5.5 7.5V5.3a2.5 2.5 0 0 1 5 0v2.2",
  unlock: "M4 7.5h8V13H4zM5.5 7.5V5.3a2.5 2.5 0 0 1 4.8-1",
  solo: "M8 2v2M8 12v2M2 8h2M12 8h2M10.5 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0",
  blur: "M10 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M10 4.5h3M11.5 8H15M10 11.5h3",
  open: "M4 6l4 4 4-4",
  closed: "M6 4l4 4-4 4",
  trash: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5 5 13.5h6l.5-9",
  plus: "M8 3v10M3 8h10",
  close: "M4 4l8 8M12 4l-8 8",
  up: "M4 9.5 8 5.5l4 4",
  down: "M4 6.5l4 4 4-4",
  curve: "M2 13C8 13 8 3 14 3",
  bars: "M2 4h7M5 8h9M3 12h6",
  scene: "M2 6h12v7H2zM2 6l1-3h11l-1 3M6 3 5 6M10 3 9 6",
  image: "M2.5 3h11v10h-11zM3 11l3.5-3.5L9 10l2-2 2.5 2.5M10.8 5.8h.01",
  video: "M2 4h8.5v8H2zM10.5 7 14 5v6l-3.5-2",
  audio:
    "M6 12.5V4l7-1.5V11M6 12.5a1.8 1.5 0 1 1-3.5 0 1.8 1.5 0 0 1 3.5 0M13 11a1.8 1.5 0 1 1-3.5 0A1.8 1.5 0 0 1 13 11",
  rig: "M8 3.5v9M3.5 8h9M3 3h2M3 3v2M13 3h-2M13 3v2M3 13h2M3 13v-2M13 13h-2M13 13v-2",
  filter: "M8 2.5 14 6 8 9.5 2 6zM2 10l6 3.5L14 10",
  solid: "M2 3h12v10H2zM2 10l7-7M5 13l9-9",
  fx: "M8 2v4M8 10v4M2 8h4M10 8h4M4 4l1.8 1.8M10.2 10.2 12 12M12 4l-1.8 1.8M5.8 10.2 4 12",
  gear: "M8 5.5v5M5.5 8h5M8 1.8 13.4 5v6L8 14.2 2.6 11V5z",
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="ic" viewBox="0 0 16 16" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

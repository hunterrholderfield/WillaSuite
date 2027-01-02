import {
  type ReactNode,
  type PointerEvent as RPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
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

/** A number you can drag or type into. */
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
    const v = Number.parseFloat(draft?.replace(",", ".") ?? "");
    if (Number.isFinite(v)) {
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
  pose: "M8 1.8v12.4M1.8 8h12.4M6.2 3.6 8 1.8l1.8 1.8M6.2 12.4 8 14.2l1.8-1.8M3.6 6.2 1.8 8l1.8 1.8M12.4 6.2 14.2 8l-1.8 1.8",
  brush:
    "M13.5 2.5 7.6 8.9M7.4 8.6c1.3.4 1.8 1.4 1.4 2.6-.6 1.8-3.3 2.6-6.3 2 1.4-.8 1.3-1.7 1.7-2.9.5-1.3 1.8-2.1 3.2-1.7",
  eraser:
    "M6.2 13 2.8 9.6a1 1 0 0 1 0-1.4l5.4-5.4a1 1 0 0 1 1.4 0l3.6 3.6a1 1 0 0 1 0 1.4L8 13zM5.4 5.6l5 5M6 13h7.5",
  fill: "M7 2.2 12.8 8l-5 5a1 1 0 0 1-1.4 0L2.6 9.2a1 1 0 0 1 0-1.4zM2.4 8.4h10M14 10.2c.8 1.3 1 1.8 1 2.3a1 1 0 0 1-2 0c0-.5.2-1 1-2.3",
  bend: "M1.8 11.5C4.5 11.5 5 5 8 5s3.500 6.500 6.200 6.500M8 1.500v1.500M6.500 2.500 8 1.200l1.500 1.300M8 7.500v5M6.500 11.300 8 12.700l1.500-1.400",
  line: "M3 13 13 3",
  rect: "M3 4h10v8H3z",
  ellipse: "M14 8A6 5 0 1 1 2 8a6 5 0 0 1 12 0",
  pick: "M9.800 6.200 4 12l-1.500 1.500M9.800 6.200 4 12c-.6.6-1.500 1-1.500 1.500s.4-1 1-1.500M8.300 4.700l3 3M9.500 5.500l2-2.300a1.300 1.300 0 0 1 1.800 1.800L11 7",
  hand: "M5 8V4.2a1 1 0 0 1 2 0V7m0-3.600a1 1 0 0 1 2 0V7m0-2.600a1 1 0 0 1 2 0V8m0-1.600a1 1 0 0 1 2 0V10c0 2.500-1.500 4-4 4-2 0-3-1-4-2.800L3 8.800a1 1 0 0 1 1.700-1L5 8",
  play: "M4.5 2.5 13 8l-8.5 5.5z",
  pause: "M5 3v10M11 3v10",
  first: "M4 3v10M12.500 3.500 7 8l5.500 4.500z",
  prev: "M10 3.500 5.500 8l4.500 4.500",
  next: "M6 3.500 10.500 8 6 12.500",
  loop: "M3 8a4 4 0 0 1 4-4h5M10 2l2 2-2 2M13 8a4 4 0 0 1-4 4H4M6 14l-2-2 2-2",
  eye: "M1.500 8S4 3.800 8 3.800 14.500 8 14.500 8 12 12.200 8 12.200 1.500 8 1.500 8M9.800 8a1.800 1.800 0 1 1-3.600 0 1.800 1.800 0 0 1 3.600 0",
  hidden:
    "M2 6.500C3.500 9 5.500 10.200 8 10.200S12.500 9 14 6.500M4.500 9.300 3.300 11.200M8 10.200v2.300M11.500 9.300l1.200 1.900",
  sound: "M3 6.300v3.400h2L8.500 13V3L5 6.300zM11 5.800a3 3 0 0 1 0 4.400",
  mute: "M3 6.300v3.400h2L8.500 13V3L5 6.300zM11 6.300l3 3.400m0-3.400-3 3.400",
  lock: "M4 7.500h8V13H4zM5.500 7.500V5.300a2.500 2.500 0 0 1 5 0v2.200",
  unlock: "M4 7.500h8V13H4zM5.500 7.500V5.300a2.500 2.500 0 0 1 4.800-1",
  clip: "M5 2v9h9M2 5h9v9",
  camera: "M2 4.500h8.500v7H2zM10.500 7.200 14 5v6l-3.500-2.200",
  trash: "M3 4.500h10M6.500 4.500V3h3v1.500M4.500 4.500 5 13.500h6l.5-9",
  plus: "M8 3v10M3 8h10",
  minus: "M3 8h10",
  sheet: "M4 2.500h5.500L12 5v8.500H4zM9.500 2.500V5H12M8 7.500v4M6 9.500h4",
  copy: "M5.500 5.500h7.500v8H5.500zM10.500 5.500v-3H3v8h2.500",
  link: "M6.800 9.200a2.300 2.300 0 0 0 3.300 0l2.200-2.200A2.300 2.300 0 0 0 9 3.700l-.8.8M9.200 6.800a2.300 2.300 0 0 0-3.300 0L3.700 9A2.300 2.300 0 0 0 7 12.300l.8-.8",
  tween: "M3.500 8h9M10 5.500 12.500 8 10 10.500M3.500 5v6",
  onion: "M10.500 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M8.500 4.100a4 4 0 1 1 0 7.800",
  mirror: "M8 2v12M6 4.500 2 11.500h4zM10 4.500l4 7h-4z",
  turnLeft: "M3.500 7.500a4.700 4.700 0 1 1 1.400 4M3 4v3.500h3.500",
  turnRight: "M12.500 7.500a4.700 4.700 0 1 0-1.400 4M13 4v3.500H9.500",
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="ic" viewBox="0 0 16 16" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

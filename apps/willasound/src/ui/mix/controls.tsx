/** Small controls that the mix views and the effect editors share. */
import "./mix.css";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ParamSpec } from "../../dsp/types";
import { clamp } from "../../model/types";
import { beginGesture, endGesture } from "../../state/store";
import { formatValue, parseValue, quantize, type Scale, scaleOf } from "./levels";
import { followPointer } from "./pointer";

/** Handlers for a control that changes the session, so that one drag is one undo step. */
export const oneStep = <T,>(label: string, change: (value: T) => void) => ({
  onChange: (value: T) => {
    beginGesture();
    change(value);
  },
  onCommit: () => endGesture(label),
});

export interface FaderProps {
  spec: ParamSpec;
  value: number;
  onChange: (value: number) => void;
  /** Called once after the last change of a drag or key press. */
  onCommit?: () => void;
  label?: string;
  scale?: Scale;
  direction?: "right" | "up";
  /** Where the colored part starts, as a position from 0 to 1. */
  origin?: number;
  /** For arrow keys: with Shift, plain, and Page Up or Down. */
  steps?: [number, number, number];
  disabled?: boolean;
  title?: string;
}

/** A slider or fader. Shift moves it finely, a double-click or Delete resets it. */
export function Fader({
  spec,
  value,
  onChange,
  onCommit,
  label = spec.label,
  scale = scaleOf(spec),
  direction = "right",
  origin = spec.min < 0 && spec.max > 0 ? scale.toPos(0) : 0,
  steps,
  disabled,
  title,
}: FaderProps) {
  const latest = useRef({ value, onCommit }),
    changing = useRef(false);
  latest.current = { value, onCommit };
  const change = (next: number) => {
      const v = quantize(spec, next);
      if (v === latest.current.value) return;
      changing.current = true;
      // A second key press can arrive before the next render.
      latest.current.value = v;
      onChange(v);
    },
    commit = () => {
      if (!changing.current) return;
      changing.current = false;
      latest.current.onCommit?.();
    };
  // A control that goes away in the middle of a change must not leave the undo step open.
  useEffect(
    () => () => {
      if (changing.current) latest.current.onCommit?.();
    },
    [],
  );

  const press = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || disabled) return;
    const el = e.currentTarget,
      up = direction === "up",
      box = el.getBoundingClientRect(),
      thumb = 14,
      travel = Math.max(1, (up ? box.height : box.width) - thumb),
      at = (m: { clientX: number; clientY: number }) => (up ? -m.clientY : m.clientX);
    let last = at(e),
      pos = scale.toPos(latest.current.value);
    const thumbAt = up
      ? -(box.bottom - thumb / 2 - pos * travel)
      : box.left + thumb / 2 + pos * travel;
    // Sliders jump to the pointer. Upright faders do not, so that a click never makes a mix loud.
    if (!up && Math.abs(last - thumbAt) > thumb / 2) {
      pos = clamp((last - box.left - thumb / 2) / travel, 0, 1);
      change(scale.fromPos(pos));
    }
    followPointer(e, {
      move: (m) => {
        pos += ((at(m) - last) / travel) * (m.shiftKey ? 0.1 : 1);
        last = at(m);
        change(scale.fromPos(clamp(pos, 0, 1)));
      },
      end: commit,
    });
  };
  const key = (e: KeyboardEvent) => {
    if (disabled || e.ctrlKey || e.metaKey || e.altKey) return;
    const sign =
        e.key === "ArrowUp" || e.key === "ArrowRight" || e.key === "PageUp"
          ? 1
          : e.key === "ArrowDown" || e.key === "ArrowLeft" || e.key === "PageDown"
            ? -1
            : 0,
      size = e.key.startsWith("Page") ? 2 : e.shiftKey ? 0 : 1,
      now = latest.current.value,
      range = spec.max - spec.min;
    if (e.key === "Home") change(spec.min);
    else if (e.key === "End") change(spec.max);
    else if (e.key === "Delete" || e.key === "Backspace") change(spec.default);
    else if (!sign) return;
    else if (steps) change(now + sign * steps[size]);
    else if (spec.scale === "log")
      change(scale.fromPos(scale.toPos(now) + sign * [0.002, 0.02, 0.1][size]));
    else {
      const least = spec.step ?? range / 1000;
      change(now + sign * Math.max(least, [least, range / 100, range / 10][size]));
    }
    e.preventDefault();
    e.stopPropagation();
  };
  const text = formatValue(spec, value);
  return (
    <div
      className={`mx-fader mx-fader-${direction}`}
      style={{ "--pos": scale.toPos(value), "--origin": origin } as CSSProperties}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-orientation={direction === "up" ? "vertical" : "horizontal"}
      aria-valuemin={spec.min}
      aria-valuemax={spec.max}
      aria-valuenow={value}
      aria-valuetext={text}
      aria-disabled={disabled}
      title={title ?? `${label}: ${text}. Double-click to reset, hold Shift for small steps.`}
      onPointerDown={press}
      onDoubleClick={() => {
        if (disabled) return;
        change(spec.default);
        commit();
      }}
      onKeyDown={key}
      onKeyUp={commit}
      onBlur={commit}
    >
      <i className="mx-fader-fill" />
      <i className="mx-fader-thumb" />
    </div>
  );
}

/** Text that can be edited in place. Applied on Enter or when it loses focus, dropped on Escape. */
export function TextField({
  label,
  text,
  onText,
  className = "",
  disabled,
}: {
  label: string;
  text: string;
  onText: (text: string) => void;
  className?: string;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null),
    dropped = useRef(false);
  return (
    <input
      type="text"
      className={`mx-text ${className}`}
      aria-label={label}
      title={label}
      disabled={disabled}
      spellCheck={false}
      value={draft ?? text}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft !== text && !dropped.current) onText(draft);
        dropped.current = false;
        setDraft(null);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") dropped.current = true;
        if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}
export function ValueField({
  spec,
  value,
  onChange,
  onCommit,
  label = spec.label,
  disabled,
}: Pick<FaderProps, "spec" | "value" | "onChange" | "onCommit" | "label" | "disabled">) {
  return (
    <TextField
      className="mx-value"
      label={`${label}, value`}
      text={formatValue(spec, value)}
      disabled={disabled}
      onText={(text) => {
        const v = parseValue(spec, text);
        if (v === null) return;
        onChange(quantize(spec, v));
        onCommit?.();
      }}
    />
  );
}

/** A button that opens a small panel next to itself. Arrow keys move between the things in it. */
export function Popover({
  label,
  button,
  className = "",
  children,
  ...rest
}: {
  label: string;
  button: ReactNode;
  className?: string;
  children: (close: () => void) => ReactNode;
  onPointerDown?: (e: PointerEvent<HTMLButtonElement>) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLButtonElement>) => void;
  style?: CSSProperties;
}) {
  const [open, setOpen] = useState(false),
    anchor = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null),
    // Pressing the button closes an open panel before the click arrives.
    closedAt = useRef(0);
  useEffect(() => {
    const el = panel.current,
      from = anchor.current?.getBoundingClientRect();
    if (!open || !el || !from) return;
    el.showPopover();
    const { width, height } = el.getBoundingClientRect(),
      below = from.bottom + 4 + height <= innerHeight || from.top < height + 4;
    el.style.left = `${clamp(from.left, 8, Math.max(8, innerWidth - width - 8))}px`;
    el.style.top = `${clamp(below ? from.bottom + 4 : from.top - height - 4, 8, Math.max(8, innerHeight - height - 8))}px`;
    el.querySelector<HTMLElement>("input, button")?.focus();
  }, [open]);
  const close = () => {
    panel.current?.hidePopover();
    anchor.current?.focus();
  };
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={className}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (performance.now() - closedAt.current > 250) setOpen(true);
        }}
        {...rest}
      >
        {button}
      </button>
      {open && (
        <div
          ref={panel}
          popover="auto"
          role="dialog"
          aria-label={label}
          className="mx-popover"
          onToggle={(e) => {
            if (e.newState === "closed") {
              closedAt.current = performance.now();
              setOpen(false);
            }
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            const by =
              e.key === "ArrowDown" || e.key === "ArrowRight"
                ? 1
                : e.key === "ArrowUp" || e.key === "ArrowLeft"
                  ? -1
                  : 0;
            const typing = document.activeElement?.tagName === "INPUT";
            if (!by || (typing && e.key !== "ArrowDown")) return;
            const all = [
              ...e.currentTarget.querySelectorAll<HTMLElement>("input, button:not(:disabled)"),
            ];
            const i = all.indexOf(document.activeElement as HTMLElement);
            all[(i + by + all.length) % all.length]?.focus();
            e.preventDefault();
          }}
        >
          {children(close)}
        </div>
      )}
    </>
  );
}

/** A plain drop-down whose choices are strings. */
export function Select({
  label,
  value,
  onChange,
  children,
  className = "",
  onFocus,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  className?: string;
  onFocus?: () => void;
}) {
  return (
    <select
      className={`mx-select ${className}`}
      aria-label={label}
      title={label}
      value={value}
      onFocus={onFocus}
      onPointerEnter={onFocus}
      onChange={(e) => onChange(e.target.value)}
    >
      {children}
    </select>
  );
}

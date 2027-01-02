import { ChevronDown } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { keep, settle } from "../state/actions";
import { useApp } from "../state/store";

export interface RangeProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  /** Where a double click goes back to. */
  rest?: number;
  /** Colors along the track. */
  track?: string;
  text?: (v: number) => string;
  onSlide: (v: number) => void;
  /** After letting go. */
  onDone?: () => void;
  disabled?: boolean;
}

const plain = (v: number) => (v > 0 ? `+${v}` : `${v}`);

/** A slider that says when a drag is over, so that one drag is one undo step. */
export function Range({
  label,
  value,
  min = -100,
  max = 100,
  step = 1,
  rest = 0,
  track,
  text,
  onSlide,
  onDone = settle,
  disabled,
}: RangeProps) {
  const input = useRef<HTMLInputElement>(null),
    done = useRef(onDone),
    [typed, setTyped] = useState<string | null>(null);
  done.current = onDone;
  useEffect(() => {
    const el = input.current,
      end = () => done.current();
    // React's onChange fires while dragging. The real event waits for the end.
    el?.addEventListener("change", end);
    return () => el?.removeEventListener("change", end);
  }, []);
  const at = (v: number) => ((v - min) / (max - min)) * 100,
    a = at(Math.min(Math.max(rest, min), max)),
    b = at(Math.min(max, Math.max(min, value))),
    fill = track ?? "var(--track)",
    give = (v: number) => {
      onSlide(Math.min(max, Math.max(min, Number(v.toFixed(4)))));
      onDone();
    },
    commit = () => {
      const v = Number(typed?.replace(",", ".").replace("−", "-"));
      if (typed?.trim() && Number.isFinite(v) && v !== value) give(v);
      setTyped(null);
    };
  return (
    <div className={`range ${disabled ? "is-off" : ""}`}>
      <button
        type="button"
        className="range-name"
        tabIndex={-1}
        title="Double-click to reset"
        onDoubleClick={() => value !== rest && give(rest)}
      >
        {label}
      </button>
      <input
        type="text"
        inputMode="decimal"
        className="range-value"
        aria-label={`${label} value`}
        disabled={disabled}
        value={typed ?? (text ?? (min < 0 ? plain : String))(value)}
        onFocus={(e) => {
          setTyped(String(value));
          requestAnimationFrame(() => e.target.select?.());
        }}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") setTyped(null);
          else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const next = value + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            setTyped(null);
            give(next);
          }
        }}
      />
      <input
        ref={input}
        type="range"
        aria-label={label}
        disabled={disabled}
        min={min}
        max={max}
        step={step}
        value={value}
        style={
          {
            "--fill": track
              ? "none"
              : `linear-gradient(90deg, transparent ${Math.min(a, b)}%, var(--mark) ${Math.min(a, b)}% ${Math.max(a, b)}%, transparent ${Math.max(a, b)}%)`,
            "--base": fill,
          } as React.CSSProperties
        }
        onChange={(e) => onSlide(Number(e.target.value))}
        onDoubleClick={() => value !== rest && give(rest)}
      />
    </div>
  );
}

/** A part of the side panel that folds. It remembers whether it was open. */
export function Fold({
  id,
  title,
  changed,
  actions,
  children,
}: {
  id: string;
  title: string;
  /** Shows a dot, so that changes are easy to find. */
  changed?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const open = useApp((s) => s.settings.panels[id] ?? false);
  return (
    <section className={`fold ${open ? "is-open" : ""}`}>
      <header>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => keep("panels", { ...useApp.getState().settings.panels, [id]: !open })}
        >
          <ChevronDown aria-hidden="true" />
          <h3>{title}</h3>
          {changed && <i className="dot" title="Changed" />}
        </button>
        {open && actions}
      </header>
      {open && <div className="fold-body">{children}</div>}
    </section>
  );
}

export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  hidden,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  /** Keeps the name for screen readers only. */
  hidden?: boolean;
}) {
  return (
    <label className="select">
      {!hidden && <span>{label}</span>}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => {
          onChange(e.target.value as T);
          // Otherwise shortcuts would keep changing the list.
          e.target.blur();
        }}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Text that is kept when people leave the field. */
export function Words({
  label,
  value,
  placeholder,
  lines,
  onKeep,
}: {
  label: string;
  value: string;
  placeholder?: string;
  lines?: number;
  onKeep: (v: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null),
    id = useId(),
    shared = {
      id,
      value: draft ?? value,
      placeholder,
      onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
      onBlur: () => {
        if (draft !== null && draft.trim() !== value) onKeep(draft.trim());
        setDraft(null);
      },
    };
  return (
    <div className="words">
      <label htmlFor={id}>{label}</label>
      {lines ? (
        <textarea rows={lines} {...shared} />
      ) : (
        <input
          type="text"
          {...shared}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
      )}
    </div>
  );
}

export interface Item {
  label: string;
  run?: () => void;
  keys?: string;
  off?: boolean;
  danger?: boolean;
}

/** A list of actions at a place on the screen. Null items draw a line. */
export function Menu({
  at,
  items,
  onClose,
}: {
  at: { x: number; y: number };
  items: (Item | null)[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null),
    [spot, setSpot] = useState(at);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.showPopover();
    const r = el.getBoundingClientRect();
    setSpot({
      x: Math.max(6, Math.min(at.x, innerWidth - r.width - 6)),
      y: Math.max(6, Math.min(at.y, innerHeight - r.height - 6)),
    });
    el.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    const away = (e: Event) => {
      if (!el.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("blur", onClose);
    };
  }, [at, onClose]);
  const shownItems = items.filter((x, i, all) => x || (i > 0 && all[i - 1] && i < all.length - 1));
  return (
    <div
      ref={ref}
      popover="manual"
      role="menu"
      tabIndex={-1}
      className="menu"
      style={{ left: spot.x, top: spot.y }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          onClose();
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const all = [
            ...(ref.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? []),
          ],
          i = all.indexOf(document.activeElement as HTMLElement);
        all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
      }}
    >
      {shownItems.map((x, i) =>
        x ? (
          <button
            key={x.label}
            type="button"
            role="menuitem"
            disabled={x.off}
            className={x.danger ? "is-danger" : ""}
            onClick={() => {
              onClose();
              x.run?.();
            }}
          >
            <span>{x.label}</span>
            {x.keys && <kbd>{x.keys}</kbd>}
          </button>
        ) : (
          <hr key={`line${i}`} />
        ),
      )}
    </div>
  );
}

/** Opens a menu below a button or at the pointer. */
export const useMenu = () => {
  const [open, setOpen] = useState<{ at: { x: number; y: number }; items: (Item | null)[] } | null>(
      null,
    ),
    close = useRef(() => setOpen(null)).current;
  return {
    menu: open && <Menu at={open.at} items={open.items} onClose={close} />,
    openMenu: (
      e: { clientX: number; clientY: number; currentTarget: EventTarget; type: string },
      items: (Item | null)[],
    ) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect(),
        below = e.type === "click";
      setOpen({
        at: below ? { x: r.left, y: r.bottom + 4 } : { x: e.clientX, y: e.clientY },
        items,
      });
    },
  };
};

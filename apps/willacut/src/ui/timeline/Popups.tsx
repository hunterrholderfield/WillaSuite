import { useEffect, useLayoutEffect, useRef } from "react";
import { setView, useView } from "./view";

/** Keeps a popup inside the window. */
function useFit(at: { x: number; y: number } | null) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !at) return;
    const { width, height } = el.getBoundingClientRect();
    el.style.left = `${Math.max(6, Math.min(at.x, window.innerWidth - width - 6))}px`;
    el.style.top = `${at.y + height > window.innerHeight - 6 ? Math.max(6, at.y - height) : at.y}px`;
  });
  return ref;
}

export function ContextMenu() {
  const menu = useView((v) => v.menu);
  const ref = useFit(menu);
  useEffect(() => {
    if (!menu) return;
    const back = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    const close = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setView({ menu: null });
    };
    const gone = () => setView({ menu: null });
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("wheel", close, true);
    window.addEventListener("blur", gone);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("wheel", close, true);
      window.removeEventListener("blur", gone);
      if (!document.activeElement || document.activeElement === document.body) back?.focus?.();
    };
  }, [menu, ref]);
  if (!menu) return null;
  return (
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      className="sheet tl-menu"
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          setView({ menu: null });
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled)")];
        const i = all.indexOf(document.activeElement as HTMLElement);
        all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
      }}
    >
      {menu.items.map((it, i) =>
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
              setView({ menu: null });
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
  );
}

export function Prompt() {
  const prompt = useView((v) => v.prompt);
  const ref = useFit(prompt);
  if (!prompt) return null;
  const close = (value: string | null) => {
    setView({ prompt: null });
    if (value !== null && value !== prompt.value) prompt.save(value);
  };
  return (
    <div className="tl-prompt" ref={ref}>
      <label>
        {prompt.label}
        <input
          type="text"
          // biome-ignore lint/a11y/noAutofocus: The field appears because the person asked for it.
          autoFocus
          defaultValue={prompt.value}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => close(e.target.value.trim())}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") close(e.currentTarget.value.trim());
            if (e.key === "Escape") close(null);
          }}
        />
      </label>
    </div>
  );
}

/** What a drag is doing, beside the pointer. */
export function Tip() {
  const tip = useView((v) => v.tip);
  if (!tip) return null;
  const left = tip.x > window.innerWidth - 220;
  return (
    <div
      className="tl-tip"
      style={{ left: tip.x + (left ? -14 : 14), top: tip.y - 40, translate: left ? "-100% 0" : "" }}
    >
      <b>{tip.text}</b>
      {tip.detail && <span>{tip.detail}</span>}
    </div>
  );
}

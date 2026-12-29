import { useEffect, useRef, useState } from "react";
import { type Command, enabled, keyLabel, MENUS, type MenuEntry, runCommand } from "./commands";

function Items({
  items,
  close,
  nested,
}: {
  items: MenuEntry[];
  close: () => void;
  nested?: boolean;
}) {
  const [sub, setSub] = useState<number | null>(null);
  return items.map((item, i) => {
    if (item === "-") return <hr key={i} />;
    if ("items" in item) {
      return (
        <div
          key={item.label}
          className="submenu"
          onPointerEnter={() => setSub(i)}
          onPointerLeave={() => setSub(null)}
        >
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={sub === i}
            onClick={() => setSub(i)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                setSub(i);
                const box = e.currentTarget.parentElement!;
                requestAnimationFrame(() =>
                  box.querySelector<HTMLElement>(".menu button")?.focus(),
                );
              }
            }}
          >
            <span>{item.label}</span>
            <span aria-hidden="true">›</span>
          </button>
          {sub === i && (
            <div
              className="menu"
              role="menu"
              aria-label={item.label}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") {
                  e.stopPropagation();
                  (e.currentTarget.previousElementSibling as HTMLElement).focus();
                  setSub(null);
                }
              }}
            >
              <Items items={item.items} close={close} nested />
            </div>
          )}
        </div>
      );
    }
    const c: Command = item,
      ok = enabled(c);
    return (
      <button
        key={c.id}
        type="button"
        role="menuitem"
        aria-disabled={!ok}
        onPointerEnter={() => !nested && setSub(null)}
        onClick={() => {
          if (ok) {
            close();
            runCommand(c);
          }
        }}
      >
        <span>{c.label}</span>
        {c.keys && <kbd>{keyLabel(c.keys)}</kbd>}
      </button>
    );
  });
}

export function MenuBar() {
  const [open, setOpen] = useState<number | null>(null),
    bar = useRef<HTMLElement>(null);
  const close = () => setOpen(null);
  useEffect(() => {
    if (open === null) return;
    const away = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) close();
    };
    addEventListener("pointerdown", away, true);
    addEventListener("blur", close);
    return () => {
      removeEventListener("pointerdown", away, true);
      removeEventListener("blur", close);
    };
  }, [open]);
  const focusTop = (i: number) =>
    bar.current?.querySelectorAll<HTMLElement>(".menu-top")[i]?.focus();
  const key = (e: React.KeyboardEvent) => {
    const at =
      open ??
      [...(bar.current?.querySelectorAll(".menu-top") ?? [])].indexOf(
        document.activeElement as Element,
      );
    const items = [
      ...((
        document.activeElement?.closest(".menu") ?? bar.current?.querySelector(".menu")
      )?.querySelectorAll<HTMLElement>(":scope > button, :scope > .submenu > button") ?? []),
    ];
    if (e.key === "Escape" && open !== null) {
      e.stopPropagation();
      close();
      focusTop(at);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const n = (at + (e.key === "ArrowRight" ? 1 : -1) + MENUS.length) % MENUS.length;
      if (open !== null) setOpen(n);
      focusTop(n);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (open === null) {
        setOpen(at);
        requestAnimationFrame(() =>
          bar.current?.querySelector<HTMLElement>(".menu button")?.focus(),
        );
        return;
      }
      const i = items.indexOf(document.activeElement as HTMLElement),
        d = e.key === "ArrowDown" ? 1 : -1;
      items[
        i < 0 ? (d > 0 ? 0 : items.length - 1) : (i + d + items.length) % items.length
      ]?.focus();
    }
  };
  return (
    <nav ref={bar} className="menubar" aria-label="Main menu" onKeyDown={key}>
      {MENUS.map((m, i) => (
        <div key={m.label} className="menu-slot">
          <button
            type="button"
            className="menu-top"
            aria-haspopup="menu"
            aria-expanded={open === i}
            onClick={() => setOpen(open === i ? null : i)}
            onPointerEnter={() => open !== null && setOpen(i)}
          >
            {m.label}
          </button>
          {open === i && (
            <div className="menu" role="menu" aria-label={m.label}>
              <Items items={m.items} close={close} />
            </div>
          )}
        </div>
      ))}
    </nav>
  );
}

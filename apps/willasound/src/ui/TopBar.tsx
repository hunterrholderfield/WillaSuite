import { Willa } from "@willasuite/mascot";
import { Button } from "@willasuite/ui";
import { useEffect, useRef, useState } from "react";
import { soundById } from "../model/types";
import { type Command, canRun, keyLabel, labelOf, MENUS, run } from "../state/commands";
import { isDirty, set, useStore, type View } from "../state/store";
import { Icon } from "./icons";

const Item = ({ x, close }: { x: Command; close(): void }) => {
  const on = useStore((s) => canRun(x, s)),
    label = useStore((s) => labelOf(x, s)),
    checked = useStore((s) => x.checked?.(s));
  return (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: only set together with the checkbox role.
    <button
      type="button"
      role={x.checked ? "menuitemcheckbox" : "menuitem"}
      aria-checked={x.checked ? !!checked : undefined}
      disabled={!on}
      onClick={() => {
        close();
        x.run();
      }}
    >
      <span className="tick">{checked ? "✓" : ""}</span>
      <span>{label}</span>
      <kbd>{x.key && keyLabel(x.key)}</kbd>
    </button>
  );
};

function Menus() {
  const [open, setOpen] = useState<number | null>(null),
    bar = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open === null) return;
    const away = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [open]);
  const key = (e: React.KeyboardEvent) => {
    const el = bar.current;
    if (!el) return;
    const tops = [...el.querySelectorAll<HTMLButtonElement>("[aria-haspopup]")],
      side = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (side) {
      const from = open ?? tops.indexOf(document.activeElement as HTMLButtonElement),
        to = (from + side + tops.length) % tops.length;
      if (open !== null) setOpen(to);
      tops[to].focus();
    } else if (open === null) return;
    else if (e.key === "Escape") {
      setOpen(null);
      tops[open].focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const items = [
          ...el.querySelectorAll<HTMLButtonElement>("[role=menu] button:not(:disabled)"),
        ],
        at = items.indexOf(document.activeElement as HTMLButtonElement),
        by = e.key === "ArrowDown" ? 1 : at < 0 ? 0 : -1;
      items[(at + by + items.length) % items.length]?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <nav ref={bar} className="menus" aria-label="Menu" onKeyDown={key}>
      {MENUS.map((m, i) => (
        <div key={m.title} className="menu">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={open === i}
            onClick={() => setOpen(open === i ? null : i)}
            onPointerEnter={() => open !== null && setOpen(i)}
          >
            {m.title}
          </button>
          {open === i && (
            <div role="menu" aria-label={m.title}>
              {m.items.map((x, k) =>
                x === "-" ? <hr key={k} /> : <Item key={x.id} x={x} close={() => setOpen(null)} />,
              )}
            </div>
          )}
        </div>
      ))}
    </nav>
  );
}

const VIEWS: { view: View; label: string; icon: "timeline" | "mixer" | "wave" }[] = [
  { view: "timeline", label: "Timeline", icon: "timeline" },
  { view: "mixer", label: "Mixer", icon: "mixer" },
  { view: "wave", label: "Sound", icon: "wave" },
];

export function TopBar() {
  const name = useStore((s) => s.file.name),
    dirty = useStore((s) => isDirty(s)),
    view = useStore((s) => s.view),
    sound = useStore((s) => (soundById(s.project, s.open) ?? s.project.sounds[0])?.name),
    past = useStore((s) => s.past.length > 0),
    future = useStore((s) => s.future.length > 0);
  return (
    <header className="topbar">
      <button
        type="button"
        className="brand"
        data-willa-hover=""
        aria-label="About WillaSound"
        onClick={() => set({ dialog: "about" })}
      >
        <Willa variant="willasound" size={34} animated="hover" crop="head" badge />
      </button>
      <Menus />
      <h1>
        {name}
        {dirty && <span className="soft"> (not saved)</span>}
      </h1>
      <div className="views" role="tablist" aria-label="View">
        {VIEWS.map((v) => (
          <button
            key={v.view}
            type="button"
            role="tab"
            aria-selected={view === v.view}
            disabled={v.view === "wave" && !sound}
            title={v.view === "wave" ? sound : undefined}
            onClick={() => run(v.view)}
          >
            <Icon name={v.icon} />
            {v.label}
          </button>
        ))}
      </div>
      <div className="row">
        <Button variant="plain" disabled={!past} onClick={() => run("undo")}>
          Undo
        </Button>
        <Button variant="plain" disabled={!future} onClick={() => run("redo")}>
          Redo
        </Button>
        <Button variant="primary" onClick={() => run("export")}>
          Export
        </Button>
      </div>
    </header>
  );
}

import { Button, IconButton } from "@willasuite/ui";
import { useEffect, useRef, useState } from "react";
import { find, leaves } from "../model/tree";
import { isStyled } from "../model/types";
import { swapPaints, zoomAt, zoomBoards } from "../state/actions";
import { type Command, canRun, command, keyLabel, MENUS, run, TOOL_LIST } from "../state/commands";
import { set, setTool, useStore } from "../state/store";
import { Icon } from "./icons";
import { Mascot } from "./mascot";
import { Chip } from "./PaintEditor";

const MenuItem = ({ x, close }: { x: Command; close(): void }) => {
  const on = useStore((s) => canRun(x, s)),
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
        run(x);
      }}
    >
      <span className="tick">{checked ? "✓" : ""}</span>
      <span>{x.label}</span>
      <kbd>{x.key && keyLabel(x.key)}</kbd>
    </button>
  );
};
export const Menus = () => {
  const [open, setOpen] = useState<number | null>(null),
    bar = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open === null) return;
    const away = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as globalThis.Node)) setOpen(null);
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [open]);
  const key = (e: React.KeyboardEvent) => {
    if (open === null) return;
    const items = [
        ...bar.current!.querySelectorAll<HTMLButtonElement>("[role=menu] button:not(:disabled)"),
      ],
      at = items.indexOf(document.activeElement as HTMLButtonElement);
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key],
      side = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (e.key === "Escape") setOpen(null);
    else if (by) items[(at + by + items.length) % items.length]?.focus();
    else if (side) {
      const next = (open + side + MENUS.length) % MENUS.length;
      setOpen(next);
      bar.current!.querySelectorAll<HTMLButtonElement>("[aria-haspopup]")[next].focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <nav ref={bar} className="menus" onKeyDown={key}>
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
                x === "-" ? (
                  <hr key={k} />
                ) : (
                  <MenuItem key={x.id} x={x} close={() => setOpen(null)} />
                ),
              )}
            </div>
          )}
        </div>
      ))}
    </nav>
  );
};
export const TopBar = () => {
  const name = useStore((s) => s.file.name),
    dirty = useStore((s) => s.doc !== s.saved);
  const past = useStore((s) => s.past.length > 0),
    future = useStore((s) => s.future.length > 0);
  return (
    <header className="topbar">
      <button
        type="button"
        className="brand"
        data-willa-hover=""
        aria-label="About WillaDraw"
        onClick={() => set({ dialog: "about" })}
      >
        <Mascot size={34} animated="hover" head />
      </button>
      <Menus />
      <h1>
        {name}
        {dirty && (
          <span className="dirty" title="Not saved yet">
            {" "}
            (not saved)
          </span>
        )}
      </h1>
      <div className="row">
        <Button variant="plain" disabled={!past} onClick={() => run(command("undo"))}>
          Undo
        </Button>
        <Button variant="plain" disabled={!future} onClick={() => run(command("redo"))}>
          Redo
        </Button>
        <Button variant="primary" onClick={() => set({ dialog: "export" })}>
          Export
        </Button>
      </div>
    </header>
  );
};

const BREAKS = new Set(["pen", "line", "text", "gradient", "hand"]);
export const ToolRail = () => {
  const tool = useStore((s) => s.tool),
    own = useStore((s) => s.style),
    doc = useStore((s) => s.doc),
    sel = useStore((s) => s.sel);
  const n = sel.length ? find(doc, sel[0]) : null,
    first = n && leaves(n).find(isStyled),
    st = first ? first.style : own;
  return (
    <div className="rail" role="toolbar" aria-label="Tools" aria-orientation="vertical">
      {TOOL_LIST.map((t) => (
        <IconButton
          key={t.tool}
          className={BREAKS.has(t.tool) ? "gap" : ""}
          label={`${t.label} (${t.key.toUpperCase()})`}
          pressed={tool === t.tool}
          onClick={() => setTool(t.tool)}
        >
          <Icon name={t.tool} />
        </IconButton>
      ))}
      <button
        type="button"
        className="rail-paint"
        title="Swap fill and stroke (Shift+X)"
        aria-label="Swap fill and stroke"
        onClick={swapPaints}
      >
        <Chip paint={st.stroke} ring />
        <Chip paint={st.fill} />
      </button>
    </div>
  );
};

export const StatusBar = () => {
  const tool = useStore((s) => s.tool),
    z = useStore((s) => s.view.z),
    snap = useStore((s) => s.snap),
    grid = useStore((s) => s.grid),
    scope = useStore((s) => (s.scope ? find(s.doc, s.scope)?.name : null));
  const pick = (id: string, label: string, on: boolean) => (
    <button type="button" aria-pressed={on} onClick={() => run(command(id))}>
      {label}
    </button>
  );
  return (
    <footer className="status">
      <span className="hint">
        {scope
          ? `Inside "${scope}". Press Escape to leave.`
          : TOOL_LIST.find((t) => t.tool === tool)!.hint}
      </span>
      {pick("snap", "Snap", snap)}
      {pick("grid", "Grid", grid)}
      <span className="zoom">
        <button type="button" aria-label="Zoom out" onClick={() => zoomAt(z / 1.4)}>
          −
        </button>
        <button type="button" title="Fit boards in window" onClick={zoomBoards}>
          {Math.round(z * 100)}%
        </button>
        <button type="button" aria-label="Zoom in" onClick={() => zoomAt(z * 1.4)}>
          +
        </button>
      </span>
    </footer>
  );
};

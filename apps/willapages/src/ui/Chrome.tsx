import { Button, IconButton } from "@willasuite/ui";
import { useEffect, useRef, useState } from "react";
import { pageLabel } from "../model/doc";
import { type Command, canRun, command, keyLabel, MENUS, run, TOOL_LIST } from "../state/commands";
import type { Tool } from "../state/store";
import { get, goToPage, set, setTool, toast, useStore, zoomTo, zoomToFit } from "../state/store";
import { Icon } from "./icons";
import { leaveBase, setLocal, useLocal } from "./local";
import { Mascot } from "./mascot";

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
    else if (by)
      items[at < 0 && by < 0 ? items.length - 1 : (at + by + items.length) % items.length]?.focus();
    else if (side) {
      const next = (open + side + MENUS.length) % MENUS.length;
      setOpen(next);
      bar.current!.querySelectorAll<HTMLButtonElement>("[aria-haspopup]")[next].focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <nav ref={bar} className="menus" aria-label="Menus" onKeyDown={key}>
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
        aria-label="About WillaPages"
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

const BREAKS = new Set<Tool>(["text", "rect", "table", "hand"]);
export const ToolRail = () => {
  const tool = useStore((s) => s.tool),
    pages = useLocal((s) => s.pages);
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
      <IconButton
        className="rail-end"
        label={pages ? "Hide the Pages panel" : "Show the Pages panel"}
        aria-expanded={pages}
        onClick={() => setLocal({ pages: !pages })}
      >
        <Icon name="pages" />
      </IconButton>
    </div>
  );
};

/** Says loudly that changes now go to every page that uses the base page. */
export const BaseBanner = () => {
  const doc = useStore((s) => s.doc),
    base = useStore((s) => s.base);
  const b = doc.bases.find((x) => x.id === base);
  if (!b) return null;
  const n = doc.pages.filter((p) => p.base === b.id).length;
  return (
    <div className="base-banner" role="status">
      <span>
        <b>Editing {b.name}.</b>{" "}
        {n
          ? `Changes show on ${n === 1 ? "the page that uses" : `all ${n} pages that use`} it.`
          : "No page uses it yet. Drag it onto a page in the Pages panel."}
      </span>
      <Button onClick={leaveBase}>Done</Button>
    </div>
  );
};

const PageField = () => {
  const doc = useStore((s) => s.doc),
    page = useStore((s) => s.page),
    base = useStore((s) => s.base),
    [draft, setDraft] = useState<string | null>(null);
  const at = doc.pages.findIndex((p) => p.id === page);
  if (base)
    return (
      <span className="page-nav">
        <button type="button" onClick={leaveBase}>
          Back to pages
        </button>
      </span>
    );
  const go = () => {
    if (draft?.trim()) {
      const t = draft.trim().toLowerCase();
      const hit =
        doc.pages.find((p) => pageLabel(doc, p.id).toLowerCase() === t) ?? doc.pages[Number(t) - 1];
      if (hit) goToPage(hit.id);
      else toast(`There is no page ${draft.trim()}.`, true);
    }
    setDraft(null);
  };
  return (
    <span className="page-nav">
      <button
        type="button"
        aria-label="Previous page"
        title="Previous page (Page Up)"
        disabled={at <= 0}
        onClick={() => run(command("previousPage"))}
      >
        <Icon name="back" />
      </button>
      <input
        id="page-field"
        type="text"
        aria-label="Page"
        title="Type a page number"
        value={draft ?? pageLabel(doc, page)}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={go}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            e.stopPropagation();
            setDraft("");
            const el = e.currentTarget;
            requestAnimationFrame(() => el.blur());
          }
        }}
      />
      <button
        type="button"
        aria-label="Next page"
        title="Next page (Page Down)"
        disabled={at < 0 || at >= doc.pages.length - 1}
        onClick={() => run(command("nextPage"))}
      >
        <Icon name="caret" />
      </button>
      <span className="note">
        {at + 1} of {doc.pages.length}
      </span>
    </span>
  );
};

export const StatusBar = () => {
  const tool = useStore((s) => s.tool),
    z = useStore((s) => s.view.z),
    snap = useStore((s) => s.snap),
    guides = useStore((s) => s.guides),
    grid = useStore((s) => s.baselineGrid),
    proof = useStore((s) => s.proof),
    print = useStore((s) => !!s.doc.setup.profile),
    threading = useStore((s) => !!s.threading),
    cropping = useStore((s) => !!s.cropping),
    text = useStore((s) => !!s.text);
  const errors = useLocal((s) => s.issues.filter((i) => i.level === "error").length),
    count = useLocal((s) => s.issues.length);
  const pick = (id: string, label: string, on: boolean) => (
    <button
      type="button"
      aria-pressed={on}
      title={`${command(id).label}${command(id).key ? ` (${keyLabel(command(id).key!)})` : ""}`}
      onClick={() => run(command(id))}
    >
      {label}
    </button>
  );
  return (
    <footer className="status">
      <PageField />
      <span className="hint">
        {threading
          ? "Click the frame where the text goes on, or drag to draw a new one. Escape cancels."
          : cropping
            ? "Drag the picture to move it in its frame. Escape finishes."
            : text
              ? "Type to add text. Escape selects the frame."
              : TOOL_LIST.find((t) => t.tool === tool)!.hint}
      </span>
      <button
        type="button"
        className={`checks ${errors ? "error" : count ? "warning" : "good"}`}
        title="Show what the checks found"
        onClick={() => setLocal({ tab: "checks" })}
      >
        <Icon name={errors ? "error" : count ? "warning" : "ok"} />
        {count ? `${count} to check` : "All good"}
      </button>
      {pick("snap", "Snap", snap)}
      {pick("baselineGrid", "Baseline", grid)}
      {pick("preview", "Preview", !guides)}
      {print && pick("proof", "Print colors", proof)}
      <span className="zoom">
        <button type="button" aria-label="Zoom out" onClick={() => zoomTo(get().view.z / 1.4)}>
          −
        </button>
        <button type="button" title="Fit pages in window" onClick={zoomToFit}>
          {Math.round(z * 100)}%
        </button>
        <button type="button" aria-label="Zoom in" onClick={() => zoomTo(get().view.z * 1.4)}>
          +
        </button>
      </span>
    </footer>
  );
};

import { Button, IconButton } from "@willasuite/ui";
import { useEffect, useRef, useState } from "react";
import {
  type Command,
  canRun,
  command,
  hintFor,
  keyLabel,
  MENUS,
  MODES,
  PANELS,
  pickTool,
  run,
  sign,
  TOOLS,
} from "../state/commands";
import { choosePicture, insertFiles } from "../state/files";
import { deletePages, duplicatePages, insertBlank, turnPages } from "../state/pages";
import { placeDate, placeTick, type TickKind } from "../state/signatures";
import { get, set, setMode, setTool, type Tool, toast, useStore } from "../state/store";
import { FULL, goTo, setZoom, step, zoomStep } from "../state/view";
import { Icon } from "./icons";
import { Mascot } from "./mascot";
import { Options } from "./Options";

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
      <span className="tick-mark">{checked ? "✓" : ""}</span>
      <span>{x.label}</span>
      <kbd>{x.key && keyLabel(x.key)}</kbd>
    </button>
  );
};
const Menus = () => {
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
    if (open === null || !el) return;
    const items = [...el.querySelectorAll<HTMLButtonElement>("[role=menu] button:not(:disabled)")],
      at = items.indexOf(document.activeElement as HTMLButtonElement);
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key],
      side = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (e.key === "Escape") setOpen(null);
    else if (by)
      items[at < 0 && by < 0 ? items.length - 1 : (at + by + items.length) % items.length]?.focus();
    else if (side) {
      const next = (open + side + MENUS.length) % MENUS.length;
      setOpen(next);
      el.querySelectorAll<HTMLButtonElement>("[aria-haspopup]")[next].focus();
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
  const name = useStore((s) => (s.doc.pages.length ? s.file.name : "")),
    dirty = useStore((s) => s.doc !== s.saved),
    past = useStore((s) => s.past.length > 0),
    future = useStore((s) => s.future.length > 0),
    locked = useStore((s) => !!s.doc.lock);
  return (
    <header className="topbar">
      <button
        type="button"
        className="brand"
        data-willa-hover=""
        aria-label="About WillaPDF"
        onClick={() => set({ dialog: "about" })}
      >
        <Mascot size={34} animated="hover" head />
      </button>
      <Menus />
      <h1>
        {locked && <Icon name="lock" />} {name}
        {dirty && name && <span className="dirty"> (not saved)</span>}
      </h1>
      {name && (
        <div className="row">
          <Button variant="plain" disabled={!past} onClick={() => run(command("undo"))}>
            Undo
          </Button>
          <Button variant="plain" disabled={!future} onClick={() => run(command("redo"))}>
            Redo
          </Button>
          <Button variant="primary" onClick={() => run(command("save"))}>
            Save
          </Button>
        </div>
      )}
    </header>
  );
};

const ToolButton = ({ t }: { t: Tool }) => {
  const on = useStore((s) => s.tool === t),
    info = TOOLS.find((x) => x.tool === t);
  if (!info) return null;
  return (
    <IconButton
      label={info.key ? `${info.label} (${info.key.toUpperCase()})` : info.label}
      pressed={on}
      onClick={() => pickTool(t)}
    >
      <Icon name={t} />
    </IconButton>
  );
};
const Act = ({
  icon,
  label,
  onClick,
  pressed,
  words,
}: {
  icon: string;
  label: string;
  onClick(): void;
  pressed?: boolean;
  words?: boolean;
}) =>
  words ? (
    <button type="button" className="act" aria-pressed={pressed} onClick={onClick}>
      <Icon name={icon} />
      {label}
    </button>
  ) : (
    <IconButton label={label} pressed={pressed} onClick={onClick}>
      <Icon name={icon} />
    </IconButton>
  );
const Gap = () => <span className="gap" />;
const SignTools = () => {
  const placing = useStore((s) => (s.tool === "place" ? s.placing : null));
  const label = placing && "label" in placing ? placing.label : null;
  const ticks: [TickKind, string][] = [
    ["tick", "Tick"],
    ["cross", "Cross"],
    ["dot", "Dot"],
  ];
  return (
    <>
      <ToolButton t="select" />
      <Gap />
      <span className="split">
        <Act
          words
          icon="signature"
          label="Signature"
          pressed={label === "Signature"}
          onClick={() => sign("signature")}
        />
        <button
          type="button"
          aria-label="Choose or make a signature"
          title="Choose or make a signature"
          onClick={() => set({ dialog: "signature" })}
        >
          <Icon name="down" />
        </button>
      </span>
      <span className="split">
        <Act
          words
          icon="initials"
          label="Initials"
          pressed={label === "Initials"}
          onClick={() => sign("initials")}
        />
        <button
          type="button"
          aria-label="Choose or make initials"
          title="Choose or make initials"
          onClick={() => set({ dialog: "initials" })}
        >
          <Icon name="down" />
        </button>
      </span>
      <Gap />
      {ticks.map(([kind, name]) => (
        <Act
          key={kind}
          icon={kind}
          label={name}
          pressed={label === name}
          onClick={() => placeTick(kind)}
        />
      ))}
      <Act
        icon="date"
        label="Today's date"
        pressed={placing?.kind === "date"}
        onClick={placeDate}
      />
      <IconButton label="Add text" pressed={false} onClick={() => setTool("text")}>
        <Icon name="text" />
      </IconButton>
      <Gap />
      <Act words icon="seal" label="Digital ID" onClick={() => set({ dialog: "seal" })} />
    </>
  );
};
const PageTools = () => (
  <>
    <Act icon="turnLeft" label="Turn left" onClick={() => turnPages(-90)} />
    <Act icon="turnRight" label="Turn right" onClick={() => turnPages(90)} />
    <Act icon="copy" label="Duplicate" onClick={() => duplicatePages()} />
    <Act icon="trash" label="Delete (Del)" onClick={() => deletePages()} />
    <Gap />
    <Act words icon="insert" label="Add files" onClick={() => void insertFiles()} />
    <Act words icon="blank" label="Blank page" onClick={insertBlank} />
    <Act words icon="extract" label="Export these" onClick={() => set({ dialog: "export" })} />
  </>
);
const MARKUP: (Tool | "-")[] = [
  "select",
  "-",
  "highlight",
  "underline",
  "strike",
  "note",
  "-",
  "ink",
  "rect",
  "ellipse",
  "line",
  "arrow",
  "stamp",
];
const EDIT: (Tool | "-")[] = ["content", "text"];
const FIELDS: Tool[] = ["field-text", "field-check", "field-choice"];
export const ModeBar = () => {
  const mode = useStore((s) => s.mode),
    readOnly = useStore((s) => s.readOnly);
  return (
    <div className={`modebar mode-${mode}`}>
      <div className="modes" role="tablist" aria-label="What you want to do">
        {MODES.map((m, i) => (
          <button
            key={m.mode}
            type="button"
            role="tab"
            aria-selected={mode === m.mode}
            title={`${m.label} (${keyLabel(`alt+${i + 1}`)})`}
            disabled={readOnly && m.mode !== "read"}
            onClick={() => setMode(m.mode)}
          >
            {m.label}
          </button>
        ))}
      </div>
      <div className="tools" role="toolbar" aria-label="Tools">
        {mode === "read" && (
          <>
            <ToolButton t="select" />
            <ToolButton t="hand" />
          </>
        )}
        {mode === "markup" &&
          MARKUP.map((t, i) => (t === "-" ? <Gap key={i} /> : <ToolButton key={t} t={t} />))}
        {mode === "edit" && (
          <>
            {EDIT.map((t) => t !== "-" && <ToolButton key={t} t={t} />)}
            <Act icon="picture" label="Add a picture (I)" onClick={() => void choosePicture()} />
            <ToolButton t="redact" />
            <Gap />
            {FIELDS.map((t) => (
              <ToolButton key={t} t={t} />
            ))}
          </>
        )}
        {mode === "sign" && <SignTools />}
        {mode === "pages" && <PageTools />}
      </div>
      <Options />
    </div>
  );
};

const PageField = () => {
  const pages = useStore((s) => s.doc.pages),
    page = useStore((s) => s.page),
    [draft, setDraft] = useState<string | null>(null);
  const at = pages.findIndex((p) => p.id === page);
  const go = () => {
    const n = Number(draft);
    if (draft?.trim()) {
      const hit = pages[n - 1];
      if (hit) goTo(hit.id);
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
        onClick={() => step(-1)}
      >
        <Icon name="back" />
      </button>
      <input
        type="text"
        inputMode="numeric"
        aria-label="Page"
        value={draft ?? String(at + 1)}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={go}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      <span>of {pages.length}</span>
      <button
        type="button"
        aria-label="Next page"
        title="Next page (Page Down)"
        disabled={at >= pages.length - 1}
        onClick={() => step(1)}
      >
        <Icon name="caret" />
      </button>
    </span>
  );
};
export const StatusBar = () => {
  const hint = useStore(hintFor),
    scale = useStore((s) => s.scale),
    zoom = useStore((s) => s.zoom),
    grid = useStore((s) => s.mode === "pages");
  return (
    <footer className="status">
      <PageField />
      <span className="hint">{hint}</span>
      {!grid && (
        <span className="zoom">
          <button type="button" aria-pressed={zoom === "width"} onClick={() => setZoom("width")}>
            Fit width
          </button>
          <button type="button" aria-pressed={zoom === "page"} onClick={() => setZoom("page")}>
            Fit page
          </button>
          <button type="button" aria-label="Zoom out" onClick={() => zoomStep(-1)}>
            −
          </button>
          <button type="button" title="Actual size" onClick={() => setZoom(1)}>
            {Math.round((scale / FULL) * 100)}%
          </button>
          <button type="button" aria-label="Zoom in" onClick={() => zoomStep(1)}>
            +
          </button>
        </span>
      )}
    </footer>
  );
};
export const PanelRail = () => {
  const panel = useStore((s) => s.panel);
  return (
    <div className="rail" role="toolbar" aria-label="Panels" aria-orientation="vertical">
      {PANELS.map((p) => (
        <IconButton
          key={p.panel}
          label={p.label}
          pressed={panel === p.panel}
          onClick={() => set({ panel: get().panel === p.panel ? null : p.panel })}
        >
          <Icon
            name={
              {
                pages: "pages",
                outline: "outline",
                comments: "note",
                search: "search",
                signatures: "seal",
              }[p.panel]
            }
          />
        </IconButton>
      ))}
    </div>
  );
};

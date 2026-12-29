import { Button, IconButton, useTheme } from "@willasuite/ui";
import { ArrowLeftRight, Minus, Plus, Redo2, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { dropFiles, openDialog, openFiles } from "../io/files";
import { decodeImage } from "../io/image";
import { guardClose, onFilesFromHub } from "../io/platform";
import { pasteCanvas, pasteInternal } from "../state/actions";
import {
  activate,
  dismissToast,
  fitView,
  isDirty,
  redo,
  session,
  set,
  undo,
  useEditor,
  useSession,
  zoomTo,
} from "../state/store";
import { handleKey, keyLabel, requestClose, requestQuit, savedTheme, themeEvent } from "./commands";
import { ColorWell } from "./controls";
import { Dialogs } from "./Dialogs";
import { Inspector } from "./Inspector";
import { HistoryPanel, LayersPanel } from "./LayersPanel";
import { MenuBar } from "./MenuBar";
import { TOOL_GROUPS } from "./tools";
import { Viewport } from "./Viewport";

function Tabs() {
  const sessions = useEditor((s) => s.sessions),
    id = useEditor((s) => s.activeId);
  return (
    <div className="tabs">
      {sessions.map((s) => (
        <div key={s.id} className={`tab ${s.id === id ? "is-active" : ""}`}>
          <button type="button" aria-current={s.id === id} onClick={() => activate(s.id)}>
            {s.name}
            {isDirty(s) && (
              <i title="Not saved">
                <span className="sr">, not saved</span>
              </i>
            )}
          </button>
          <button
            type="button"
            className="tab-close"
            aria-label={`Close ${s.name}`}
            onClick={() => requestClose(s.id)}
          >
            <X />
          </button>
        </div>
      ))}
    </div>
  );
}

function Dock() {
  const tool = useEditor((s) => s.tool),
    fg = useEditor((s) => s.fg),
    bg = useEditor((s) => s.bg);
  const filtering = useEditor((s) => s.dialog?.type === "filter"),
    zoom = useSession((s) => s.view.zoom) ?? 1,
    w = useSession((s) => s.state.width),
    h = useSession((s) => s.state.height);
  return (
    <footer className="dock">
      <span className="dock-info">
        {w} × {h} px
      </span>
      <div className="dock-tools" role="toolbar" aria-label="Tools">
        {TOOL_GROUPS.map((g) => (
          <div key={g[0].id} className="dock-group">
            {g.map((t) => (
              <IconButton
                key={t.id}
                label={`${t.label} (${t.key.toUpperCase()})`}
                pressed={tool === t.id}
                disabled={filtering}
                onClick={() => set({ tool: t.id })}
              >
                <t.icon />
              </IconButton>
            ))}
          </div>
        ))}
        <div className="dock-colors">
          <ColorWell
            className="well-back"
            label="Back color"
            value={bg}
            onChange={(c) => set({ bg: c })}
          />
          <ColorWell
            className="well-front"
            label="Front color"
            value={fg}
            onChange={(c) => set({ fg: c })}
          />
          <IconButton
            label="Swap colors (X)"
            className="swap"
            onClick={() => set({ fg: bg, bg: fg })}
          >
            <ArrowLeftRight />
          </IconButton>
        </div>
      </div>
      <div className="dock-zoom">
        <IconButton label="Zoom out" onClick={() => zoomTo(zoom / 1.5)}>
          <Minus />
        </IconButton>
        <button
          type="button"
          title="Fit on screen"
          aria-label={`Zoom ${Math.round(zoom * devicePixelRatio * 100)}%. Fit on screen`}
          onClick={() => fitView()}
        >
          {Math.round(zoom * devicePixelRatio * 100)}%
        </button>
        <IconButton label="Zoom in" onClick={() => zoomTo(zoom * 1.5)}>
          <Plus />
        </IconButton>
      </div>
    </footer>
  );
}

function Welcome() {
  return (
    <main className="welcome">
      <img
        src="/willa/willashop-animated.svg"
        width="220"
        height="220"
        alt="Willa, a golden retriever, holding a paintbrush"
      />
      <h1>Bring Willa a picture</h1>
      <p>Open a photo, drop one here or start from a blank image.</p>
      <div className="row">
        <Button variant="primary" onClick={() => void openDialog()}>
          Open a photo
        </Button>
        <Button onClick={() => set({ dialog: { type: "new" } })}>New image</Button>
      </div>
      <p className="note">Opens PNG, JPEG, WebP, TIFF, GIF, BMP, PSD and WillaShop projects.</p>
    </main>
  );
}

function Toasts() {
  const toasts = useEditor((s) => s.toasts),
    ref = useRef<HTMLDivElement>(null);
  // Showing the popover again lifts it above a dialog that opened in the meantime.
  useEffect(() => {
    ref.current?.hidePopover?.();
    ref.current?.showPopover?.();
  }, [toasts]);
  return (
    <div ref={ref} popover="manual" className="w-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="w-toast">
          <span>{t.text}</span>
          <button
            type="button"
            onClick={() => {
              dismissToast(t.id);
              t.action?.run();
            }}
          >
            {t.action?.label ?? "Dismiss"}
          </button>
        </div>
      ))}
    </div>
  );
}

export function App() {
  const open = useEditor((s) => s.activeId !== null),
    busy = useEditor((s) => s.busy),
    [theme, setTheme] = useState(savedTheme),
    [over, setOver] = useState(false);
  const past = useSession((s) => s.history.past.at(-1)?.label),
    future = useSession((s) => s.history.future[0]?.label);
  useTheme(theme);
  useEffect(() => {
    const changed = () => setTheme(savedTheme());
    const paste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement).closest?.("input, textarea, dialog") || !session()) return;
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      e.preventDefault();
      if (file)
        decodeImage(file)
          .then((c) => pasteCanvas(c))
          .catch(() => pasteInternal());
      else pasteInternal();
    };
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const dragover = (e: DragEvent) => {
      if (files(e)) {
        e.preventDefault();
        setOver(true);
      }
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (files(e)) {
        e.preventDefault();
        setOver(false);
        void dropFiles([...e.dataTransfer!.files]);
      }
    };
    // The web view's own menu offers page actions, such as Reload, that would lose work.
    const context = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest("input[type=text], textarea")) e.preventDefault();
    };
    const all = [
      [themeEvent, changed],
      ["keydown", handleKey],
      ["paste", paste],
      ["dragover", dragover],
      ["dragleave", leave],
      ["drop", drop],
      ["contextmenu", context],
    ] as [string, EventListener][];
    for (const [k, f] of all) addEventListener(k, f);
    let off: (() => void) | undefined,
      gone = false;
    guardClose(requestQuit)
      .then((f) => {
        if (gone) f();
        else off = f;
      })
      .catch(console.error);
    onFilesFromHub((f) => void openFiles(f)).catch(console.error);
    return () => {
      gone = true;
      off?.();
      for (const [k, f] of all) removeEventListener(k, f);
    };
  }, []);
  return (
    <div className={`app ${open ? "" : "is-empty"}`}>
      <header className="topbar">
        <img src="/willa/willashop-head.svg" width="28" height="28" alt="WillaShop" />
        <MenuBar />
        <Tabs />
        {open && (
          <div className="topbar-actions">
            <IconButton
              label={past ? `Undo ${past.toLowerCase()} (${keyLabel("mod+z")})` : "Nothing to undo"}
              disabled={!past}
              onClick={() => undo()}
            >
              <Undo2 />
            </IconButton>
            <IconButton
              label={
                future
                  ? `Redo ${future.toLowerCase()} (${keyLabel("mod+shift+z")})`
                  : "Nothing to redo"
              }
              disabled={!future}
              onClick={() => redo()}
            >
              <Redo2 />
            </IconButton>
            <Button variant="primary" onClick={() => set({ dialog: { type: "export" } })}>
              Export
            </Button>
          </div>
        )}
      </header>
      {open ? (
        <>
          <aside className="side">
            <LayersPanel />
            <HistoryPanel jump={(n) => (n < 0 ? undo(-n) : redo(n))} />
          </aside>
          <Viewport />
          <Inspector />
          <Dock />
        </>
      ) : (
        <Welcome />
      )}
      {over && <div className="drop-hint">Drop to {open ? "add as a layer" : "open"}</div>}
      {busy && (
        <div className="busy" role="status">
          {busy}
        </div>
      )}
      <Dialogs />
      <Toasts />
    </div>
  );
}

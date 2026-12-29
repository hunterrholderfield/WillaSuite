import { getCurrentWindow } from "@tauri-apps/api/window";
import { useToast } from "@willasuite/ui";
import { useEffect, useState } from "react";
import { desktop, onFilesOpened } from "../engine/files";
import {
  alignToPlayhead,
  copy,
  deleteKeys,
  deleteLayers,
  duplicate,
  groupIntoScene,
  jumpToKey,
  nudgeOrder,
  paste,
  setRange,
  splitLayers,
  writeProp,
} from "../state/actions";
import {
  importMedia,
  okToLeave,
  openPaths,
  openProject,
  saveProject,
  startRecovery,
} from "../state/document";
import { stop, togglePlay } from "../state/playback";
import {
  activeScene,
  edit,
  get,
  notify,
  redo,
  select,
  set,
  setFrame,
  undo,
  useStore,
} from "../state/store";
import { Menu, startDrag } from "./controls";
import { Dialogs } from "./Dialogs";
import { Inspector } from "./Inspector";
import { Library } from "./Library";
import { Stage, TOOL_KEYS } from "./Stage";
import { Lower } from "./Timeline";
import { AppWilla } from "./Willa";

type Recovery = Awaited<ReturnType<typeof startRecovery>>;
const THEME = "willaeffects-theme";

export function App() {
  const [recovery, setRecovery] = useState<Recovery>(null);
  const [height, setHeight] = useState(300);
  const [theme, setTheme] = useState(() => localStorage.getItem(THEME) ?? "dark");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME, theme);
  }, [theme]);
  useEffect(() => {
    void startRecovery().then((found) => {
      setRecovery(found);
      return onFilesOpened(async (paths) => {
        await openPaths(paths);
        if (found)
          notify("You have unsaved work from last time. File, New project brings it back.");
      });
    });
  }, []);
  useEffect(() => {
    // Saving works from inside text fields too, which keep other keys to themselves.
    const save = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "s") return;
      e.preventDefault();
      e.stopPropagation();
      if (!document.querySelector("dialog[open]")) void saveProject(e.shiftKey);
    };
    window.addEventListener("keydown", save, true);
    window.addEventListener("keydown", shortcuts);
    return () => {
      window.removeEventListener("keydown", save, true);
      window.removeEventListener("keydown", shortcuts);
    };
  }, []);
  useEffect(() => {
    if (desktop) {
      const off = getCurrentWindow().onCloseRequested(async (e) => {
        if (!(await okToLeave())) e.preventDefault();
      });
      return () => {
        void off.then((f) => f());
      };
    }
    const warn = (e: BeforeUnloadEvent) => {
      if (get().project !== get().saved) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  return (
    <div className="app" style={{ "--lower": `${height}px` } as React.CSSProperties}>
      <Top theme={theme} setTheme={setTheme} />
      <main>
        <Library />
        <Stage />
        <Inspector />
      </main>
      {/* biome-ignore lint/a11y/useSemanticElements: An hr cannot be dragged or focused. */}
      <div
        className="splitter"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Timeline height"
        aria-valuenow={height}
        tabIndex={0}
        onKeyDown={(e) => {
          const d = e.key === "ArrowUp" ? 20 : e.key === "ArrowDown" ? -20 : 0;
          if (d) {
            e.stopPropagation();
            setHeight(Math.max(140, Math.min(window.innerHeight - 260, height + d)));
          }
        }}
        onPointerDown={(e) =>
          startDrag(e, (_e, _dx, dy) =>
            setHeight(Math.max(140, Math.min(window.innerHeight - 260, height - dy))),
          )
        }
      />
      <Lower />
      <Dialogs recovery={recovery} onRecovered={() => setRecovery(null)} />
      <Notices />
    </div>
  );
}

/** Shows messages from the store with the suite's shared toasts. */
function Notices() {
  const notice = useStore((s) => s.notice);
  const show = useToast();
  useEffect(() => {
    if (notice) show(notice.text, notice.bad ? "error" : "info");
  }, [notice, show]);
  return null;
}

function Top({ theme, setTheme }: { theme: string; setTheme: (t: string) => void }) {
  const name = useStore((s) => s.project.name);
  const dirty = useStore((s) => s.project !== s.saved);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  return (
    <header className="top">
      <AppWilla size={30} />
      <Menu
        label="File"
        items={[
          { label: "New project", keys: "Ctrl N", run: () => set({ dialog: "welcome" }) },
          { label: "Open", keys: "Ctrl O", run: () => void openProject() },
          null,
          { label: "Save", keys: "Ctrl S", run: () => void saveProject() },
          { label: "Save as", keys: "Ctrl Shift S", run: () => void saveProject(true) },
          null,
          { label: "Import files", keys: "Ctrl I", run: () => void importMedia() },
          { label: "Export", keys: "Ctrl M", run: () => set({ dialog: "export" }) },
        ]}
      />
      <Menu
        label="Edit"
        items={[
          { label: "Undo", keys: "Ctrl Z", run: undo, disabled: !canUndo },
          { label: "Redo", keys: "Ctrl Shift Z", run: redo, disabled: !canRedo },
          null,
          { label: "Copy", keys: "Ctrl C", run: copy },
          { label: "Paste", keys: "Ctrl V", run: paste },
          { label: "Duplicate", keys: "Ctrl D", run: duplicate },
          { label: "Select all layers", keys: "Ctrl A", run: selectAll },
        ]}
      />
      <Menu
        label="Scene"
        items={[
          { label: "Scene settings", keys: "Ctrl K", run: () => set({ dialog: "scene" }) },
          { label: "Group layers into a scene", keys: "Ctrl G", run: groupIntoScene },
          null,
          { label: "Loop start at playhead", keys: "B", run: () => setRange("start") },
          { label: "Loop end at playhead", keys: "N", run: () => setRange("end") },
          {
            label: "Loop the whole scene",
            run: () =>
              edit((_p, s) => {
                s.range = [0, s.duration];
              }),
          },
        ]}
      />
      <Menu
        label="View"
        items={[
          { label: "Dark", checked: theme === "dark", run: () => setTheme("dark") },
          { label: "Light", checked: theme === "light", run: () => setTheme("light") },
        ]}
      />
      <Menu
        label="Help"
        items={[
          { label: "Shortcuts and expressions", keys: "F1", run: () => set({ dialog: "help" }) },
        ]}
      />
      <h1>
        {name}
        {dirty && (
          <span title="Unsaved changes">
            {" "}
            •<span className="sr">unsaved changes</span>
          </span>
        )}
      </h1>
      <button type="button" className="export" onClick={() => set({ dialog: "export" })}>
        Export
      </button>
    </header>
  );
}

const selectAll = () =>
  select(
    activeScene(get().project)
      .layers.filter((l) => !l.locked)
      .map((l) => l.id),
  );

function nudge(dx: number, dy: number) {
  const { selection, frame } = get();
  edit((_p, s) => {
    for (const l of s.layers) {
      if (!selection.includes(l.id) || l.locked || !l.props.position) continue;
      const p = l.props.position;
      const at = p.keys.length
        ? (p.keys.findLast((k) => k.t <= frame - l.start) ?? p.keys[0]).v
        : p.value;
      writeProp(l, "position", [(at as number[])[0] + dx, (at as number[])[1] + dy], frame);
    }
  }, "nudge");
}

function shortcuts(e: KeyboardEvent) {
  if (document.querySelector("dialog[open]")) return;
  const el = e.target as HTMLElement;
  if (el.closest?.("input:not([type=range],[type=checkbox],[type=color]), textarea, select"))
    return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  const s = get();
  const did = (fn: () => unknown) => {
    e.preventDefault();
    void fn();
  };
  if (key === "f1") return did(() => set({ dialog: "help" }));
  if (mod) {
    switch (key) {
      case "z":
        return did(e.shiftKey ? redo : undo);
      case "y":
        return did(redo);
      case "o":
        return did(openProject);
      case "n":
        return did(() => set({ dialog: "welcome" }));
      case "i":
        return did(importMedia);
      case "m":
        return did(() => set({ dialog: "export" }));
      case "k":
        return did(() => set({ dialog: "scene" }));
      case "c":
        return did(copy);
      case "v":
        return did(paste);
      case "a":
        return did(selectAll);
      case "d":
        return did(e.shiftKey ? splitLayers : duplicate);
      case "g":
        return did(groupIntoScene);
      case "[":
        return did(() => nudgeOrder(1));
      case "]":
        return did(() => nudgeOrder(-1));
      case "arrowleft":
        return did(() => nudge(e.shiftKey ? -10 : -1, 0));
      case "arrowright":
        return did(() => nudge(e.shiftKey ? 10 : 1, 0));
      case "arrowup":
        return did(() => nudge(0, e.shiftKey ? -10 : -1));
      case "arrowdown":
        return did(() => nudge(0, e.shiftKey ? 10 : 1));
    }
    return;
  }
  const scene = activeScene(s.project);
  if (e.code === "BracketLeft") return did(() => alignToPlayhead("in", e.altKey));
  if (e.code === "BracketRight") return did(() => alignToPlayhead("out", e.altKey));
  if (e.altKey) return;
  switch (key) {
    // A focused button keeps Space for itself only when it was reached with the keyboard.
    case " ":
      if (el.matches?.("button:focus-visible, [type=checkbox]")) return;
      return did(togglePlay);
    case "arrowleft":
      stop();
      return did(() => setFrame(s.frame - (e.shiftKey ? 10 : 1)));
    case "arrowright":
      stop();
      return did(() => setFrame(s.frame + (e.shiftKey ? 10 : 1)));
    case "home":
      stop();
      return did(() => setFrame(scene.range[0]));
    case "end":
      stop();
      return did(() => setFrame(scene.range[1] - 1));
    case "j":
      return did(() => jumpToKey(-1));
    case "k":
      return did(() => jumpToKey(1));
    case "b":
      return did(() => setRange("start"));
    case "n":
      return did(() => setRange("end"));
    case "delete":
    case "backspace":
      return did(() => (s.keys.length ? deleteKeys(s.keys) : deleteLayers()));
    case "escape":
      return did(() => {
        if (s.tool !== "select") set({ tool: "select" });
        else select([]);
      });
  }
  if (TOOL_KEYS[key]) did(() => set({ tool: TOOL_KEYS[key] }));
}

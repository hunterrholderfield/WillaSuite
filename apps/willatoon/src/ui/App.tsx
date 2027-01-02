import { getCurrentWindow } from "@tauri-apps/api/window";
import { useToast } from "@willasuite/ui";
import { useEffect, useState } from "react";
import { desktop, onFilesOpened } from "../engine/files";
import {
  addCamera,
  addLayer,
  arrange,
  bake,
  changeHold,
  clearFromHere,
  copy,
  currentCell,
  cycleCells,
  duplicateLayer,
  duplicateShapes,
  keyHere,
  moveCells,
  newDrawing,
  nudgeChosen,
  onPaper,
  paste,
  remove,
  removeRow,
  reverseCells,
  setBrush,
  setOnion,
  setRange,
  setTween,
} from "../state/actions";
import {
  importMedia,
  okToLeave,
  openPaths,
  openProject,
  saveProject,
  startRecovery,
} from "../state/document";
import { goTo, jump, loopOf, togglePlay } from "../state/playback";
import { get, notify, redo, set, setPrefs, setTool, undo, useStore } from "../state/store";
import { IconButton, Menu, startDrag } from "./controls";
import { Dialogs } from "./Dialogs";
import { Inspector } from "./Inspector";
import { Stage, TOOLS } from "./Stage";
import { Timeline } from "./Timeline";
import { fit, space } from "./view";
import { AppWilla } from "./Willa";

type Recovery = Awaited<ReturnType<typeof startRecovery>>;
const THEME = "willatoon-theme";

export function App() {
  const [recovery, setRecovery] = useState<Recovery>(null);
  const [height, setHeight] = useState(280);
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
    window.addEventListener("keyup", releaseSpace);
    return () => {
      window.removeEventListener("keydown", save, true);
      window.removeEventListener("keydown", shortcuts);
      window.removeEventListener("keyup", releaseSpace);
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
        <Toolbar />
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
      <Timeline />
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
  const shapes = useStore((s) => s.shapes.length > 0);
  const onion = useStore((s) => s.onion.on);
  return (
    <header className="top">
      <AppWilla size={30} />
      <Menu
        label="File"
        items={[
          { label: "New", keys: "Ctrl N", run: () => set({ dialog: "welcome" }) },
          { label: "Open", keys: "Ctrl O", run: () => void openProject() },
          null,
          { label: "Save", keys: "Ctrl S", run: () => void saveProject() },
          { label: "Save as", keys: "Ctrl Shift S", run: () => void saveProject(true) },
          null,
          { label: "Import pictures or sound", keys: "Ctrl I", run: () => void importMedia() },
          { label: "Export", keys: "Ctrl E", run: () => set({ dialog: "export" }) },
          null,
          { label: "Animation settings", keys: "Ctrl K", run: () => set({ dialog: "settings" }) },
        ]}
      />
      <Menu
        label="Edit"
        items={[
          { label: "Undo", keys: "Ctrl Z", run: undo, disabled: !canUndo },
          { label: "Redo", keys: "Ctrl Shift Z", run: redo, disabled: !canRedo },
          null,
          { label: "Cut", keys: "Ctrl X", run: () => copy(true) },
          { label: "Copy", keys: "Ctrl C", run: () => copy() },
          { label: "Paste", keys: "Ctrl V", run: () => paste() },
          { label: "Paste linked drawings", keys: "Ctrl Shift V", run: () => paste(true) },
          { label: "Delete", keys: "Del", run: remove },
          null,
          { label: "Select everything in the drawing", keys: "Ctrl A", run: selectAll },
          { label: "Bring to front", run: () => arrange("front"), disabled: !shapes },
          { label: "Send to back", run: () => arrange("back"), disabled: !shapes },
        ]}
      />
      <Menu
        label="Drawing"
        items={[
          { label: "New drawing", keys: "N", run: () => newDrawing("blank") },
          { label: "New drawing from a copy", keys: "D", run: () => newDrawing("copy") },
          { label: "Show this drawing again", keys: "Shift D", run: () => newDrawing("link") },
          { label: "Show nothing from here", keys: "X", run: clearFromHere },
          null,
          { label: "Add a key", keys: "K", run: keyHere },
          { label: "In-between on or off", keys: "T", run: toggleTween },
          { label: "Make in-betweens into drawings", run: bake },
          null,
          { label: "Move earlier", keys: "Alt ←", run: () => moveCells(-1) },
          { label: "Move later", keys: "Alt →", run: () => moveCells(1) },
          { label: "Reverse selected drawings", run: reverseCells },
          { label: "Repeat to the end", run: cycleCells },
        ]}
      />
      <Menu
        label="Layer"
        items={[
          { label: "Add layer", keys: "Ctrl L", run: () => addLayer() },
          { label: "Duplicate layer", run: () => duplicateLayer(get().active) },
          { label: "Delete layer", run: () => removeRow(get().active) },
          null,
          { label: "Add camera", run: addCamera },
          null,
          { label: "Loop starts here", run: () => loopFrom("start") },
          { label: "Loop ends here", run: () => loopFrom("end") },
          { label: "Loop everything", run: () => setRange(null) },
        ]}
      />
      <Menu
        label="View"
        items={[
          { label: "Fit the stage", keys: "0", run: fit },
          { label: "Onion skin", keys: "O", checked: onion, run: () => setOnion({ on: !onion }) },
          null,
          { label: "Dark", checked: theme === "dark", run: () => setTheme("dark") },
          { label: "Light", checked: theme === "light", run: () => setTheme("light") },
        ]}
      />
      <Menu
        label="Help"
        items={[{ label: "Shortcuts", keys: "F1", run: () => set({ dialog: "help" }) }]}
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

function Toolbar() {
  const tool = useStore((s) => s.tool);
  return (
    <div className="tools" role="toolbar" aria-label="Tools" aria-orientation="vertical">
      {TOOLS.map(([id, label, key, icon]) => (
        <IconButton
          key={id}
          icon={icon}
          label={label}
          keys={key}
          on={tool === id}
          onClick={() => setTool(id)}
        />
      ))}
    </div>
  );
}

const selectAll = () =>
  set({ tool: "select", shapes: onPaper().drawing?.shapes.map((s) => s.id) ?? [] });
const toggleTween = () => setTween(currentCell()?.tween ? null : {});
const loopFrom = (side: "start" | "end") => {
  const { project, frame } = get();
  const [from, to] = loopOf(project);
  setRange(
    side === "start" ? [frame, Math.max(to, frame + 1)] : [Math.min(from, frame), frame + 1],
  );
};
function stepLayer(by: number) {
  const { project, active } = get();
  const rows = [...(project.camera ? [project.camera] : []), ...project.layers, ...project.sounds];
  const next = rows[rows.findIndex((r) => r.id === active) + by];
  if (next) set({ active: next.id, cells: [], shapes: [] });
}
function resize(dir: 1 | -1) {
  const s = get();
  const step = (v: number) =>
    Math.min(400, Math.max(1, Math.round(v + dir * Math.max(1, v * 0.15))));
  if (s.tool === "eraser") setPrefs({ eraser: step(s.eraser) });
  else if (s.tool === "bend") setPrefs({ bend: step(s.bend) });
  else if (s.tool === "brush") setBrush({ size: step(s.brush.size) });
  else setPrefs({ lineSize: step(s.lineSize) });
}

function releaseSpace(e: KeyboardEvent) {
  if (e.key !== " " || !space.held) return;
  e.preventDefault();
  space.held = false;
  if (!space.used) togglePlay();
}

function shortcuts(e: KeyboardEvent) {
  if (document.querySelector("dialog[open]")) return;
  const el = e.target as HTMLElement;
  if (el.closest?.("input:not([type=range],[type=checkbox],[type=color]), textarea, select"))
    return;
  const key = e.key.toLowerCase();
  const s = get();
  const did = (fn: () => unknown) => {
    e.preventDefault();
    void fn();
  };
  if (key === "f1") return did(() => set({ dialog: "help" }));
  if (e.ctrlKey || e.metaKey) {
    const run: Record<string, () => unknown> = {
      z: e.shiftKey ? redo : undo,
      y: redo,
      o: openProject,
      n: () => set({ dialog: "welcome" }),
      i: importMedia,
      e: () => set({ dialog: "export" }),
      k: () => set({ dialog: "settings" }),
      l: () => addLayer(),
      c: () => copy(),
      x: () => copy(true),
      v: () => paste(e.shiftKey),
      a: selectAll,
      d: () => (s.shapes.length ? duplicateShapes() : newDrawing("copy")),
    };
    if (run[key]) did(run[key]);
    return;
  }
  const arrow = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[
    key
  ];
  if (arrow) {
    const [dx, dy] = arrow;
    if (e.altKey) return did(() => dx && moveCells(dx as 1 | -1));
    const far = e.shiftKey ? 10 : 1;
    if (s.shapes.length) return did(() => nudgeChosen(dx * far, dy * far));
    return did(() => (dx ? goTo(s.frame + dx * far, true) : stepLayer(dy)));
  }
  if (e.altKey) return;
  const run: Record<string, () => unknown> = {
    home: () => goTo(loopOf(s.project)[0]),
    end: () => goTo(loopOf(s.project)[1] - 1),
    ",": () => jump(-1),
    ".": () => jump(1),
    n: () => newDrawing("blank"),
    d: () => newDrawing(e.shiftKey ? "link" : "copy"),
    x: clearFromHere,
    "-": () => changeHold(-1),
    "+": () => changeHold(1),
    "=": () => changeHold(1),
    k: keyHere,
    t: toggleTween,
    o: () => setOnion({ on: !s.onion.on }),
    "[": () => resize(-1),
    "]": () => resize(1),
    "0": fit,
    delete: remove,
    backspace: remove,
    escape: () => set(s.shapes.length ? { shapes: [] } : { cells: [] }),
  };
  // A focused button keeps Space for itself only when it was reached with the keyboard.
  if (key === " ") {
    if (el.matches?.("button:focus-visible, [type=checkbox]")) return;
    e.preventDefault();
    if (!e.repeat) Object.assign(space, { held: true, used: false });
    return;
  }
  const tool = TOOLS.find(([, , k]) => k.toLowerCase() === key);
  if (run[key]) did(run[key]);
  else if (tool && !e.shiftKey) did(() => setTool(tool[0]));
}

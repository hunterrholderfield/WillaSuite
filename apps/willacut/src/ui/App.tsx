import "./app.css";
import "./panels.css";
import "./timeline.css";
import "./viewer.css";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Willa } from "@willasuite/mascot";
import { useToast } from "@willasuite/ui";
import { useEffect, useState } from "react";
import { desktop, onFilesDropped, onFilesOpened } from "../engine/files";
import {
  addAdjustment,
  addMarker,
  addTrack,
  clearMarks,
  copyEffects,
  copySelected,
  cutSelected,
  duplicateSelected,
  duplicateSequence,
  importFiles,
  newSequence,
  paste,
  pasteEffects,
  removeRange,
  removeSelected,
  removeSequence,
  selectAll,
  splitAtPlayhead,
  toggleEnabled,
} from "../state/actions";
import {
  okToLeave,
  openPaths,
  openProject,
  receive,
  saveProject,
  startRecovery,
  watchFonts,
} from "../state/document";
import { dropFilesAt, hoverFiles } from "../state/drag";
import { get, notify, redo, set, undo, useStore } from "../state/store";
import { Menu, startDrag } from "./controls";
import { Dialogs, type Rescue } from "./Dialogs";
import { Inspector } from "./Inspector";
import { Library } from "./Library";
import { chooseMedia } from "./library/MediaPanel";
import { listenForShortcuts } from "./shortcuts";
import { Timeline } from "./Timeline";
import { zoomBy, zoomToFit } from "./timeline/view";
import { Viewer } from "./Viewer";

const THEME = "willacut-theme";
const HEIGHT = "willacut-timeline";
const clampHeight = (h: number) => Math.max(200, Math.min(window.innerHeight - 330, h));

// These last as long as the window, so they start once and outside React.
let started: Promise<Rescue | null> | undefined;
function start() {
  started ??= (async () => {
    watchFonts();
    void onFilesDropped(
      (files, x, y) =>
        receive(files, async (rest) => {
          if (!(await dropFilesAt(rest, x, y))) await importFiles(rest);
        }),
      hoverFiles,
    );
    const rescue = await startRecovery();
    void onFilesOpened(async (paths) => {
      await openPaths(paths);
      if (rescue) notify("You have unsaved work from last time. File, New project brings it back.");
    });
    return rescue;
  })();
  return started;
}

export function App() {
  const [rescue, setRescue] = useState<Rescue | null>(null);
  const [height, setHeight] = useState(() =>
    clampHeight(Number(localStorage.getItem(HEIGHT)) || 340),
  );
  const [theme, setTheme] = useState(() => localStorage.getItem(THEME) ?? "dark");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME, theme);
  }, [theme]);
  useEffect(() => localStorage.setItem(HEIGHT, String(height)), [height]);
  useEffect(() => {
    void start().then(setRescue);
    const fit = () => setHeight(clampHeight);
    window.addEventListener("resize", fit);
    const stop = listenForShortcuts();
    return () => {
      stop();
      window.removeEventListener("resize", fit);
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
        <Viewer />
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
          if (!d) return;
          e.preventDefault();
          e.stopPropagation();
          setHeight(clampHeight(height + d));
        }}
        onPointerDown={(e) => startDrag(e, (_e, _dx, dy) => setHeight(clampHeight(height - dy)))}
      />
      <Timeline />
      <Dialogs rescue={rescue} onRescued={() => setRescue(null)} />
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
  const chosen = useStore((s) => s.selection.length > 0);
  const sequences = useStore((s) => s.project.sequences.length);
  const active = useStore((s) => s.project.activeSequenceId);
  const safeAreas = useStore((s) => s.safeAreas);
  const missing = useStore((s) => s.offline.length);
  return (
    <header className="top">
      <Willa variant="willacut" size={30} crop="head" badge />
      <Menu
        label="File"
        items={[
          { label: "New project", keys: "Ctrl N", run: () => set({ dialog: "welcome" }) },
          { label: "Open", keys: "Ctrl O", run: () => void openProject() },
          null,
          { label: "Save", keys: "Ctrl S", run: () => void saveProject() },
          { label: "Save as", keys: "Ctrl Shift S", run: () => void saveProject(true) },
          null,
          { label: "Import files", keys: "Ctrl I", run: () => void chooseMedia() },
          {
            label: "Find missing files",
            disabled: !missing,
            run: () => set({ dialog: "relink" }),
          },
          { label: "Export", keys: "Ctrl E", run: () => set({ dialog: "export" }) },
        ]}
      />
      <Menu
        label="Edit"
        items={[
          { label: "Undo", keys: "Ctrl Z", run: undo, disabled: !canUndo },
          { label: "Redo", keys: "Ctrl Shift Z", run: redo, disabled: !canRedo },
          null,
          { label: "Cut", keys: "Ctrl X", run: cutSelected, disabled: !chosen },
          { label: "Copy", keys: "Ctrl C", run: copySelected, disabled: !chosen },
          { label: "Paste", keys: "Ctrl V", run: () => paste() },
          { label: "Paste and push along", keys: "Ctrl Shift V", run: () => paste("insert") },
          { label: "Duplicate", keys: "Ctrl D", run: duplicateSelected, disabled: !chosen },
          { label: "Select all", keys: "Ctrl A", run: selectAll },
          null,
          { label: "Copy effects", keys: "Ctrl Alt C", run: copyEffects, disabled: !chosen },
          { label: "Paste effects", keys: "Ctrl Alt V", run: pasteEffects, disabled: !chosen },
        ]}
      />
      <Menu
        label="Clip"
        items={[
          { label: "Cut at playhead", keys: "Ctrl K", run: () => splitAtPlayhead() },
          {
            label: "Cut all tracks at playhead",
            keys: "Ctrl Shift K",
            run: () => splitAtPlayhead(true),
          },
          {
            label: "Speed",
            keys: "Ctrl R",
            run: () => set({ dialog: "speed" }),
            disabled: !chosen,
          },
          { label: "Turn on or off", keys: "E", run: toggleEnabled, disabled: !chosen },
          null,
          { label: "Remove", keys: "Delete", run: () => removeSelected(false), disabled: !chosen },
          {
            label: "Remove and close gap",
            keys: "Shift Delete",
            run: () => removeSelected(true),
            disabled: !chosen,
          },
        ]}
      />
      <Menu
        label="Sequence"
        items={[
          { label: "Sequence settings", run: () => set({ dialog: "sequence" }) },
          { label: "New sequence", run: newSequence },
          { label: "Duplicate sequence", run: () => duplicateSequence(active) },
          {
            label: "Remove sequence",
            run: () => removeSequence(active),
            disabled: sequences < 2,
          },
          null,
          { label: "Add video track", run: () => addTrack("video") },
          { label: "Add audio track", run: () => addTrack("audio") },
          { label: "Add adjustment layer", run: addAdjustment },
          { label: "Add marker", keys: "M", run: () => addMarker() },
          null,
          { label: "Clear marks", keys: "X", run: clearMarks },
          { label: "Remove marked range", run: () => removeRange(false) },
          { label: "Remove marked range and close gap", run: () => removeRange(true) },
        ]}
      />
      <Menu
        label="View"
        items={[
          { label: "Fit timeline", keys: "\\", run: zoomToFit },
          { label: "Zoom timeline in", keys: "=", run: () => zoomBy(1.5) },
          { label: "Zoom timeline out", keys: "-", run: () => zoomBy(1 / 1.5) },
          {
            label: "Safe areas",
            checked: safeAreas,
            run: () => set({ safeAreas: !safeAreas }),
          },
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

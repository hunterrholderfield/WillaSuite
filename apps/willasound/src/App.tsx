import { useTheme, useToast } from "@willasuite/ui";
import { useEffect, useState } from "react";
import { startDesktop } from "./desktop";
import { startRecovery } from "./io/recovery";
import { canRun, matchKey } from "./state/commands";
import { dropFiles } from "./state/session";
import { cancelGesture, connectToast, get, set, useStore } from "./state/store";
import { Dialogs } from "./ui/Dialogs";
import { Inspector } from "./ui/Inspector";
import { Library } from "./ui/Library";
import { MixerView } from "./ui/mix/MixerView";
import { TimelineView } from "./ui/mix/TimelineView";
import { TopBar } from "./ui/TopBar";
import { Transport } from "./ui/Transport";
import { WaveView } from "./ui/wave/WaveView";

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  !!t.closest("input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, select");
const REPEATS = new Set(["undo", "redo", "zoomIn", "zoomOut"]);

const onKey = (e: KeyboardEvent) => {
  const s = get();
  if (e.defaultPrevented || s.dialog || typing(e.target)) return;
  // Open menus and pop-ups use the keys themselves.
  if (e.target instanceof HTMLElement && e.target.closest("[role=menu], [role=dialog]")) return;
  if (e.key === "Escape") {
    if (s.gesture) cancelGesture();
    return;
  }
  const x = matchKey(e);
  if (!x || (e.repeat && !REPEATS.has(x.id))) return;
  // Enter still presses the focused button.
  if (x.key === "enter" && (e.target as HTMLElement).closest("button")) return;
  // Also when the command is off, so the browser does not do something else with the key.
  e.preventDefault();
  if (canRun(x)) x.run();
};

export const App = () => {
  const theme = useStore((s) => s.theme),
    view = useStore((s) => s.view),
    show = useToast(),
    [over, setOver] = useState(false);
  useTheme(theme);
  useEffect(() => connectToast((text, bad) => show(text, bad ? "error" : "info")), [show]);
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    const stops = [startRecovery(), startDesktop()];
    return () => {
      window.removeEventListener("keydown", onKey);
      for (const stop of stops) stop();
    };
  }, []);
  const hasFiles = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dropping is a shortcut for Import in the menu.
    <div
      className={over ? "app dropping" : "app"}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDropCapture={() => setOver(false)}
      onDrop={(e) => {
        if (e.defaultPrevented || !hasFiles(e)) return;
        e.preventDefault();
        void dropFiles(
          [...e.dataTransfer.files],
          get().view === "wave" ? null : { track: null, at: get().mixCursor },
        );
      }}
    >
      <TopBar />
      <Library />
      <main>
        {view === "wave" ? (
          <WaveView />
        ) : view === "mixer" ? (
          <MixerView />
        ) : (
          <TimelineView
            onDropFiles={(files, track, at) => {
              set({ mixCursor: Math.round(at) });
              void dropFiles(files, { track, at });
            }}
          />
        )}
      </main>
      <Inspector />
      <Transport />
      <Dialogs />
    </div>
  );
};

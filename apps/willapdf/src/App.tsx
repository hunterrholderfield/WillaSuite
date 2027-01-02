import { useTheme, useToast } from "@willasuite/ui";
import { useEffect, useState } from "react";
import { startDesktop } from "./desktop";
import { apply, invert, pageToView } from "./model/geometry";
import { canMove, moveMark } from "./model/marks";
import type { Mark } from "./model/types";
import { loadTextFaces } from "./pdf/fontFiles";
import { matchKey, run, stepBack } from "./state/commands";
import { startRecovery } from "./state/recovery";
import { changeMark, connectToast, findMark, get, set, useStore } from "./state/store";
import { ModeBar, PanelRail, StatusBar, TopBar } from "./ui/Chrome";
import { Dialogs } from "./ui/Dialogs";
import { PageList } from "./ui/PageList";
import { SidePanel } from "./ui/Panels";
import { Start } from "./ui/Start";
import { Viewer } from "./view/Viewer";

const inField = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  !!t.closest(
    "input:not([type=range], [type=checkbox], [type=radio], [type=color]), textarea, select",
  );
const REPEATS = new Set(["undo", "redo", "zoomIn", "zoomOut", "previousPage", "nextPage"]);

const nudge = (e: KeyboardEvent): boolean => {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
    e.key
  ];
  const hit = findMark(get().sel);
  if (!step || !hit || !canMove(hit.mark) || e.ctrlKey || e.metaKey || e.altKey) return false;
  // One point on the page, whichever way the page is turned.
  const back = invert(pageToView(hit.page.view, hit.page.turn, 1)),
    by = e.shiftKey ? 10 : 1;
  const [a, b] = [apply(back, [0, 0]), apply(back, [step[0] * by, step[1] * by])];
  changeMark<Mark>(
    hit.mark.id,
    moveMark(hit.mark, b[0] - a[0], b[1] - a[1]),
    `nudge-${hit.mark.id}`,
  );
  return true;
};
const onKey = (e: KeyboardEvent) => {
  if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
  const x = matchKey(e);
  if (inField(e.target)) {
    // Saving works from anywhere. Leaving the field first writes down what was typed.
    if (e.key === "Escape") (e.target as HTMLElement).blur();
    else if (x && ["save", "saveAs", "open", "print", "find"].includes(x.id)) {
      (e.target as HTMLElement).blur();
      set({ typing: null });
      setTimeout(() => run(x));
      e.preventDefault();
    }
    return;
  }
  if (get().busy) return;
  if (e.key === "Escape") return stepBack();
  if (nudge(e)) return e.preventDefault();
  if (!x || (e.repeat && !REPEATS.has(x.id))) return;
  if ((e.target as HTMLElement).closest?.("[role=menu]")) return;
  e.preventDefault();
  run(x);
};

export const App = () => {
  const theme = useStore((s) => s.theme),
    open = useStore((s) => s.doc.pages.length > 0),
    grid = useStore((s) => s.mode === "pages"),
    busy = useStore((s) => s.busy),
    main = useStore((s) => s.doc.main),
    show = useToast();
  const [ready, setReady] = useState(false);
  useTheme(theme);
  useEffect(() => connectToast((text, bad) => show(text, bad ? "error" : "info")), [show]);
  useEffect(() => {
    let stops: (() => void)[] = [],
      off = false;
    // Text is measured with these fonts, so nothing opens before they are here.
    void loadTextFaces()
      .catch((e) => {
        console.error(e);
        show("The fonts of WillaPDF could not be loaded. Install it again.", "error");
      })
      .then(() => {
        if (off) return;
        setReady(true);
        stops = [startRecovery(), startDesktop()];
      });
    window.addEventListener("keydown", onKey);
    return () => {
      off = true;
      window.removeEventListener("keydown", onKey);
      for (const stop of stops) stop();
    };
  }, []);
  return (
    <div className="app">
      <TopBar />
      {!open || !ready ? (
        <Start />
      ) : (
        <>
          <ModeBar />
          <div className="work">
            {!grid && <PanelRail />}
            {!grid && <SidePanel />}
            <main className="stage">
              {grid ? <PageList grid /> : <Viewer key={main ?? "blank"} />}
            </main>
          </div>
          <StatusBar />
        </>
      )}
      <Dialogs />
      {busy && (
        <div className="busy" role="status">
          <span>{busy}</span>
        </div>
      )}
    </div>
  );
};

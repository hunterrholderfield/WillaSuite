import { useTheme, useToast } from "@willasuite/ui";
import { useEffect } from "react";
import { Canvas } from "./canvas/Canvas";
import { stepBack } from "./canvas/tools";
import { startDesktop } from "./desktop";
import { preflight } from "./io/preflight";
import { findItem } from "./model/doc";
import { storyText } from "./model/story";
import { copy, cut, nudge, paste } from "./state/actions";
import { matchKey, run } from "./state/commands";
import { importFiles } from "./state/files";
import { startRecovery } from "./state/recovery";
import { connectToast, get, isDirty, useStore } from "./state/store";
import { loadBundled } from "./text/fonts";
import { BaseBanner, StatusBar, ToolRail, TopBar } from "./ui/Chrome";
import { Dialogs } from "./ui/Dialogs";
import { Find } from "./ui/Find";
import { Inspector } from "./ui/Inspector";
import { local, setLocal, useLocal } from "./ui/local";
import { Pages } from "./ui/Pages";
import { Start } from "./ui/Start";
import { Tabs } from "./ui/Tabs";

/** The hidden field that takes typing for the text on the page. */
const onPageText = (t: EventTarget | null) =>
  t instanceof HTMLTextAreaElement && !!t.closest("main");
const inField = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  !!t.closest("input:not([type=range], [type=checkbox]), textarea, select");
const REPEATS = new Set([
  "undo",
  "redo",
  "zoomIn",
  "zoomOut",
  "larger",
  "smaller",
  "nextPage",
  "previousPage",
]);
let copied = "",
  pasteTimer = 0;

/** Puts the words of the copied items on the system clipboard, for other programs. */
const shareCopy = () => {
  const { sel, doc } = get();
  copied = sel
    .flatMap((id) => {
      const i = findItem(doc, id);
      return i?.type === "text" ? [storyText(doc.stories[i.story])] : [];
    })
    .join("\n");
  navigator.clipboard?.writeText(copied).catch(() => {});
};
const onKey = (e: KeyboardEvent) => {
  const s = get();
  if (e.defaultPrevented || document.querySelector("dialog[open], .popover:popover-open")) return;
  const writing = onPageText(e.target);
  if (inField(e.target) && !writing) {
    // Find stays open next to the page, so its shortcuts have to go on working from there.
    if (!(e.target as HTMLElement).closest(".find-panel, .page-nav")) {
      const x = matchKey(e);
      if (x && ["save", "saveAs", "commands"].includes(x.id)) {
        (e.target as HTMLElement).blur();
        run(x);
        e.preventDefault();
      }
    }
    return;
  }
  if (e.key === "Escape") {
    if (local().start) setLocal({ start: false });
    else stepBack();
    return;
  }
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
    e.key
  ];
  if (step && plain) {
    if (s.text || s.gesture || local().start) return;
    if ((e.target as HTMLElement).closest?.("[role=slider], input, [role=menu], [role=tablist]"))
      return;
    e.preventDefault();
    nudge(step[0] * (e.shiftKey ? 10 : 1), step[1] * (e.shiftKey ? 10 : 1));
    return;
  }
  const x = matchKey(e);
  if (!x || (e.repeat && !REPEATS.has(x.id))) return;
  const single = !x.key?.includes("mod+") && x.key !== "pageup" && x.key !== "pagedown";
  // While text is edited or the start screen is up, single keys are not shortcuts.
  if (single && (s.text || local().start)) return;
  if (s.gesture && x.id !== "undo") return;
  if (["cut", "copy", "paste", "selectAll", "delete"].includes(x.id) && writing) return;
  if (!s.text && (x.id === "copy" || x.id === "cut")) {
    if (!s.sel.length) return;
    shareCopy();
    if (x.id === "copy") copy();
    else cut();
  } else if (x.id === "paste" && !s.text) {
    // The paste event says what is on the clipboard, but some webviews skip it when no field has the focus.
    clearTimeout(pasteTimer);
    pasteTimer = window.setTimeout(() => paste(), 120);
    return;
  } else run(x);
  e.preventDefault();
};
const onPaste = (e: ClipboardEvent) => {
  if (e.defaultPrevented || !e.clipboardData || document.querySelector("dialog[open]")) return;
  if (inField(e.target) || get().text) return;
  clearTimeout(pasteTimer);
  e.preventDefault();
  const files = [...e.clipboardData.files],
    text = e.clipboardData.getData("text/plain");
  const same = text.replace(/\r\n/g, "\n") === copied;
  if (files.length) void importFiles(files);
  else if (text.trim() && !same)
    void importFiles([new File([text], "Pasted.txt", { type: "text/plain" })]);
  else paste();
};

/** Buttons in the panels leave the keyboard with the text that is being edited. */
const keepTyping = (e: React.MouseEvent) => {
  const t = e.target as HTMLElement;
  if (get().text && !t.closest("main, dialog, [draggable=true]") && t.closest("button"))
    e.preventDefault();
};

const startChecks = () => {
  let timer = 0;
  const look = () => {
    if (get().gesture) return later();
    try {
      setLocal({ issues: preflight(get().doc) });
    } catch (error) {
      console.error("The checks did not finish.", error);
    }
  };
  const later = () => {
    clearTimeout(timer);
    timer = window.setTimeout(look, 500);
  };
  later();
  const stop = useStore.subscribe((s, old) => {
    if (s.doc !== old.doc || s.fontsRev !== old.fontsRev || s.colorRev !== old.colorRev) later();
  });
  return () => {
    stop();
    clearTimeout(timer);
  };
};

let opened = false;
export const App = () => {
  const theme = useStore((s) => s.theme),
    rulers = useStore((s) => s.rulers),
    pages = useLocal((s) => s.pages),
    start = useLocal((s) => s.start),
    show = useToast();
  useTheme(theme);
  useEffect(() => connectToast((text, bad) => show(text, bad ? "error" : "info")), [show]);
  useEffect(() => {
    void loadBundled();
    window.addEventListener("keydown", onKey);
    window.addEventListener("paste", onPaste);
    const stops = [startRecovery(), startDesktop(), startChecks()];
    if (!opened) {
      opened = true;
      setLocal({ start: !isDirty() && !get().file.path && !get().past.length });
    }
    // Whatever brings a document, a template, a file or a first item, ends the start screen.
    const stopStart = useStore.subscribe((s, old) => {
      if (s.doc !== old.doc && local().start) setLocal({ start: false });
    });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("paste", onPaste);
      stopStart();
      for (const stop of stops) stop();
    };
  }, []);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only keeps the focus where it is.
    <div
      className={`app${rulers ? " with-rulers" : ""}${pages ? " with-pages" : ""}`}
      onMouseDown={keepTyping}
    >
      <TopBar />
      <div className="work" inert={start}>
        <ToolRail />
        {pages && <Pages />}
        <main>
          <BaseBanner />
          <div className="stage">
            <Canvas />
          </div>
          <Find />
        </main>
        <aside aria-label="Settings">
          <Inspector />
          <Tabs />
        </aside>
        <StatusBar />
      </div>
      {start && <Start />}
      <Dialogs />
    </div>
  );
};

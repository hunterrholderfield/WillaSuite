import { useTheme, useToast } from "@willasuite/ui";
import { useEffect } from "react";
import { Canvas, dropDrag, isDragging } from "./canvas/Canvas";
import { stepBack } from "./canvas/tools";
import { startDesktop } from "./desktop";
import { center } from "./model/matrix";
import { activeBoard, copy, cut, dropFiles, nudge, paste, selectionSvg } from "./state/actions";
import { matchKey, run } from "./state/commands";
import { startRecovery } from "./state/recovery";
import { connectToast, get, useStore } from "./state/store";
import { StatusBar, ToolRail, TopBar } from "./ui/Chrome";
import { Dialogs } from "./ui/Dialogs";
import { Inspector } from "./ui/Inspector";
import { Layers } from "./ui/Layers";

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && !!t.closest("input:not([type=range]), textarea, select");
let copiedSvg = "",
  pasteTimer = 0;

const onKey = (e: KeyboardEvent) => {
  if (get().dialog || typing(e.target)) return;
  if (e.key === "Escape") {
    if (stepBack()) dropDrag();
    return;
  }
  if (isDragging()) return;
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
    e.key
  ];
  if (step && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if ((e.target as HTMLElement).closest?.("[role=slider], input, [role=menu]")) return;
    e.preventDefault();
    nudge(step[0] * (e.shiftKey ? 10 : 1), step[1] * (e.shiftKey ? 10 : 1));
    return;
  }
  const x = matchKey(e);
  if (!x || (e.repeat && !["undo", "redo", "zoomIn", "zoomOut"].includes(x.id))) return;
  if (x.id === "finishPen" && !get().pen) return;
  if (x.id === "copy" || x.id === "cut") {
    // Also put an SVG on the system clipboard, for other programs.
    copiedSvg = selectionSvg() ?? "";
    if (copiedSvg) navigator.clipboard?.writeText(copiedSvg).catch(() => {});
    if (x.id === "copy") copy();
    else cut();
  } else if (x.id === "paste") {
    // The paste event says what is on the clipboard, but some webviews skip it when no field has the focus.
    clearTimeout(pasteTimer);
    pasteTimer = window.setTimeout(() => paste(), 120);
    return;
  } else run(x);
  e.preventDefault();
};
const onPaste = (e: ClipboardEvent) => {
  if (get().dialog || typing(e.target) || !e.clipboardData) return;
  clearTimeout(pasteTimer);
  e.preventDefault();
  const files = [...e.clipboardData.files],
    text = e.clipboardData.getData("text/plain").trim();
  if (files.length) void dropFiles(files, center(activeBoard()));
  else if (text !== copiedSvg.trim() && /^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text))
    void dropFiles(
      [new File([text], "Pasted.svg", { type: "image/svg+xml" })],
      center(activeBoard()),
    );
  else paste();
};

export const App = () => {
  const theme = useStore((s) => s.theme),
    rulers = useStore((s) => s.rulers),
    show = useToast();
  useTheme(theme);
  useEffect(() => connectToast((text, bad) => show(text, bad ? "error" : "info")), [show]);
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    window.addEventListener("paste", onPaste);
    const stopRecovery = startRecovery(),
      stopDesktop = startDesktop();
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("paste", onPaste);
      stopRecovery();
      stopDesktop();
    };
  }, []);
  return (
    <div className={rulers ? "app with-rulers" : "app"}>
      <TopBar />
      <ToolRail />
      <main>
        <Canvas />
      </main>
      <aside>
        <Inspector />
        <Layers />
      </aside>
      <StatusBar />
      <Dialogs />
    </div>
  );
};

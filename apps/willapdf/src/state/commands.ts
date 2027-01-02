import { moveMark } from "../model/marks";
import { removePicked } from "../view/ContentLayer";
import { markSelection, redactSelection } from "../view/selection";
import {
  choosePicture,
  combine,
  confirmDiscard,
  insertFiles,
  openDocument,
  pasteBlank,
  save,
} from "./files";
import { deletePages, duplicatePages, insertBlank, turnPages } from "./pages";
import { placeSignature, useSignatures, type Which } from "./signatures";
import {
  editPage,
  findMark,
  fresh,
  get,
  type Mode,
  type Panel,
  redo,
  removeMark,
  type State,
  set,
  setMode,
  setTheme,
  setTool,
  type Tool,
  undo,
} from "./store";
import { goTo, setZoom, step, zoomStep } from "./view";

export const isMac = /mac/i.test(navigator.platform);
export interface Command {
  id: string;
  label: string;
  /** Such as "mod+shift+s". `mod` is Command on a Mac and Ctrl elsewhere. */
  key?: string;
  run(): void;
  enabled?(s: State): boolean;
  checked?(s: State): boolean;
}
export interface ToolInfo {
  tool: Tool;
  label: string;
  key?: string;
  mode: Mode;
  hint: string;
}
export const TOOLS: ToolInfo[] = [
  {
    tool: "select",
    label: "Select",
    key: "v",
    mode: "read",
    hint: "Select text to copy or mark it. Click a comment or anything you added to change it.",
  },
  { tool: "hand", label: "Pan", key: "h", mode: "read", hint: "Drag to move around." },
  {
    tool: "highlight",
    label: "Highlight",
    key: "g",
    mode: "markup",
    hint: "Drag over text to highlight it.",
  },
  {
    tool: "underline",
    label: "Underline",
    key: "u",
    mode: "markup",
    hint: "Drag over text to underline it.",
  },
  {
    tool: "strike",
    label: "Strike out",
    key: "k",
    mode: "markup",
    hint: "Drag over text to strike it out.",
  },
  {
    tool: "note",
    label: "Note",
    key: "n",
    mode: "markup",
    hint: "Click where the note goes, then write it in the panel.",
  },
  { tool: "ink", label: "Pen", key: "p", mode: "markup", hint: "Draw freely." },
  {
    tool: "rect",
    label: "Rectangle",
    key: "r",
    mode: "markup",
    hint: "Drag to draw. Shift makes a square.",
  },
  {
    tool: "ellipse",
    label: "Ellipse",
    key: "o",
    mode: "markup",
    hint: "Drag to draw. Shift makes a circle.",
  },
  {
    tool: "line",
    label: "Line",
    key: "l",
    mode: "markup",
    hint: "Drag to draw. Shift keeps it straight.",
  },
  {
    tool: "arrow",
    label: "Arrow",
    key: "a",
    mode: "markup",
    hint: "Drag toward what the arrow points at.",
  },
  { tool: "stamp", label: "Stamp", key: "s", mode: "markup", hint: "Click to stamp." },
  {
    tool: "content",
    label: "Edit text and pictures",
    key: "e",
    mode: "edit",
    hint: "Click a paragraph to pick it, and again to type in it. Drag to move it.",
  },
  {
    tool: "text",
    label: "Add text",
    key: "t",
    mode: "edit",
    hint: "Click where the text starts, or drag to set its width.",
  },
  {
    tool: "redact",
    label: "Black out",
    key: "b",
    mode: "edit",
    hint: "Drag over what has to go. Saving removes it from the file for good.",
  },
  {
    tool: "field-text",
    label: "Text field",
    mode: "edit",
    hint: "Drag to draw a field that others type in.",
  },
  {
    tool: "field-check",
    label: "Tick box",
    mode: "edit",
    hint: "Click to add a box that others tick.",
  },
  {
    tool: "field-choice",
    label: "Choice list",
    mode: "edit",
    hint: "Drag to draw a list that others pick from.",
  },
];
export const toolInfo = (t: Tool) => TOOLS.find((x) => x.tool === t);
export const hintFor = (s: State): string => {
  if (s.tool === "place")
    return s.placing?.kind === "drawing" && s.placing.stay
      ? "Click wherever it goes. Escape stops."
      : "Click where it goes, or drag to set the size.";
  if (s.typing) return "Type your text. Escape finishes.";
  if (s.mode === "pages")
    return "Drag pages to change their order. Drop files between them to add pages.";
  if (s.mode === "sign" && s.tool === "select")
    return "Click a field to fill it in, or place your signature, a tick or the date.";
  return toolInfo(s.tool)?.hint ?? "";
};
/** Picks a tool, and the group of tools it lives in. */
export const pickTool = (t: Tool) => {
  const info = toolInfo(t);
  if (info && t !== "select" && t !== "hand" && get().mode !== info.mode) setMode(info.mode);
  setTool(t);
};

export const MODES: { mode: Mode; label: string }[] = [
  { mode: "read", label: "Read" },
  { mode: "markup", label: "Mark up" },
  { mode: "edit", label: "Edit" },
  { mode: "sign", label: "Fill & sign" },
  { mode: "pages", label: "Pages" },
];
export const PANELS: { panel: Panel; label: string }[] = [
  { panel: "pages", label: "Pages" },
  { panel: "outline", label: "Bookmarks" },
  { panel: "comments", label: "Comments" },
  { panel: "search", label: "Find" },
  { panel: "signatures", label: "Signatures" },
];

const open = (s: State) => s.doc.pages.length > 0;
const editable = (s: State) => open(s) && !s.readOnly;
const togglePanel = (panel: Panel) => set({ panel: get().panel === panel ? null : panel });
export const openFind = () => {
  set({ panel: "search" });
  requestAnimationFrame(() => document.querySelector<HTMLInputElement>("#find")?.select());
};
/** The signature used last, or the dialog for making one. */
export const sign = (which: Which) => {
  const [last] = useSignatures.getState()[which];
  if (last) void placeSignature(which, last);
  else set({ dialog: which });
};
export const deleteSelected = () => {
  const s = get();
  if (s.sel) removeMark(s.sel);
  else if (s.pick) removePicked();
  else if (s.mode === "pages") deletePages();
};
export const duplicateMark = () => {
  const hit = findMark(get().sel);
  if (!hit) return;
  const copy = moveMark({ ...hit.mark, ...fresh() }, 12, -12);
  editPage(hit.page.id, (p) => ({ ...p, marks: [...p.marks, copy] }));
  set({ sel: copy.id });
};
/** One step out of whatever is going on. */
export const stepBack = () => {
  const s = get();
  if (s.typing) set({ typing: null });
  else if (s.sel || s.pick) set({ sel: null, pick: null });
  else if (s.tool === "place" || s.mode === "sign") setTool("select");
  else if (s.picked.length > 0) set({ picked: [] });
  else if (s.tool !== "select") setTool(s.mode === "edit" ? "content" : "select");
  window.getSelection()?.removeAllRanges();
};

export const MENUS: { title: string; items: (Command | "-")[] }[] = [
  {
    title: "File",
    items: [
      { id: "open", label: "Open…", key: "mod+o", run: () => void openDocument() },
      { id: "combine", label: "Combine files…", run: () => void combine() },
      { id: "blank", label: "New blank document", key: "mod+n", run: () => void newBlank() },
      "-",
      { id: "save", label: "Save", key: "mod+s", run: () => void save(), enabled: open },
      {
        id: "saveAs",
        label: "Save as…",
        key: "mod+shift+s",
        run: () => void save(true),
        enabled: open,
      },
      {
        id: "export",
        label: "Export…",
        key: "mod+e",
        run: () => set({ dialog: "export" }),
        enabled: open,
      },
      "-",
      {
        id: "details",
        label: "Document details…",
        key: "mod+d",
        run: () => set({ dialog: "details" }),
        enabled: editable,
      },
      {
        id: "password",
        label: "Password…",
        run: () => set({ dialog: "password" }),
        enabled: editable,
      },
      "-",
      {
        id: "print",
        label: "Print…",
        key: "mod+p",
        run: () => set({ dialog: "print" }),
        enabled: open,
      },
    ],
  },
  {
    title: "Edit",
    items: [
      { id: "undo", label: "Undo", key: "mod+z", run: undo, enabled: (s) => s.past.length > 0 },
      {
        id: "redo",
        label: "Redo",
        key: "mod+shift+z",
        run: redo,
        enabled: (s) => s.future.length > 0,
      },
      "-",
      {
        id: "delete",
        label: "Delete",
        key: "delete",
        run: deleteSelected,
        enabled: (s) => !!s.sel || !!s.pick || (s.mode === "pages" && open(s)),
      },
      {
        id: "duplicate",
        label: "Duplicate",
        key: "mod+j",
        run: duplicateMark,
        enabled: (s) => !!s.sel,
      },
      "-",
      { id: "find", label: "Find…", key: "mod+f", run: openFind, enabled: open },
    ],
  },
  {
    title: "View",
    items: [
      { id: "zoomIn", label: "Zoom in", key: "mod+=", run: () => zoomStep(1), enabled: open },
      { id: "zoomOut", label: "Zoom out", key: "mod+-", run: () => zoomStep(-1), enabled: open },
      { id: "actual", label: "Actual size", key: "mod+1", run: () => setZoom(1), enabled: open },
      {
        id: "fitWidth",
        label: "Fit width",
        key: "mod+2",
        run: () => setZoom("width"),
        enabled: open,
        checked: (s) => s.zoom === "width",
      },
      {
        id: "fitPage",
        label: "Fit page",
        key: "mod+0",
        run: () => setZoom("page"),
        enabled: open,
        checked: (s) => s.zoom === "page",
      },
      "-",
      ...PANELS.map(({ panel, label }) => ({
        id: `panel-${panel}`,
        label: `${label} panel`,
        run: () => togglePanel(panel),
        checked: (s: State) => s.panel === panel,
      })),
      "-",
      ...(["system", "light", "dark"] as const).map((t) => ({
        id: `theme-${t}`,
        label: { system: "Match the system", light: "Light", dark: "Dark" }[t],
        run: () => setTheme(t),
        checked: (s: State) => s.theme === t,
      })),
    ],
  },
  {
    title: "Pages",
    items: [
      {
        id: "turnRight",
        label: "Turn right",
        key: "mod+shift+.",
        run: () => turnPages(90),
        enabled: editable,
      },
      {
        id: "turnLeft",
        label: "Turn left",
        key: "mod+shift+,",
        run: () => turnPages(-90),
        enabled: editable,
      },
      "-",
      {
        id: "insertFiles",
        label: "Add pages from files…",
        run: () => void insertFiles(),
        enabled: editable,
      },
      { id: "insertBlank", label: "Add a blank page", run: insertBlank, enabled: editable },
      {
        id: "duplicatePages",
        label: "Duplicate pages",
        run: () => duplicatePages(),
        enabled: editable,
      },
      { id: "deletePages", label: "Delete pages", run: () => deletePages(), enabled: editable },
      "-",
      {
        id: "firstPage",
        label: "First page",
        key: "mod+home",
        run: () => goTo(get().doc.pages[0].id),
        enabled: open,
      },
      {
        id: "previousPage",
        label: "Previous page",
        key: "pageup",
        run: () => step(-1),
        enabled: open,
      },
      { id: "nextPage", label: "Next page", key: "pagedown", run: () => step(1), enabled: open },
      {
        id: "lastPage",
        label: "Last page",
        key: "mod+end",
        run: () => goTo(get().doc.pages.at(-1)?.id ?? ""),
        enabled: open,
      },
    ],
  },
  {
    title: "Sign",
    items: [
      {
        id: "signature",
        label: "Place signature",
        run: () => startSign(() => sign("signature")),
        enabled: editable,
      },
      {
        id: "initials",
        label: "Place initials",
        run: () => startSign(() => sign("initials")),
        enabled: editable,
      },
      { id: "manage", label: "My signatures…", run: () => set({ dialog: "signature" }) },
      "-",
      {
        id: "seal",
        label: "Sign with a digital ID…",
        run: () => set({ dialog: "seal" }),
        enabled: editable,
      },
      {
        id: "check",
        label: "Check signatures",
        run: () => set({ panel: "signatures" }),
        enabled: open,
      },
    ],
  },
  {
    title: "Help",
    items: [
      {
        id: "shortcuts",
        label: "Keyboard shortcuts",
        key: "?",
        run: () => set({ dialog: "shortcuts" }),
      },
      { id: "about", label: "About WillaPDF", run: () => set({ dialog: "about" }) },
    ],
  },
];
const startSign = (then: () => void) => {
  if (get().mode !== "sign") setMode("sign");
  then();
};
const newBlank = async () => {
  if (await confirmDiscard()) pasteBlank();
};
const COMMANDS: Command[] = [
  ...MENUS.flatMap((m) => m.items.filter((i): i is Command => i !== "-")),
  ...MODES.map(({ mode, label }, i) => ({
    id: `mode-${mode}`,
    label,
    key: `alt+${i + 1}`,
    run: () => setMode(mode),
    enabled: mode === "read" ? open : editable,
  })),
  ...TOOLS.map((t) => ({
    id: `tool-${t.tool}`,
    label: t.label,
    key: t.key,
    run: () => pickTool(t.tool),
    enabled: t.mode === "read" ? open : editable,
  })),
  {
    id: "picture",
    label: "Add a picture",
    key: "i",
    run: () => {
      setMode("edit");
      void choosePicture();
    },
    enabled: editable,
  },
  {
    id: "markSelection",
    label: "Highlight the selected text",
    key: "mod+h",
    run: () => void markSelection("highlight"),
    enabled: editable,
  },
  {
    id: "redactSelection",
    label: "Black out the selected text",
    key: "mod+b",
    run: () => void redactSelection(),
    enabled: editable,
  },
];
export const allCommands = COMMANDS;
export const command = (id: string) => {
  const c = COMMANDS.find((x) => x.id === id);
  if (!c) throw new Error(`No command ${id}`);
  return c;
};
export const canRun = (x: Command, s = get()) => !s.busy && (!x.enabled || x.enabled(s));
export const run = (x: Command) => {
  if (canRun(x)) x.run();
};

const names = (e: KeyboardEvent): string[] => {
  const k = e.key.toLowerCase();
  const byKey: Record<string, string> = {
    backspace: "delete",
    arrowup: "up",
    arrowdown: "down",
    arrowleft: "left",
    arrowright: "right",
  };
  const out = [byKey[k] ?? k];
  // With Alt or Shift the key may give another sign, so the place of the key counts too.
  const code =
    /^(?:Digit|Key)(.)$/.exec(e.code)?.[1]?.toLowerCase() ??
    { Period: ".", Comma: ",", Equal: "=", Minus: "-" }[e.code];
  if (code && (e.altKey || (e.shiftKey && !/[a-z]/.test(k)))) out.push(code);
  return out;
};
export const matchKey = (e: KeyboardEvent): Command | undefined => {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (isMac ? e.ctrlKey : e.metaKey) return undefined;
  if (e.key === "?" && !mod) return command("shortcuts");
  const prefix = (mod ? "mod+" : "") + (e.altKey ? "alt+" : "") + (e.shiftKey ? "shift+" : "");
  const keys = names(e).map((k) => prefix + k);
  const alias: Record<string, string> = {
    "mod+shift+=": "mod+=",
    "mod++": "mod+=",
    "mod+shift++": "mod+=",
    "mod+y": "mod+shift+z",
  };
  return COMMANDS.find((x) => x.key && keys.some((k) => k === x.key || alias[k] === x.key));
};
export const keyLabel = (key: string): string =>
  key
    .split("+")
    .filter(Boolean)
    .map(
      (k) =>
        ({
          mod: isMac ? "⌘" : "Ctrl",
          shift: isMac ? "⇧" : "Shift",
          alt: isMac ? "⌥" : "Alt",
          delete: isMac ? "⌫" : "Del",
          pageup: "Page Up",
          pagedown: "Page Down",
          home: "Home",
          end: "End",
        })[k] ?? k.toUpperCase(),
    )
    .join(isMac ? "" : "+");

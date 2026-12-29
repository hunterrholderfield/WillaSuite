import { insertToc, updateToc } from "../io/toc";
import { findItem, spreads, surfaceById, surfaceOf } from "../model/doc";
import { itemBounds, union } from "../model/geometry";
import { storyLength } from "../model/story";
import type { CharProps, Item, ParaProps, Rect } from "../model/types";
import { CH } from "../model/types";
import { leaveBase, local, setLocal } from "../ui/local";
import * as a from "./actions";
import { openDocument, placePicture, placeText, save, saveAs } from "./files";
import {
  get,
  goToPage,
  redo,
  type State,
  select,
  set,
  setTheme,
  setTool,
  showRect,
  type Tool,
  toast,
  undo,
  zoomTo,
  zoomToFit,
} from "./store";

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

export const TOOL_LIST: { tool: Tool; label: string; key: string; hint: string }[] = [
  {
    tool: "select",
    label: "Select",
    key: "v",
    hint: "Drag to move. Double-click to edit text or adjust a picture. Alt-drag copies.",
  },
  {
    tool: "text",
    label: "Text",
    key: "t",
    hint: "Drag to draw a text frame, or click in one to type. Escape finishes.",
  },
  {
    tool: "image",
    label: "Picture frame",
    key: "p",
    hint: "Drag to draw a frame, then place a picture in it. You can also drop a file on the page.",
  },
  {
    tool: "rect",
    label: "Rectangle",
    key: "r",
    hint: "Drag to draw. Shift makes a square, Alt draws from the center.",
  },
  {
    tool: "ellipse",
    label: "Ellipse",
    key: "e",
    hint: "Drag to draw. Shift makes a circle, Alt draws from the center.",
  },
  {
    tool: "polygon",
    label: "Polygon",
    key: "y",
    hint: "Drag to draw. Change the number of sides in the panel.",
  },
  {
    tool: "line",
    label: "Line",
    key: "l",
    hint: "Drag to draw a line. Shift keeps it to 45 degree steps.",
  },
  {
    tool: "table",
    label: "Table",
    key: "b",
    hint: "Drag to draw a table. Double-click a cell to type, and Tab goes to the next one.",
  },
  {
    tool: "hand",
    label: "Pan",
    key: "h",
    hint: "Drag to move around. Holding Space does the same in any tool.",
  },
  {
    tool: "zoom",
    label: "Zoom",
    key: "z",
    hint: "Click to zoom in, Alt-click to zoom out, or drag around an area.",
  },
];

/* ---------- when a command can be used ---------- */

const some = (n: number) => (s: State) => s.sel.length >= n && !s.text;
const any = (s: State) => s.sel.length > 0;
const kind = (test: (i: Item) => boolean) => (s: State) =>
  s.sel.some((id) => {
    const i = findItem(s.doc, id);
    return !!i && test(i);
  });
const picture = kind((i) => i.type === "image" && !!i.asset);
const inText = (s: State) => !!s.text;
const hasText = (s: State) => a.textTargets(s).length > 0;
const inTable = (s: State) =>
  s.text
    ? !!s.doc.stories[s.text.story] && !s.doc.stories[s.text.story].frames.length
    : kind((i) => i.type === "table")(s);
const onPage = (s: State) => !s.base;
const pageAt = (s: State) => s.doc.pages.findIndex((p) => p.id === s.page);

/* ---------- what commands do ---------- */

const c = (
  id: string,
  label: string,
  key: string | undefined,
  run: () => void,
  enabled?: Command["enabled"],
  checked?: Command["checked"],
): Command => ({ id, label, key, run, enabled, checked });
const toggle = (
  id: "snap" | "rulers" | "guides" | "baselineGrid" | "proof",
  label: string,
  key: string | undefined,
  enabled?: Command["enabled"],
): Command => ({
  id,
  label,
  key,
  enabled,
  run: () => set({ [id]: !get()[id] }),
  checked: (s) => s[id],
});
/** Clipboard commands go through the browser while text is edited, so that the canvas handles them. */
const clipboard = (how: "copy" | "cut", other: () => void) => () => {
  if (get().text) document.execCommand(how);
  else other();
};
const pasteAny = async () => {
  if (!get().text) return a.paste();
  try {
    const text = await navigator.clipboard.readText();
    if (text && get().text) a.typeAtCaret(text);
  } catch {
    toast(
      `Paste with ${keyLabel("mod+v")} here. The menu is not allowed to read the clipboard.`,
      true,
    );
  }
};
const selectAll = () => {
  const { text, doc } = get();
  if (text) set({ text: { ...text, anchor: 0, focus: storyLength(doc.stories[text.story]) } });
  else a.selectAll();
};
const look = () => a.currentLook();
const flipChar = <K extends keyof CharProps>(k: K, on: CharProps[K], off: CharProps[K]) => ({
  run: () => a.formatChar({ [k]: look()?.char[k] === on ? off : on }),
  checked: (s: State) => {
    const l = a.currentLook(s);
    return !!l && !l.mixed.has(k) && l.char[k] === on;
  },
});
const char = <K extends keyof CharProps>(
  id: string,
  label: string,
  key: string | undefined,
  k: K,
  on: CharProps[K],
  off: CharProps[K],
): Command => ({ id, label, key, enabled: hasText, ...flipChar(k, on, off) });
const alignText = (id: string, label: string, key: string, to: ParaProps["align"]): Command => ({
  id,
  label,
  key,
  enabled: hasText,
  run: () => a.formatPara({ align: to }),
  checked: (s) => {
    const l = a.currentLook(s);
    return !!l && !l.mixed.has("align") && l.para.align === to;
  },
});
const resize = (f: 1 | -1) => () => {
  const l = look();
  if (!l) return;
  const size = Math.max(1, l.char.size + f);
  // Fixed line spacing grows with the text, or lines would run into each other.
  const leading =
    l.char.leading === "auto"
      ? l.char.leading
      : +((l.char.leading * size) / l.char.size).toFixed(1);
  a.formatChar({ size, leading }, "size");
};
const insert = (id: string, label: string, key: string | undefined, ch: string) =>
  c(id, label, key, () => a.typeAtCaret(ch), inText);

const turnPage = (by: number) => () => {
  const s = get(),
    next = s.doc.pages[pageAt(s) + by];
  if (next) goToPage(next.id);
};
const editBase = () => {
  const s = get();
  if (s.base) return leaveBase();
  const base = s.doc.pages.find((p) => p.id === s.page)?.base ?? s.doc.bases[0]?.id;
  goToPage(`${base ?? a.addBase()}/right`);
};
const pickedPages = () => {
  const { picked } = local(),
    { doc, page } = get();
  const real = picked.filter((id) => doc.pages.some((p) => p.id === id));
  return real.includes(page) ? real : [page];
};
const showSel = () => {
  const s = get();
  const placed = new Map(
    spreads(s.doc, s.base).flatMap((x) => x.pages.map((p) => [p.id, p] as const)),
  );
  const box = union(
    s.sel.flatMap((id): Rect[] => {
      const item = findItem(s.doc, id),
        at = placed.get(surfaceOf(s.doc, id) ?? "");
      if (!item || !at) return [];
      const b = itemBounds(item);
      return [{ ...b, x: b.x + at.x, y: b.y + at.y, w: Math.max(b.w, 1), h: Math.max(b.h, 1) }];
    }),
  );
  if (box) showRect(box);
};
const showHidden = () => {
  const { doc, page } = get();
  const ids = (surfaceById(doc, page)?.items ?? []).filter((i) => i.hidden).map((i) => i.id);
  if (!ids.length) return;
  a.patchItems(ids, (i) => ({ ...i, hidden: false }));
  select(ids);
};
const theme = (to: State["theme"], label: string) =>
  c(
    `theme.${to}`,
    label,
    undefined,
    () => setTheme(to),
    undefined,
    (s) => s.theme === to,
  );

/** The menus. "-" draws a line between groups. */
export const MENUS: { title: string; items: (Command | "-")[] }[] = [
  {
    title: "File",
    items: [
      c("new", "New document…", "mod+n", () => set({ dialog: "new" })),
      c("start", "New from template…", "mod+shift+n", () => setLocal({ start: true })),
      c("open", "Open…", "mod+o", () => void openDocument()),
      "-",
      c("save", "Save", "mod+s", () => void save()),
      c("saveAs", "Save as…", "mod+shift+s", () => void saveAs()),
      "-",
      c("placePicture", "Place picture…", "mod+shift+p", () => void placePicture()),
      c("placeText", "Place text…", "mod+shift+t", () => void placeText()),
      "-",
      c("setup", "Document setup…", "mod+alt+p", () => set({ dialog: "setup" })),
      c("export", "Export…", "mod+e", () => set({ dialog: "export" })),
    ],
  },
  {
    title: "Edit",
    items: [
      c("undo", "Undo", "mod+z", undo, (s) => s.past.length > 0),
      c("redo", "Redo", "mod+shift+z", redo, (s) => s.future.length > 0),
      "-",
      c("cut", "Cut", "mod+x", clipboard("cut", a.cut), any),
      c("copy", "Copy", "mod+c", clipboard("copy", a.copy), any),
      c("paste", "Paste", "mod+v", () => void pasteAny()),
      c(
        "pasteInPlace",
        "Paste in place",
        "mod+shift+v",
        () => a.paste(true),
        (s) => !s.text,
      ),
      c("duplicate", "Duplicate", "mod+d", () => a.duplicate(), some(1)),
      c(
        "delete",
        "Delete",
        "delete",
        () => (get().text ? a.deleteText() : a.removeSel()),
        (s) => (s.text ? s.text.anchor !== s.text.focus : any(s)),
      ),
      "-",
      c("selectAll", "Select all", "mod+a", selectAll),
      c("selectNone", "Select nothing", "mod+shift+a", () => select([])),
      "-",
      c("find", "Find and replace…", "mod+f", () => set({ dialog: "find" })),
    ],
  },
  {
    title: "Page",
    items: [
      c(
        "addPage",
        "Add page",
        "mod+alt+n",
        () => goToPage(a.addPages(1, pickedPages().at(-1))[0]),
        onPage,
      ),
      c(
        "duplicatePage",
        "Duplicate page",
        undefined,
        () => goToPage(a.duplicatePage(get().page)),
        onPage,
      ),
      c(
        "deletePage",
        "Delete page",
        undefined,
        () => a.removePages(pickedPages()),
        (s) => onPage(s) && s.doc.pages.length > 1,
      ),
      "-",
      c("previousPage", "Previous page", "pageup", turnPage(-1), (s) => pageAt(s) > 0),
      c(
        "nextPage",
        "Next page",
        "pagedown",
        turnPage(1),
        (s) => onPage(s) && pageAt(s) < s.doc.pages.length - 1,
      ),
      c("firstPage", "First page", "shift+home", () => goToPage(get().doc.pages[0].id), onPage),
      c("lastPage", "Last page", "shift+end", () => goToPage(get().doc.pages.at(-1)!.id), onPage),
      c(
        "goToPage",
        "Go to page…",
        "mod+j",
        () => {
          const field = document.querySelector<HTMLInputElement>("#page-field");
          field?.focus();
          field?.select();
        },
        onPage,
      ),
      "-",
      c("editBase", "Edit base page", "mod+alt+b", editBase, undefined, (s) => !!s.base),
      c(
        "detach",
        "Unlock base items on this page",
        "mod+shift+b",
        () => a.detachBaseItems(get().page),
        (s) => {
          const p = s.doc.pages[pageAt(s)],
            b = s.doc.bases.find((x) => x.id === p?.base);
          return !!b && b.left.length + b.right.length > 0;
        },
      ),
      c(
        "reattach",
        "Bring back base items",
        undefined,
        () => a.patchPage(get().page, { detached: [] }),
        (s) => (s.doc.pages[pageAt(s)]?.detached.length ?? 0) > 0,
      ),
      c(
        "clearGuides",
        "Clear guides on this page",
        undefined,
        () => a.patchPage(get().page, { guides: [] }),
        (s) => (s.doc.pages[pageAt(s)]?.guides.length ?? 0) > 0,
      ),
    ],
  },
  {
    title: "Item",
    items: [
      c("group", "Group", "mod+g", a.group, some(2)),
      c(
        "ungroup",
        "Ungroup",
        "mod+shift+g",
        a.ungroup,
        kind((i) => !!i.group),
      ),
      "-",
      c("front", "Bring to front", "mod+shift+]", () => a.arrange("front"), any),
      c("forward", "Bring forward", "mod+]", () => a.arrange("forward"), any),
      c("backward", "Send backward", "mod+[", () => a.arrange("backward"), any),
      c("back", "Send to back", "mod+shift+[", () => a.arrange("back"), any),
      "-",
      c("turnLeft", "Turn left", "mod+alt+[", () => a.rotateSel(-90), any),
      c("turnRight", "Turn right", "mod+alt+]", () => a.rotateSel(90), any),
      "-",
      c("fill", "Picture: fill the frame", "mod+alt+f", () => a.fitPicture("fill"), picture),
      c("fit", "Picture: fit inside", "mod+alt+i", () => a.fitPicture("fit"), picture),
      c("centerPicture", "Picture: center", "mod+alt+c", () => a.fitPicture("center"), picture),
      c("frame", "Fit frame to picture", "mod+alt+r", () => a.fitPicture("frame"), picture),
      "-",
      c("lock", "Lock", "mod+l", a.lockSel, any),
      c("unlockAll", "Unlock everything", "mod+alt+l", a.unlockAll),
      c(
        "hide",
        "Hide",
        "mod+3",
        () => {
          a.patchSel({ hidden: true });
          select([]);
        },
        any,
      ),
      c("showAll", "Show everything", "mod+shift+3", showHidden),
    ],
  },
  {
    title: "Text",
    items: [
      {
        id: "bold",
        label: "Bold",
        key: "mod+b",
        enabled: hasText,
        run: () => a.formatChar({ weight: (look()?.char.weight ?? 400) >= 600 ? 400 : 700 }),
        checked: (s) => (a.currentLook(s)?.char.weight ?? 0) >= 600,
      },
      char("italic", "Italic", "mod+i", "italic", true, false),
      char("underline", "Underline", "mod+u", "underline", true, false),
      char("strike", "Strikethrough", "mod+shift+x", "strike", true, false),
      c("larger", "Larger", "mod+shift+.", resize(1), hasText),
      c("smaller", "Smaller", "mod+shift+,", resize(-1), hasText),
      c(
        "clear",
        "Clear changes to styles",
        "mod+\\",
        a.clearFormatting,
        (s) => !!a.currentLook(s)?.changed,
      ),
      "-",
      alignText("textLeft", "Align left", "mod+shift+l", "left"),
      alignText("textCenter", "Align center", "mod+shift+c", "center"),
      alignText("textRight", "Align right", "mod+shift+r", "right"),
      alignText("textJustify", "Justify", "mod+shift+j", "justify"),
      "-",
      insert("pageNumber", "Insert page number", "mod+alt+g", CH.pageNumber),
      insert("pageCount", "Insert page count", undefined, CH.pageCount),
      c(
        "characters",
        "Special characters…",
        "mod+alt+k",
        () => setLocal({ characters: true }),
        inText,
      ),
      insert("lineBreak", "Line break", "shift+enter", CH.line),
      insert("columnBreak", "Column break", "mod+shift+enter", CH.column),
      insert("frameBreak", "Frame break", "mod+enter", CH.frame),
      "-",
      c("insertToc", "Insert contents", undefined, insertToc),
      c("updateToc", "Update contents", undefined, updateToc),
      c(
        "unthread",
        "End the flow after this frame",
        undefined,
        () => {
          const id = get().sel[0];
          if (id) a.unthread(id);
        },
        (s) => {
          const i = s.sel.length === 1 ? findItem(s.doc, s.sel[0]) : null;
          return i?.type === "text" && s.doc.stories[i.story]?.frames.at(-1) !== i.id;
        },
      ),
    ],
  },
  {
    title: "Table",
    items: [
      c("tableTool", "Draw a table", undefined, () => setTool("table")),
      "-",
      c("addRow", "Add row below", "mod+alt+down", () => a.addTableLine("row"), inTable),
      c("addCol", "Add column to the right", "mod+alt+right", () => a.addTableLine("col"), inTable),
      c("removeRow", "Delete row", undefined, () => a.removeTableLine("row"), inTable),
      c("removeCol", "Delete column", undefined, () => a.removeTableLine("col"), inTable),
    ],
  },
  {
    title: "View",
    items: [
      c("zoomIn", "Zoom in", "mod+=", () => zoomTo(get().view.z * 1.4)),
      c("zoomOut", "Zoom out", "mod+-", () => zoomTo(get().view.z / 1.4)),
      c("zoom100", "Actual size", "mod+1", () => zoomTo(1)),
      c("zoomFit", "Fit pages in window", "mod+0", zoomToFit),
      c("zoomSel", "Fit selection in window", "mod+2", showSel, any),
      "-",
      c(
        "preview",
        "Preview without guides",
        "w",
        () => set({ guides: !get().guides }),
        undefined,
        (s) => !s.guides,
      ),
      toggle("proof", "Print colors", "mod+alt+y", (s) => !!s.doc.setup.profile),
      toggle("rulers", "Rulers", "mod+r"),
      toggle("baselineGrid", "Baseline grid", "mod+alt+'"),
      toggle("snap", "Snap to guides and items", "mod+;"),
      c(
        "pagesPanel",
        "Pages panel",
        "mod+alt+1",
        () => setLocal((s) => ({ pages: !s.pages })),
        undefined,
        () => local().pages,
      ),
      "-",
      theme("system", "Theme: same as system"),
      theme("light", "Theme: light"),
      theme("dark", "Theme: dark"),
    ],
  },
  {
    title: "Help",
    items: [
      c("commands", "Find a command…", "mod+k", () => set({ dialog: "commands" })),
      c("shortcuts", "Keyboard shortcuts", "shift+?", () => set({ dialog: "shortcuts" })),
      c("about", "About WillaPages", undefined, () => set({ dialog: "about" })),
    ],
  },
];

const tools: Command[] = TOOL_LIST.map((t) => ({
  id: `tool.${t.tool}`,
  label: `${t.label} tool`,
  key: t.key,
  run: () => setTool(t.tool),
  checked: (s) => s.tool === t.tool,
}));
const lineUp = (["left", "center", "right", "top", "middle", "bottom"] as const).map((how) =>
  c(
    `align.${how}`,
    {
      left: "Line up left edges",
      center: "Line up centers, side to side",
      right: "Line up right edges",
      top: "Line up top edges",
      middle: "Line up centers, up and down",
      bottom: "Line up bottom edges",
    }[how],
    undefined,
    () => a.align(how),
    any,
  ),
);
const extra: Command[] = [
  ...lineUp,
  c("spreadX", "Even gaps side to side", undefined, () => a.distribute("x"), some(3)),
  c("spreadY", "Even gaps up and down", undefined, () => a.distribute("y"), some(3)),
  c("addBase", "New base page", undefined, () => goToPage(`${a.addBase()}/right`)),
  c(
    "redefine",
    "Update style to match the text",
    undefined,
    a.redefineStyle,
    (s) => !!a.currentLook(s)?.changed,
  ),
  char("allCaps", "All capitals", undefined, "caps", "all", "none"),
  char("smallCaps", "Small capitals", undefined, "caps", "small", "none"),
  char("superscript", "Superscript", undefined, "position", "super", "normal"),
  char("subscript", "Subscript", undefined, "position", "sub", "normal"),
  c("checks", "Show checks", undefined, () => setLocal({ tab: "checks" })),
  c(
    "emptyDocument",
    "Close the start screen",
    undefined,
    () => setLocal({ start: false }),
    () => local().start,
  ),
];
export const COMMANDS: Command[] = [
  ...MENUS.flatMap((m) => m.items.filter((i): i is Command => i !== "-")),
  ...tools,
  ...extra,
];
export const commands = COMMANDS;
export const command = (id: string) => COMMANDS.find((x) => x.id === id)!;
export const canRun = (x: Command, s = get()) => !x.enabled || x.enabled(s);
export const run = (x: Command) => {
  if (canRun(x)) x.run();
};

/** The event's key without the effect of Shift or Alt, so "mod+shift+]" works on a US layout that types "}". */
const names = (e: KeyboardEvent): string[] => {
  const byCode =
    /^Key([A-Z])$/.exec(e.code)?.[1] ??
    /^Digit(\d)$/.exec(e.code)?.[1] ??
    (
      {
        BracketLeft: "[",
        BracketRight: "]",
        Minus: "-",
        Equal: "=",
        Quote: "'",
        Semicolon: ";",
        Comma: ",",
        Period: ".",
        Backslash: "\\",
      } as Record<string, string>
    )[e.code];
  const key = e.key.toLowerCase().replace("arrow", "");
  // Letters follow the person's layout. The physical key only helps when a modifier changed the character.
  return [
    key === "backspace" ? "delete" : key,
    ...(byCode && !/^[a-z]$/.test(key) ? [byCode.toLowerCase()] : []),
  ];
};
export const matchKey = (e: KeyboardEvent): Command | undefined => {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (isMac ? e.ctrlKey : e.metaKey) return undefined;
  const prefix = (mod ? "mod+" : "") + (e.altKey ? "alt+" : "") + (e.shiftKey ? "shift+" : "");
  const keys = names(e).map((k) => prefix + k);
  // Common habits from other programs.
  const alias: Record<string, string> = {
    "mod+shift+=": "mod+=",
    "mod++": "mod+=",
    "mod+shift++": "mod+=",
    "mod+y": "mod+shift+z",
  };
  return COMMANDS.find((x) => x.key && keys.some((k) => k === x.key || alias[k] === x.key));
};
export const keyLabel = (key: string): string => {
  const parts = key
    .split("+")
    .filter(Boolean)
    .map(
      (k) =>
        (
          ({
            mod: isMac ? "⌘" : "Ctrl",
            shift: isMac ? "⇧" : "Shift",
            alt: isMac ? "⌥" : "Alt",
            delete: isMac ? "⌫" : "Del",
            enter: "Enter",
            pageup: "Page Up",
            pagedown: "Page Down",
            home: "Home",
            end: "End",
            down: "↓",
            right: "→",
          }) as Record<string, string>
        )[k] ?? k.toUpperCase(),
    );
  return parts.join(isMac ? "" : "+");
};

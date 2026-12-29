import { ADJUSTMENT_TYPES, ADJUSTMENTS } from "../engine/adjustments";
import { FILTER_TYPES, FILTERS } from "../engine/filters";
import * as sel from "../engine/selection";
import { openDialog, placeDialog, saveProject } from "../io/files";
import { decodeImage } from "../io/image";
import { desktop, quitNow } from "../io/platform";
import * as a from "../state/actions";
import {
  activate,
  activeLayer,
  type BrushTool,
  closeSession,
  type Dialog,
  fitView,
  get,
  isDirty,
  redo,
  session,
  set,
  setBrush,
  undo,
  zoomTo,
} from "../state/store";
import { cancelPolygon, closePolygon, finishCrop, polygon } from "./interactions";
import { TOOLS } from "./tools";

export interface Command {
  id: string;
  label: string;
  /** "mod" is Ctrl, or Command on a Mac. */
  keys?: string;
  /** Needs an open document. True unless set to false. */
  doc?: boolean;
  /** Extra condition for being available. */
  when?: () => boolean;
  run: () => void;
}
export type MenuEntry = Command | "-" | { label: string; items: MenuEntry[] };
export interface Menu {
  label: string;
  items: MenuEntry[];
}

const show = (dialog: Dialog) => () => set({ dialog });
const layer = () => {
  const s = session();
  return s && activeLayer(s.state);
};
const hasSelection = () => !!session()?.state.selection;
const amount = (
  title: string,
  label: string,
  value: number,
  max: number,
  run: (n: number) => void,
) => show({ type: "amount", title, label, value, max, run });

export function requestClose(id = get().activeId) {
  const s = get().sessions.find((x) => x.id === id);
  if (!s) return;
  if (isDirty(s)) {
    activate(s.id);
    set({ dialog: { type: "close", sessionId: s.id } });
  } else closeSession(s.id);
}
export function requestQuit(): boolean {
  if (!get().sessions.some(isDirty)) return true;
  if (desktop) set({ dialog: { type: "quit" } });
  return false;
}

export type ThemeChoice = "system" | "light" | "dark";
export const themeEvent = "willashop-theme";
export const savedTheme = (): ThemeChoice => {
  const t = localStorage.getItem(themeEvent);
  return t === "light" || t === "dark" ? t : "system";
};
const theme = (t: ThemeChoice) => () => {
  localStorage.setItem(themeEvent, t);
  dispatchEvent(new Event(themeEvent));
};

async function paste() {
  // Reading the clipboard from a menu needs permission. The keyboard shortcut does not.
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith("image/"));
      if (type) {
        a.pasteCanvas(await decodeImage(await item.getType(type)));
        return;
      }
    }
  } catch {
    /* fall through to the copy kept inside the app */
  }
  a.pasteInternal();
}

export const MENUS: Menu[] = [
  {
    label: "File",
    items: [
      { id: "new", label: "New image…", keys: "mod+n", doc: false, run: show({ type: "new" }) },
      { id: "open", label: "Open…", keys: "mod+o", doc: false, run: () => void openDialog() },
      { id: "place", label: "Place image as layer…", run: () => void placeDialog() },
      "-",
      { id: "save", label: "Save project", keys: "mod+s", run: () => void saveProject() },
      {
        id: "saveAs",
        label: "Save project as…",
        keys: "mod+shift+s",
        run: () => void saveProject(true),
      },
      { id: "export", label: "Export image…", keys: "mod+e", run: show({ type: "export" }) },
      "-",
      { id: "close", label: "Close image", keys: "mod+w", run: () => requestClose() },
      ...(desktop
        ? [
            {
              id: "quit",
              label: "Quit WillaShop",
              keys: "mod+q",
              doc: false,
              run: () => {
                if (requestQuit()) void quitNow();
              },
            } satisfies Command,
          ]
        : []),
    ],
  },
  {
    label: "Edit",
    items: [
      {
        id: "undo",
        label: "Undo",
        keys: "mod+z",
        when: () => !!session()?.history.past.length,
        run: () => undo(),
      },
      {
        id: "redo",
        label: "Redo",
        keys: "mod+shift+z",
        when: () => !!session()?.history.future.length,
        run: () => redo(),
      },
      "-",
      { id: "cut", label: "Cut", keys: "mod+x", run: a.cut },
      { id: "copy", label: "Copy", keys: "mod+c", run: () => void a.copy() },
      {
        id: "copyMerged",
        label: "Copy everything visible",
        keys: "mod+shift+c",
        run: () => void a.copy(true),
      },
      { id: "paste", label: "Paste", keys: "mod+v", run: () => void paste() },
      "-",
      {
        id: "fillFront",
        label: "Fill with front color",
        keys: "alt+backspace",
        run: () => a.fillWith(get().fg),
      },
      {
        id: "fillBack",
        label: "Fill with back color",
        keys: "mod+backspace",
        run: () => a.fillWith(get().bg),
      },
      { id: "clear", label: "Clear", keys: "delete", run: () => a.clearPixels() },
    ],
  },
  {
    label: "Image",
    items: [
      {
        id: "imageSize",
        label: "Resize image…",
        keys: "mod+alt+i",
        run: show({ type: "imageSize" }),
      },
      {
        id: "canvasSize",
        label: "Resize canvas…",
        keys: "mod+alt+c",
        run: show({ type: "canvasSize" }),
      },
      {
        id: "cropSelection",
        label: "Crop to selection",
        when: hasSelection,
        run: a.cropToSelection,
      },
      { id: "trim", label: "Trim transparent edges", run: a.trimImage },
      "-",
      { id: "rotateRight", label: "Rotate right", run: () => a.rotateImage(90) },
      { id: "rotateLeft", label: "Rotate left", run: () => a.rotateImage(-90) },
      { id: "rotateHalf", label: "Rotate 180°", run: () => a.rotateImage(180) },
      { id: "flipImageX", label: "Flip left to right", run: () => a.flipImage("x") },
      { id: "flipImageY", label: "Flip top to bottom", run: () => a.flipImage("y") },
      "-",
      { id: "flatten", label: "Flatten image", run: a.flattenAll },
    ],
  },
  {
    label: "Layer",
    items: [
      { id: "newLayer", label: "New layer", keys: "mod+shift+n", run: a.addEmptyLayer },
      { id: "duplicate", label: "Duplicate layer", when: () => !!layer(), run: a.duplicateLayer },
      {
        id: "fromSelection",
        label: "Copy selection to new layer",
        keys: "mod+j",
        when: () => !!layer(),
        run: a.layerFromSelection,
      },
      {
        id: "group",
        label: "Group layers",
        keys: "mod+g",
        when: () => !!layer(),
        run: a.groupLayers,
      },
      {
        id: "ungroup",
        label: "Ungroup",
        keys: "mod+shift+g",
        when: () => layer()?.kind === "group",
        run: a.ungroupLayers,
      },
      { id: "newGroup", label: "New empty group", run: a.addEmptyGroup },
      {
        id: "deleteLayer",
        label: "Delete layer",
        when: () => !!layer(),
        run: () => a.deleteLayer(),
      },
      "-",
      { id: "addMask", label: "Add mask", when: () => !!layer() && !layer()!.mask, run: a.addMask },
      { id: "invertMask", label: "Invert mask", when: () => !!layer()?.mask, run: a.invertMask },
      {
        id: "rasterize",
        label: "Convert to pixels",
        when: () => ["text", "shape"].includes(layer()?.kind ?? ""),
        run: () => a.rasterizeLayer(),
      },
      "-",
      { id: "flipLayerX", label: "Flip layer left to right", run: () => a.flipLayer("x") },
      { id: "flipLayerY", label: "Flip layer top to bottom", run: () => a.flipLayer("y") },
      { id: "centerLayer", label: "Center layer", run: a.centerLayer },
      { id: "fitLayer", label: "Fit layer to image", run: a.fitLayer },
      "-",
      { id: "layerUp", label: "Move layer up", keys: "mod+]", run: () => a.nudgeLayerOrder(1) },
      {
        id: "layerDown",
        label: "Move layer down",
        keys: "mod+[",
        run: () => a.nudgeLayerOrder(-1),
      },
      { id: "mergeDown", label: "Merge down", keys: "mod+shift+e", run: a.mergeDown },
      {
        id: "mergeGroup",
        label: "Merge group",
        when: () => layer()?.kind === "group",
        run: a.mergeGroup,
      },
      { id: "stamp", label: "Merge visible to new layer", run: a.stampVisible },
    ],
  },
  {
    label: "Select",
    items: [
      { id: "selectAll", label: "Select all", keys: "mod+a", run: a.selectEverything },
      { id: "deselect", label: "Deselect", keys: "mod+d", when: hasSelection, run: a.deselect },
      {
        id: "invertSelection",
        label: "Invert selection",
        keys: "mod+shift+i",
        run: a.invertSelected,
      },
      {
        id: "selectLayer",
        label: "Select layer contents",
        when: () => !!layer() && layer()!.kind !== "adjustment",
        run: () => a.selectLayerShape(layer()!.id),
      },
      "-",
      {
        id: "feather",
        label: "Soften edges…",
        when: hasSelection,
        run: amount("Soften selection edges", "Radius", 8, 250, (n) =>
          a.changeSelection("Soften selection", (s) => sel.feather(s, n)),
        ),
      },
      {
        id: "grow",
        label: "Grow…",
        when: hasSelection,
        run: amount("Grow selection", "Grow by", 4, 250, (n) =>
          a.changeSelection("Grow selection", (s) => sel.resizeSelection(s, n)),
        ),
      },
      {
        id: "shrink",
        label: "Shrink…",
        when: hasSelection,
        run: amount("Shrink selection", "Shrink by", 4, 250, (n) =>
          a.changeSelection("Shrink selection", (s) => sel.resizeSelection(s, -n)),
        ),
      },
    ],
  },
  {
    label: "Adjust",
    items: ADJUSTMENT_TYPES.map((t) => ({
      id: `adjust-${t}`,
      label: ADJUSTMENTS[t].label,
      keys: (
        { levels: "mod+l", curves: "mod+m", hueSat: "mod+u", invert: "mod+i" } as Record<
          string,
          string
        >
      )[t],
      run: () => a.addAdjustment(t),
    })),
  },
  {
    label: "Filter",
    items: (["Blur", "Sharpen", "Noise", "Light", "Stylize"] as const).map((g) => ({
      label: g,
      items: FILTER_TYPES.filter((t) => FILTERS[t].group === g).map((t) => ({
        id: `filter-${t}`,
        label: `${FILTERS[t].label}…`,
        run: () => {
          if (a.editTarget()) set({ dialog: { type: "filter", filter: t } });
        },
      })),
    })),
  },
  {
    label: "View",
    items: [
      {
        id: "zoomIn",
        label: "Zoom in",
        keys: "mod+=",
        run: () => zoomTo(session()!.view.zoom * 1.5),
      },
      {
        id: "zoomOut",
        label: "Zoom out",
        keys: "mod+-",
        run: () => zoomTo(session()!.view.zoom / 1.5),
      },
      { id: "fit", label: "Fit on screen", keys: "mod+0", run: () => fitView() },
      {
        id: "actual",
        label: "Actual size",
        keys: "mod+1",
        run: () => zoomTo(1 / devicePixelRatio),
      },
      "-",
      {
        label: "Appearance",
        items: [
          { id: "themeSystem", label: "Same as this computer", doc: false, run: theme("system") },
          { id: "themeLight", label: "Light", doc: false, run: theme("light") },
          { id: "themeDark", label: "Dark", doc: false, run: theme("dark") },
        ],
      },
    ],
  },
  {
    label: "Help",
    items: [
      {
        id: "palette",
        label: "Find a command…",
        keys: "mod+k",
        doc: false,
        run: show({ type: "palette" }),
      },
      {
        id: "shortcuts",
        label: "Keyboard shortcuts",
        keys: "mod+/",
        doc: false,
        run: show({ type: "shortcuts" }),
      },
      { id: "about", label: "About WillaShop", doc: false, run: show({ type: "about" }) },
    ],
  },
];

const flat = (items: MenuEntry[], path: string): (Command & { path: string })[] =>
  items.flatMap((i) =>
    i === "-" ? [] : "items" in i ? flat(i.items, `${path}, ${i.label}`) : [{ ...i, path }],
  );
export const COMMANDS = MENUS.flatMap((m) => flat(m.items, m.label));

export const isMac = /Mac/.test(navigator.platform);
const NAMES: Record<string, string> = {
  mod: isMac ? "⌘" : "Ctrl",
  shift: isMac ? "⇧" : "Shift",
  alt: isMac ? "⌥" : "Alt",
  backspace: isMac ? "⌫" : "Backspace",
  delete: "Delete",
};
export const keyLabel = (keys: string): string =>
  keys
    .split("+")
    .map((k) => NAMES[k] ?? k.toUpperCase())
    .join(isMac ? "" : "+");

export function enabled(c: Command): boolean {
  const { dialog, busy } = get();
  if (busy) return false;
  // While a filter is open, only the view may change.
  if (dialog?.type === "filter" && !["zoomIn", "zoomOut", "fit", "actual"].includes(c.id))
    return false;
  return (c.doc === false || !!session()) && (c.when?.() ?? true);
}
export const runCommand = (c: Command) => {
  if (enabled(c)) c.run();
};

function match(keys: string, e: KeyboardEvent): boolean {
  const parts = keys.split("+"),
    key = parts.pop()!;
  if ((e.ctrlKey || e.metaKey) !== parts.includes("mod") || e.altKey !== parts.includes("alt"))
    return false;
  if (e.shiftKey !== parts.includes("shift") && !(key === "=" && e.key === "+")) return false;
  if (key === "delete") return e.key === "Delete" || e.key === "Backspace";
  const typed = e.key.toLowerCase();
  // Alt and Shift change the typed character, so letters are also matched by their key.
  return (
    typed === key ||
    (key === "=" && typed === "+") ||
    (/^[a-z]$/.test(key) && e.code === `Key${key.toUpperCase()}`) ||
    (key === "[" && e.code === "BracketLeft") ||
    (key === "]" && e.code === "BracketRight")
  );
}

const TYPING = "input:not([type=range]):not([type=checkbox]), textarea, select, [contenteditable]";

export function handleKey(e: KeyboardEvent) {
  const target = e.target as HTMLElement;
  if (target.closest?.("dialog")) return;
  const typing = !!target.closest?.(TYPING);
  const command = COMMANDS.find((c) => c.keys && match(c.keys, e));
  if (command) {
    // Text fields keep their own editing keys, and paste is handled by the paste event.
    if (
      typing &&
      [
        "undo",
        "redo",
        "cut",
        "copy",
        "paste",
        "selectAll",
        "clear",
        "fillFront",
        "fillBack",
      ].includes(command.id)
    )
      return;
    if (command.id === "paste") return;
    e.preventDefault();
    if (!e.repeat || ["undo", "redo", "zoomIn", "zoomOut"].includes(command.id))
      runCommand(command);
    return;
  }
  if (typing || e.ctrlKey || e.metaKey) return;
  const { tool, dialog, busy } = get(),
    s = session();
  if (e.key === "Escape") {
    if (dialog?.type === "filter") set({ dialog: null });
    else if (polygon.points.length) cancelPolygon();
    else if (s?.crop) finishCrop(false);
    else if (hasSelection()) a.deselect();
    return;
  }
  if (!s || dialog || busy || target.closest?.("[role=menu], [popover], [role=slider]")) return;
  if (e.key === "Enter") {
    if (s.crop) finishCrop(true);
    else if (polygon.points.length) closePolygon();
    return;
  }
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
    e.key
  ];
  if (arrow) {
    if (tool !== "move" || target.matches("input")) return;
    e.preventDefault();
    const n = e.shiftKey ? 10 : 1;
    a.nudge(arrow[0] * n, arrow[1] * n);
    return;
  }
  if (e.altKey) return;
  const brush = get().brushes[tool as BrushTool];
  if (brush && (e.key === "[" || e.key === "]")) {
    const step = Math.max(1, Math.round(brush.size * 0.12));
    setBrush(tool as BrushTool, {
      size: Math.min(1000, Math.max(1, brush.size + (e.key === "]" ? step : -step))),
    });
  } else if (brush && (e.key === "{" || e.key === "}"))
    setBrush(tool as BrushTool, {
      hardness: Math.min(
        1,
        Math.max(0, Math.round((brush.hardness + (e.key === "}" ? 0.1 : -0.1)) * 10) / 10),
      ),
    });
  else if (brush && /^[0-9]$/.test(e.key))
    setBrush(tool as BrushTool, { opacity: e.key === "0" ? 1 : Number(e.key) / 10 });
  else if (e.key.toLowerCase() === "x") set((st) => ({ fg: st.bg, bg: st.fg }));
  else {
    const t = TOOLS.find((x) => x.key === e.key.toLowerCase());
    if (t) set({ tool: t.id });
  }
}

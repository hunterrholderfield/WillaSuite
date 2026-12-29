import { finishPen } from "../canvas/tools";
import { find, isLayer } from "../model/tree";
import { isShape } from "../model/types";
import * as a from "./actions";
import { get, redo, type State, select, set, setTool, type Tool, undo } from "./store";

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
const some = (n: number) => (s: State) => s.sel.filter((id) => !isLayer(s.doc, id)).length >= n;
const types = (test: (n: NonNullable<ReturnType<typeof find>>) => boolean) => (s: State) =>
  s.sel.some((id) => {
    const n = find(s.doc, id);
    return !!n && !isLayer(s.doc, id) && test(n);
  });
const toggle = (k: "snap" | "grid" | "rulers" | "outline") => ({
  run: () => set({ [k]: !get()[k] }),
  checked: (s: State) => s[k],
});
const anchorsPicked = (s: State) => s.anchors.length > 0;

export const TOOL_LIST: { tool: Tool; label: string; key: string; hint: string }[] = [
  {
    tool: "select",
    label: "Select",
    key: "v",
    hint: "Drag to move. Double-click a group to work inside it. Alt-drag copies.",
  },
  {
    tool: "nodes",
    label: "Edit points",
    key: "a",
    hint: "Drag points and handles. Double-click an outline to add a point. Alt-click switches corner and smooth.",
  },
  {
    tool: "pen",
    label: "Pen",
    key: "p",
    hint: "Click for corners, drag for curves. Click the first point to close, or press Enter to stop.",
  },
  {
    tool: "pencil",
    label: "Pencil",
    key: "n",
    hint: "Draw freely. End near the start to close the shape.",
  },
  {
    tool: "line",
    label: "Line",
    key: "l",
    hint: "Drag to draw a line. Shift keeps it to 45 degree steps.",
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
    tool: "star",
    label: "Star",
    key: "s",
    hint: "Drag to draw. Change points and depth in the panel.",
  },
  {
    tool: "text",
    label: "Text",
    key: "t",
    hint: "Click to place text, or click existing text to change it. Escape finishes.",
  },
  {
    tool: "gradient",
    label: "Gradient",
    key: "g",
    hint: "Drag across the selected object to set where its gradient starts and ends.",
  },
  {
    tool: "picker",
    label: "Pick style",
    key: "i",
    hint: "Click an object to copy its fill and stroke to the selection.",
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

const tools: Command[] = TOOL_LIST.map((t) => ({
  id: `tool.${t.tool}`,
  label: `${t.label} tool`,
  key: t.key,
  run: () => setTool(t.tool),
  checked: (s) => s.tool === t.tool,
}));
const c = (
  id: string,
  label: string,
  key: string | undefined,
  run: () => void,
  enabled?: Command["enabled"],
  checked?: Command["checked"],
): Command => ({ id, label, key, run, enabled, checked });
const t = (
  id: string,
  label: string,
  key: string | undefined,
  k: Parameters<typeof toggle>[0],
): Command => ({ id, label, key, ...toggle(k) });

/** The menus. "-" draws a line between groups. */
export const MENUS: { title: string; items: (Command | "-")[] }[] = [
  {
    title: "File",
    items: [
      c("new", "New drawing…", "mod+n", () => set({ dialog: "new" })),
      c("open", "Open…", "mod+o", () => void a.open()),
      c("place", "Place image or SVG…", "mod+shift+p", () => void a.place()),
      "-",
      c("save", "Save", "mod+s", () => void a.save()),
      c("saveAs", "Save as…", "mod+shift+s", () => void a.save(true)),
      c("export", "Export…", "mod+e", () => set({ dialog: "export" })),
    ],
  },
  {
    title: "Edit",
    items: [
      c("undo", "Undo", "mod+z", undo, (s) => s.past.length > 0),
      c("redo", "Redo", "mod+shift+z", redo, (s) => s.future.length > 0),
      "-",
      c("cut", "Cut", "mod+x", a.cut, some(1)),
      c("copy", "Copy", "mod+c", a.copy, some(1)),
      c("paste", "Paste", "mod+v", () => a.paste()),
      c("pasteInPlace", "Paste in place", "mod+shift+v", () => a.paste(true)),
      c("duplicate", "Duplicate", "mod+d", () => a.duplicate(), some(1)),
      c("delete", "Delete", "delete", a.deleteSelection, (s) => s.sel.length > 0),
      "-",
      c("selectAll", "Select all", "mod+a", a.selectAll),
      c("selectNone", "Select nothing", "mod+shift+a", () => select([])),
      c("sameFill", "Select same fill", undefined, () => a.selectSame("fill"), some(1)),
      c("sameStroke", "Select same stroke", undefined, () => a.selectSame("stroke"), some(1)),
    ],
  },
  {
    title: "Object",
    items: [
      c("group", "Group", "mod+g", a.group, some(1)),
      c(
        "ungroup",
        "Ungroup",
        "mod+shift+g",
        a.ungroup,
        types((n) => n.type === "group"),
      ),
      "-",
      c("front", "Bring to front", "mod+shift+]", () => a.reorder("front"), some(1)),
      c("forward", "Bring forward", "mod+]", () => a.reorder("forward"), some(1)),
      c("backward", "Send backward", "mod+[", () => a.reorder("backward"), some(1)),
      c("back", "Send to back", "mod+shift+[", () => a.reorder("back"), some(1)),
      "-",
      c("flipX", "Flip left to right", "shift+h", () => a.flip("x"), some(1)),
      c("flipY", "Flip top to bottom", "shift+v", () => a.flip("y"), some(1)),
      "-",
      c("clip", "Clip to top shape", "mod+7", a.makeClip, some(2)),
      c(
        "unclip",
        "Release clip",
        "mod+alt+7",
        a.releaseClip,
        types((n) => n.type === "group" && n.clip),
      ),
      "-",
      c("lock", "Lock", "mod+l", () => a.toggleFlag(get().sel, "locked"), some(1)),
      c("hide", "Hide", "mod+3", () => a.toggleFlag(get().sel, "visible"), some(1)),
      c("unlockAll", "Unlock everything", "mod+shift+l", () => a.showAll("locked")),
      c("showAll", "Show everything", "mod+shift+3", () => a.showAll("visible")),
    ],
  },
  {
    title: "Path",
    items: [
      c("unite", "Merge shapes", "mod+alt+u", () => a.boolean("unite"), some(1)),
      c("subtract", "Cut out upper shapes", "mod+alt+s", () => a.boolean("subtract"), some(1)),
      c("intersect", "Keep the overlap", "mod+alt+i", () => a.boolean("intersect"), some(1)),
      c("exclude", "Remove the overlap", "mod+alt+x", () => a.boolean("exclude"), some(1)),
      c("divide", "Split into pieces", "mod+alt+d", () => a.boolean("divide"), some(1)),
      "-",
      c(
        "toPath",
        "Convert to path",
        "mod+shift+c",
        a.convertToPath,
        types((n) => n.type === "group" || (isShape(n) && n.type !== "path")),
      ),
      c("join", "Join or close path", "mod+j", a.joinPaths, some(1)),
      c("cutPath", "Cut at point", "shift+c", a.cutAtAnchor, (s) => s.anchors.length === 1),
      c("corner", "Make points corners", "shift+k", () => a.setAnchorKind("corner"), anchorsPicked),
      c("smooth", "Make points smooth", "shift+s", () => a.setAnchorKind("smooth"), anchorsPicked),
      "-",
      c("compound", "Combine into one path", "mod+8", a.compound, some(2)),
      c(
        "uncompound",
        "Break path apart",
        "mod+alt+8",
        a.releaseCompound,
        types((n) => n.type === "path" && n.subs.length > 1),
      ),
    ],
  },
  {
    title: "View",
    items: [
      c("zoomIn", "Zoom in", "mod+=", () => a.zoomAt(get().view.z * 1.4)),
      c("zoomOut", "Zoom out", "mod+-", () => a.zoomAt(get().view.z / 1.4)),
      c("zoom100", "Actual size", "mod+1", () => a.zoomAt(1)),
      c("zoomFit", "Fit boards in window", "mod+0", a.zoomBoards),
      c("zoomSel", "Fit selection in window", "mod+2", a.zoomSelection, (s) => s.sel.length > 0),
      "-",
      t("outline", "Outlines only", "mod+alt+o", "outline"),
      t("rulers", "Rulers", "mod+r", "rulers"),
      t("grid", "Grid", "mod+'", "grid"),
      t("snap", "Snap to objects, guides and grid", "mod+;", "snap"),
      c("clearGuides", "Clear guides", undefined, a.clearGuides, (s) => s.doc.guides.length > 0),
    ],
  },
  {
    title: "Help",
    items: [
      c("commands", "Find a command…", "mod+k", () => set({ dialog: "commands" })),
      c("shortcuts", "Keyboard shortcuts", "shift+?", () => set({ dialog: "shortcuts" })),
      c("about", "About WillaDraw", undefined, () => set({ dialog: "about" })),
    ],
  },
];
const extra: Command[] = [
  c("swap", "Swap fill and stroke", "shift+x", a.swapPaints),
  c("finishPen", "Finish path", "enter", finishPen, (s) => !!s.pen),
  c("addLayer", "New layer", "mod+shift+n", a.addLayer),
  c("addBoard", "New board", undefined, a.addBoard),
  c("fitBoard", "Fit board to artwork", undefined, a.fitBoardToArt),
];
export const COMMANDS: Command[] = [
  ...MENUS.flatMap((m) => m.items.filter((i): i is Command => i !== "-")),
  ...tools,
  ...extra,
];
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
      } as Record<string, string>
    )[e.code];
  const key = e.key.toLowerCase();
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
          }) as Record<string, string>
        )[k] ?? k.toUpperCase(),
    );
  return parts.join(isMac ? "" : "+");
};

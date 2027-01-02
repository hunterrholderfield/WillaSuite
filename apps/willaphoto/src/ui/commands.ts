import { pick } from "../model/edits";
import { flipped, turned } from "../model/geometry";
import type { Edits } from "../model/types";
import {
  ask,
  change,
  chooseAll,
  chooseNone,
  duplicate,
  edit,
  editPatch,
  redo,
  setTool,
  show,
  spread,
  step,
  undo,
} from "../state/actions";
import { currentPhoto, get, keptEdits, say, set, targets, visible } from "../state/store";
import { flag, rate, tag } from "./marks";

export const mac = /Mac/.test(navigator.platform);
const mod = mac ? "⌘" : "Ctrl+";
const shift = mac ? "⇧" : "Shift+";

const copyEdits = () => {
  const p = currentPhoto(get()) ?? get().photos.get(get().selected[0]);
  if (!p) return;
  set({
    copied: { edits: pick(keptEdits(p), get().settings.parts), raw: p.raw },
  });
  say("Copied the edits.");
};

const pasteEdits = () => {
  const { copied } = get(),
    ids = targets(get());
  if (!copied) return say("Copy the edits of a photo first.");
  if (!ids.length) return;
  spread(ids, copied.edits, "Paste edits");
  if (ids.length > 1) say(`Pasted to ${ids.length} photos.`);
};

/** Gives every picked photo the edits of the one on screen. */
export const matchPicked = () => {
  const s = get(),
    p = currentPhoto(s),
    others = s.selected.filter((id) => id !== p?.id);
  if (!p || !others.length) return;
  const part: Partial<Edits> = pick(keptEdits(p), s.settings.parts);
  spread(others, part, "Match edits");
  say(`Gave the same edits to ${others.length === 1 ? "1 photo" : `${others.length} photos`}.`);
};

/** Turns photos, also several at once from the grid. */
export const turn = (by: number) => {
  const s = get();
  change(
    targets(s).flatMap((id) => {
      const p = s.photos.get(id);
      if (!p) return [];
      return [{ id, patch: editPatch(p, turned(keptEdits(p), by)) }];
    }),
    "Rotate",
    "turn",
  );
};
export const mirror = (way: "x" | "y") => {
  const s = get();
  change(
    targets(s).flatMap((id) => {
      const p = s.photos.get(id);
      if (!p) return [];
      return [{ id, patch: editPatch(p, flipped(keptEdits(p), way)) }];
    }),
    "Flip",
  );
};

export interface Command {
  name: string;
  /** As in KeyboardEvent.key, in lower case, with `mod+` and `shift+` in front. */
  keys: string[];
  show: string;
  group: "Library" | "Sorting out" | "Editing" | "Everywhere";
  run: () => void;
  /** False leaves the key to others. */
  when?: () => boolean;
}

const inEdit = () => get().screen === "edit";
const has = () => targets(get()).length > 0;
const row = (by: number) => {
  // Goes to the photo above or below, which depends on how the rows fell.
  const now = document.querySelector<HTMLElement>(".tile.is-active");
  if (!now) return step(by);
  const a = now.getBoundingClientRect(),
    middle = a.left + a.width / 2,
    ahead = [...document.querySelectorAll<HTMLElement>(".tile")]
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => (by > 0 ? r.top > a.bottom - 1 : r.bottom < a.top + 1));
  if (!ahead.length) return;
  const edge =
      by > 0 ? Math.min(...ahead.map((x) => x.r.top)) : Math.max(...ahead.map((x) => x.r.top)),
    best = ahead
      .filter((x) => Math.abs(x.r.top - edge) < 2)
      .reduce((p, c) =>
        Math.abs(c.r.left + c.r.width / 2 - middle) < Math.abs(p.r.left + p.r.width / 2 - middle)
          ? c
          : p,
      ),
    list = visible(get()),
    from = list.findIndex((p) => p.id === get().current),
    to = list.findIndex((p) => p.id === Number(best.el.dataset.id));
  step(to - from);
};

const toggleBefore = (to: "on" | "split") => set((s) => ({ before: s.before === to ? "off" : to }));

export const commands: Command[] = [
  { name: "Show the grid", keys: ["g"], show: "G", group: "Everywhere", run: () => show("grid") },
  {
    name: "Show one photo",
    keys: ["enter"],
    show: "Enter",
    group: "Library",
    run: () => show(get().screen === "one" ? "grid" : "one"),
    when: () => get().screen === "grid" || get().screen === "one",
  },
  { name: "Compare", keys: ["c"], show: "C", group: "Library", run: () => show("compare") },
  { name: "Edit", keys: ["e"], show: "E", group: "Everywhere", run: () => show("edit") },
  {
    name: "Next photo",
    keys: ["arrowright", "shift+arrowright"],
    show: "→",
    group: "Everywhere",
    run: () => step(1),
  },
  {
    name: "Previous photo",
    keys: ["arrowleft", "shift+arrowleft"],
    show: "←",
    group: "Everywhere",
    run: () => step(-1),
  },
  {
    name: "Row above",
    keys: ["arrowup"],
    show: "↑",
    group: "Library",
    run: () => row(-1),
    when: () => get().screen === "grid",
  },
  {
    name: "Row below",
    keys: ["arrowdown"],
    show: "↓",
    group: "Library",
    run: () => row(1),
    when: () => get().screen === "grid",
  },
  {
    name: "Select all",
    keys: ["mod+a"],
    show: `${mod}A`,
    group: "Library",
    run: chooseAll,
  },
  {
    name: "Select nothing",
    keys: ["mod+d"],
    show: `${mod}D`,
    group: "Library",
    run: chooseNone,
  },
  {
    name: "Search",
    keys: ["mod+f", "/"],
    show: `${mod}F`,
    group: "Library",
    run: () => {
      show("grid");
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>("#search")?.focus());
    },
  },
  ...[1, 2, 3, 4, 5].map(
    (n): Command => ({
      name: n === 1 ? "1 star" : `${n} stars`,
      keys: [String(n)],
      show: String(n),
      group: "Sorting out",
      run: () => rate(n),
    }),
  ),
  { name: "No stars", keys: ["0"], show: "0", group: "Sorting out", run: () => rate(0) },
  { name: "Pick", keys: ["p"], show: "P", group: "Sorting out", run: () => flag(1) },
  { name: "Reject", keys: ["x"], show: "X", group: "Sorting out", run: () => flag(-1) },
  { name: "Clear flag", keys: ["u"], show: "U", group: "Sorting out", run: () => flag(0) },
  ...["Red", "Yellow", "Green", "Blue"].map(
    (name, i): Command => ({
      name: `${name} label`,
      keys: [String(i + 6)],
      show: String(i + 6),
      group: "Sorting out",
      run: () => {
        const p = currentPhoto(get());
        tag(p?.label === i + 1 ? 0 : i + 1);
      },
    }),
  ),
  {
    name: "Remove from the library",
    keys: ["delete", "mod+backspace"],
    show: mac ? "⌘⌫" : "Delete",
    group: "Sorting out",
    run: () => ask({ kind: "remove", ids: targets(get()) }),
    when: () => has() && !(inEdit() && (get().mask !== null || get().heal !== null)),
  },
  {
    name: "Remove the chosen mask or repair",
    keys: ["delete", "backspace"],
    show: mac ? "⌫" : "Delete",
    group: "Editing",
    run: () => {
      const { mask, heal } = get();
      if (mask !== null)
        edit((e) => ({ masks: e.masks.filter((m) => m.id !== mask) }), "Remove mask");
      if (heal !== null)
        edit((e) => ({ heals: e.heals.filter((h) => h.id !== heal) }), "Remove repair");
      set({ mask: null, heal: null });
    },
    when: () => inEdit() && (get().mask !== null || get().heal !== null),
  },
  { name: "Undo", keys: ["mod+z"], show: `${mod}Z`, group: "Everywhere", run: undo },
  {
    name: "Redo",
    keys: ["mod+shift+z", "mod+y"],
    show: `${mod}${shift}Z`,
    group: "Everywhere",
    run: redo,
  },
  {
    name: "Copy edits",
    keys: ["mod+c"],
    show: `${mod}C`,
    group: "Editing",
    run: copyEdits,
    when: has,
  },
  {
    name: "Choose which edits to copy",
    keys: ["mod+shift+c"],
    show: `${mod}${shift}C`,
    group: "Editing",
    run: () => ask({ kind: "parts", use: "copy" }),
    when: has,
  },
  { name: "Paste edits", keys: ["mod+v"], show: `${mod}V`, group: "Editing", run: pasteEdits },
  {
    name: "Another version",
    keys: ["mod+'"],
    show: `${mod}'`,
    group: "Editing",
    run: duplicate,
  },
  { name: "Rotate left", keys: ["["], show: "[", group: "Editing", run: () => turn(-1), when: has },
  { name: "Rotate right", keys: ["]"], show: "]", group: "Editing", run: () => turn(1), when: has },
  {
    name: "Before",
    keys: ["\\"],
    show: "\\",
    group: "Editing",
    run: () => toggleBefore("on"),
    when: inEdit,
  },
  {
    name: "Before and after side by side",
    keys: ["y"],
    show: "Y",
    group: "Editing",
    run: () => toggleBefore("split"),
    when: inEdit,
  },
  {
    name: "Show lost shadows and highlights",
    keys: ["j"],
    show: "J",
    group: "Editing",
    run: () => set((s) => ({ clipping: !s.clipping })),
    when: inEdit,
  },
  ...(
    [
      ["Adjust", "a", "adjust"],
      ["Crop", "r", "crop"],
      ["Masks", "m", "masks"],
      ["Repair", "q", "heal"],
      ["Looks", "l", "presets"],
      ["Details", "i", "info"],
    ] as const
  ).map(
    ([name, key, tool]): Command => ({
      name: `${name} tools`,
      keys: [key],
      show: key.toUpperCase(),
      group: "Editing",
      run: () => setTool(tool),
      when: inEdit,
    }),
  ),
  {
    name: "Export",
    keys: ["mod+e", "mod+shift+e"],
    show: `${mod}E`,
    group: "Everywhere",
    run: () => ask({ kind: "export", ids: targets(get()) }),
    when: has,
  },
  {
    name: "Settings",
    keys: ["mod+,"],
    show: `${mod},`,
    group: "Everywhere",
    run: () => ask({ kind: "settings" }),
  },
  {
    name: "All shortcuts",
    keys: ["?", "shift+?", "f1"],
    show: "?",
    group: "Everywhere",
    run: () => ask({ kind: "keys" }),
  },
  {
    name: "Back",
    keys: ["escape"],
    show: "Esc",
    group: "Everywhere",
    run: () => {
      const s = get();
      if (s.picking) set({ picking: null });
      else if (s.mask !== null || s.heal !== null) set({ mask: null, heal: null });
      else if (s.screen === "edit" && s.tool === "crop") setTool("adjust");
      else if (s.screen !== "grid") show("grid");
      else chooseNone();
    },
  },
];

const byName = new Map(commands.map((c) => [c.name, c]));
export const run = (name: string) => {
  const c = byName.get(name);
  if (!c) throw new Error(`No command ${name}`);
  c.run();
};
export const keysFor = (name: string) => byName.get(name)?.show;

export const onKey = (e: KeyboardEvent) => {
  const at = e.target as HTMLElement | null;
  if (get().dialog || e.altKey) return;
  const typing =
    at?.closest?.("textarea, select, [contenteditable]") ||
    (at instanceof HTMLInputElement && at.type !== "range" && at.type !== "checkbox");
  if (typing) return;
  // Arrow keys move a slider that has the focus, and Enter presses a button.
  if (at instanceof HTMLInputElement && e.key.startsWith("Arrow")) return;
  if (e.key === "Enter" && at?.closest?.("button:not(.tile)")) return;
  const held = (mac ? e.metaKey : e.ctrlKey) ? "mod+" : "";
  if (!held && (e.ctrlKey || e.metaKey)) return;
  const name = e.key.toLowerCase(),
    full = `${held}${e.shiftKey ? "shift+" : ""}${name}`,
    c = commands.find((c) => c.keys.includes(full) && (c.when?.() ?? true));
  if (!c) return;
  e.preventDefault();
  c.run();
};

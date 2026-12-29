import { sequenceLength } from "../core/time";
import {
  addMarker,
  clearMarks,
  copyEffects,
  copySelected,
  cutSelected,
  duplicateSelected,
  jumpToEdit,
  linkSelected,
  mark,
  nudgeSelected,
  paste,
  pasteEffects,
  placeMedia,
  removeSelected,
  removeTransition,
  selectAll,
  selectClips,
  splitAtPlayhead,
  toggleEnabled,
  trimToPlayhead,
} from "../state/actions";
import { openProject, saveProject } from "../state/document";
import {
  activeSequence,
  endGesture,
  get,
  redo,
  set,
  setFrame,
  type Tool,
  undo,
} from "../state/store";
import { pause, shuttle, step, togglePlay } from "../state/transport";
import { chooseMedia } from "./library/MediaPanel";
import { zoomBy, zoomToFit } from "./timeline/view";

export const TOOL_KEYS: Record<string, Tool> = {
  v: "select",
  c: "cut",
  b: "ripple",
  n: "roll",
  y: "slip",
  u: "slide",
  h: "hand",
};

/** Puts the clip viewer's file, or else the files selected in the media panel, on the timeline. */
export function placeSource(mode: "insert" | "overwrite") {
  const { viewer, sourceId, mediaSelection } = get();
  placeMedia(viewer === "source" && sourceId ? [sourceId] : mediaSelection, mode);
}

/** Everything the help window lists, in its order. */
export const HELP: { title: string; keys: [string, string][] }[] = [
  {
    title: "Playback",
    keys: [
      ["Space", "Play or stop"],
      ["J K L", "Backwards, stop, forwards. Press again to go faster"],
      ["Left Right", "One frame. With Shift, ten"],
      ["Up Down", "Previous or next cut"],
      ["Home End", "Start or end"],
      ["I O", "Mark in or out"],
      ["X", "Clear marks"],
      ["M", "Add a marker"],
    ],
  },
  {
    title: "Tools",
    keys: [
      ["V", "Select"],
      ["C", "Cut"],
      ["B", "Ripple trim"],
      ["N", "Roll"],
      ["Y", "Slip"],
      ["U", "Slide"],
      ["H", "Hand"],
      ["S", "Snapping"],
    ],
  },
  {
    title: "Editing",
    keys: [
      ["Ctrl K", "Cut at the playhead. With Shift, on every track"],
      ["Q W", "Trim the start or end to the playhead and close the gap"],
      ["Comma Period", "Insert or overwrite from the clip viewer"],
      ["Delete", "Remove. With Shift, close the gap"],
      ["Alt Left Right", "Nudge clips one frame. With Shift, ten"],
      ["Ctrl D", "Duplicate"],
      ["Ctrl Shift V", "Paste and push later clips along"],
      ["Ctrl Alt C V", "Copy or paste effects"],
      ["Ctrl L", "Link or unlink"],
      ["E", "Turn clips on or off"],
    ],
  },
  {
    title: "Files and view",
    keys: [
      ["Ctrl S", "Save"],
      ["Ctrl I", "Import files"],
      ["Ctrl E", "Export"],
      ["Minus Equals", "Zoom the timeline"],
      ["Backslash", "Fit the timeline"],
      ["Tab", "Switch between clip and sequence"],
    ],
  },
];

function toggleLink() {
  const { project, selection } = get();
  const seq = activeSequence(project);
  const chosen = [...seq.video, ...seq.audio]
    .flatMap((t) => t.clips)
    .filter((c) => selection.includes(c.id));
  linkSelected(!chosen.some((c) => c.linkId));
}

function remove(ripple: boolean) {
  const { transition } = get();
  if (transition) removeTransition(transition);
  else removeSelected(ripple);
}

export function toEnd() {
  pause();
  setFrame(sequenceLength(activeSequence(get().project)));
}
export function toStart() {
  pause();
  setFrame(0);
}

/** The action for a key press, or null when it means nothing here. */
function find(e: KeyboardEvent): (() => unknown) | null {
  const key = e.key.toLowerCase();
  const { shiftKey: shift, altKey: alt } = e;
  if (key === "f1") return () => set({ dialog: "help" });
  if (e.ctrlKey || e.metaKey) {
    // With Alt, some systems turn C and V into other letters, so go by the key itself.
    if (alt) {
      if (e.code === "KeyC") return copyEffects;
      if (e.code === "KeyV") return pasteEffects;
      return null;
    }
    switch (key) {
      case "z":
        return shift ? redo : undo;
      case "y":
        return redo;
      case "n":
        return () => set({ dialog: "welcome" });
      case "o":
        return openProject;
      case "i":
        return chooseMedia;
      case "e":
        return () => set({ dialog: "export" });
      case "x":
        return cutSelected;
      case "c":
        return copySelected;
      case "v":
        return () => paste(shift ? "insert" : "overwrite");
      case "d":
        return duplicateSelected;
      case "a":
        return shift ? () => selectClips([]) : selectAll;
      case "k":
        return () => splitAtPlayhead(shift);
      case "l":
        return toggleLink;
      case "r":
        return () => get().selection.length && set({ dialog: "speed" });
    }
    return null;
  }
  if (alt) {
    if (key === "arrowleft") return () => nudgeSelected(shift ? -10 : -1);
    if (key === "arrowright") return () => nudgeSelected(shift ? 10 : 1);
    return null;
  }
  switch (key) {
    case " ":
      return togglePlay;
    case "j":
      return () => shuttle(-1);
    case "k":
      return () => shuttle(0);
    case "l":
      return () => shuttle(1);
    case "arrowleft":
      return () => step(shift ? -10 : -1);
    case "arrowright":
      return () => step(shift ? 10 : 1);
    case "arrowup":
      return () => jumpToEdit(-1);
    case "arrowdown":
      return () => jumpToEdit(1);
    case "home":
      return toStart;
    case "end":
      return toEnd;
    case "i":
      return () => mark("in");
    case "o":
      return () => mark("out");
    case "x":
      return clearMarks;
    case "m":
      return () => addMarker();
    case "s":
      return () => set({ snap: !get().snap });
    case "e":
      return toggleEnabled;
    case "q":
      return () => trimToPlayhead("start", true);
    case "w":
      return () => trimToPlayhead("end", true);
    case ",":
      return () => placeSource("insert");
    case ".":
      return () => placeSource("overwrite");
    case "delete":
    case "backspace":
      return () => remove(shift);
    case "-":
      return () => zoomBy(1 / 1.5);
    case "=":
    case "+":
      return () => zoomBy(1.5);
    case "\\":
      return zoomToFit;
    case "escape":
      return () => {
        if (get().tool !== "select") set({ tool: "select" });
        else selectClips([]);
      };
  }
  const tool = TOOL_KEYS[key];
  return tool ? () => set({ tool }) : null;
}

const TYPING =
  "input:not([type=range],[type=checkbox],[type=radio],[type=color]), textarea, select";
const busy = () => document.querySelector("dialog[open]");

function down(e: KeyboardEvent) {
  tabbing = e.key === "Tab";
  // Saving works from inside text fields too, which keep other keys to themselves.
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    e.stopPropagation();
    if (!busy()) void saveProject(e.shiftKey);
  }
}

function press(e: KeyboardEvent) {
  if (e.defaultPrevented || busy()) return;
  const el = e.target as HTMLElement;
  if (el.closest?.(TYPING)) return;
  // A control reached with the keyboard keeps the keys that work it.
  if (tabbedTo === el) {
    if ([" ", "Enter", "Tab"].includes(e.key) && el.matches("button, [role], input")) return;
    if (e.key.startsWith("Arrow") && !e.altKey && el.matches("[role], input")) return;
  }
  if (e.key === "Tab" && !e.ctrlKey && !e.altKey && el === document.body && get().sourceId) {
    e.preventDefault();
    pause();
    return set({ viewer: get().viewer === "source" ? "sequence" : "source" });
  }
  const action = find(e);
  if (!action) return;
  e.preventDefault();
  void action();
}

/**
 * The control that was reached with the Tab key, if any. A control that was only clicked gives up
 * its keys, so that Space plays right after picking a clip. `:focus-visible` cannot tell the two
 * apart once a key has been pressed.
 */
let tabbedTo: EventTarget | null = null;
let tabbing = false;
const focused = (e: FocusEvent) => {
  // Arrow keys move focus within a list that was tabbed to.
  tabbedTo = tabbing || tabbedTo ? e.target : null;
};
const pointed = () => {
  tabbing = false;
  tabbedTo = null;
};

const up = () => endGesture();

export function listenForShortcuts() {
  window.addEventListener("keydown", down, true);
  window.addEventListener("keydown", press);
  window.addEventListener("keyup", up);
  window.addEventListener("focusin", focused);
  window.addEventListener("pointerdown", pointed, true);
  return () => {
    window.removeEventListener("keydown", down, true);
    window.removeEventListener("keydown", press);
    window.removeEventListener("keyup", up);
    window.removeEventListener("focusin", focused);
    window.removeEventListener("pointerdown", pointed, true);
  };
}

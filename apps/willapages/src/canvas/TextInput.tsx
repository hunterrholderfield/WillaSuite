import { useEffect, useRef } from "react";
import { findItem } from "../model/doc";
import { boundsOf, toPage } from "../model/geometry";
import * as st from "../model/story";
import { paraProps } from "../model/style";
import type { Para, TableItem } from "../model/types";
import { CH } from "../model/types";
import {
  addTableLine,
  currentCell,
  deleteText,
  insertParas,
  mapItems,
  patchStory,
  selectedParas,
  typeAtCaret,
} from "../state/actions";
import { breakMerge, edit, get, set, setCaret, useStore } from "../state/store";
import { caretAt, moveCaret } from "../text/caret";
import { layoutStory } from "../text/layout";
import { isDragging } from "./drag";
import { boardItem } from "./grips";
import { live, setLive, toScreen } from "./live";
import { editAt } from "./tools";

const MAC = /mac/i.test(navigator.platform);
type How = Parameters<typeof moveCaret>[3];

/** The column the caret aims for while going up and down through shorter lines. */
let goal: number | undefined;
/** Text copied here last, with its formatting. */
let copied: { text: string; paras: Para[] } | null = null;
let pastePlain = false;

/** Characters that only mean something inside a story become what other programs know. */
const outside = (paras: Para[]) =>
  paras
    .map(st.paraText)
    .join("\n")
    .replaceAll(CH.line, "\n")
    .replace(/[\uE000-\uE003]/g, "");
const cleaned = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2029]/g, "\n")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: these are what has to go.
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\uE000-\uF8FF]/g, "");

const place = () => {
  const { text, doc } = get();
  const story = text && doc.stories[text.story];
  return text && story ? { text, doc, story } : null;
};
const go = (how: How, extend: boolean) => {
  const at = place();
  if (!at) return;
  const { text, doc } = at,
    from = Math.min(text.anchor, text.focus),
    to = Math.max(text.anchor, text.focus);
  // Without Shift, left and right first go to that end of the selection.
  if (!extend && from !== to && (how === "left" || how === "right")) {
    goal = undefined;
    setCaret(text.story, how === "left" ? from : to);
    return;
  }
  const next = moveCaret(doc, layoutStory(doc, text.story), text.focus, how, goal);
  goal = how === "up" || how === "down" ? next.goalX : undefined;
  setCaret(text.story, extend ? text.anchor : next.at, next.at);
};
/** The start of the character before a place, or the end of the one after. */
const step = (dir: -1 | 1): number | null => {
  const at = place();
  if (!at) return null;
  const { p, o } = st.locate(at.story, at.text.focus),
    text = st.paraText(at.story.paras[p]);
  if (dir < 0 ? o === 0 : o === text.length) return at.text.focus + dir;
  const parts = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)];
  const hit =
    dir < 0 ? parts.findLast((s) => s.index < o)?.index : parts.find((s) => s.index > o)?.index;
  return at.text.focus - o + (hit ?? (dir < 0 ? 0 : text.length));
};
/** At the start of a list item: takes it out of the list. */
const leaveList = (onlyEmpty: boolean): boolean => {
  const at = place();
  if (!at || at.text.anchor !== at.text.focus) return false;
  const { p, o } = st.locate(at.story, at.text.focus),
    q = at.story.paras[p];
  if (o !== 0 || (onlyEmpty && st.paraLength(q)) || paraProps(at.doc, q).list === "none")
    return false;
  patchStory(at.text.story, (s) => ({
    ...s,
    paras: s.paras.map((r, i) => {
      if (i !== p) return r;
      const { list, left, first, ...over } = r.over;
      const plain = { ...r, over };
      return paraProps(at.doc, plain).list === "none"
        ? plain
        : { ...r, over: { ...over, list: "none" as const, left: 0, first: 0 } };
    }),
  }));
  return true;
};
const erase = (dir: -1 | 1, how?: How) => {
  const at = place();
  if (!at) return;
  if (at.text.anchor !== at.text.focus) return deleteText();
  if (dir < 0 && leaveList(false)) return;
  const to = how
    ? moveCaret(at.doc, layoutStory(at.doc, at.text.story), at.text.focus, how).at
    : step(dir);
  if (to !== null && to >= 0) deleteText(to === at.text.focus ? to + dir : to);
};

/** Makes the row of the edited cell tall enough for its text. */
const growRow = () => {
  const cell = place() && currentCell();
  if (!cell) return;
  const { table, row, col } = cell,
    id = table.cells[row][col].story;
  if (layoutStory(get().doc, id).overset === null) return;
  const tall = (d: ReturnType<typeof get>["doc"], h: number) =>
    mapItems(d, [table.id], (i) => {
      if (i.type !== "table") return i;
      const rows = i.rows.with(row, h);
      const next: TableItem = { ...i, rows, h: rows.reduce((a, b) => a + b, 0) };
      // A turned table grows without its top left corner moving.
      const a = toPage(i, { x: 0, y: 0 }),
        b = toPage(next, { x: 0, y: 0 });
      return { ...next, x: next.x + a.x - b.x, y: next.y + a.y - b.y };
    });
  const { doc, mergeKey } = get();
  let h = table.rows[row];
  for (let i = 0; i < 60; i++) {
    h += 6 + i * 2;
    const next = tall(doc, h),
      layout = layoutStory(next, id);
    if (layout.overset !== null) continue;
    // Now that all of it fits, its real height is known.
    const exact = Math.max(table.rows[row], layout.frames[0]?.height ?? h);
    const snug = tall(doc, exact);
    edit(() => (layoutStory(snug, id).overset === null ? snug : next), {}, mergeKey);
    return;
  }
};
const type = (text: string) => {
  if (!text) return;
  typeAtCaret(text);
  growRow();
};
/** Goes to the next or previous cell. After the last one comes a new row. */
const nextCell = (back: boolean): boolean => {
  const at = currentCell();
  if (!at || !get().text) return false;
  const cols = at.table.cols.length,
    n = at.row * cols + at.col + (back ? -1 : 1);
  if (n < 0) return true;
  if (n >= at.table.rows.length * cols) addTableLine("row");
  const table = findItem(get().doc, at.table.id);
  if (table?.type !== "table") return true;
  const row = Math.floor(n / cols),
    col = n % cols,
    story = table.cells[row][col].story;
  editAt(
    { item: table, story, key: `${table.id}/${row}/${col}` },
    0,
    st.storyLength(get().doc.stories[story]),
  );
  return true;
};

const MOVES: Record<string, How> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
  Home: "lineStart",
  End: "lineEnd",
};
/** Which movement a key asks for, following the habits of the system. */
export const movement = (
  e: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey">,
  mac: boolean,
): How | null => {
  const plain = MOVES[e.key];
  if (!plain) return null;
  const word = mac ? e.altKey : e.ctrlKey,
    far = mac ? e.metaKey : e.ctrlKey;
  if (e.key === "Home" || e.key === "End")
    return far ? (e.key === "Home" ? "start" : "end") : plain;
  if (mac && e.metaKey)
    return ({ left: "lineStart", right: "lineEnd", up: "start", down: "end" } as const)[
      plain as "left"
    ];
  if (word && plain === "left") return "wordLeft";
  if (word && plain === "right") return "wordRight";
  return e.metaKey || (!mac && e.altKey) ? null : plain;
};

/** Returns true when the key was for the text. Everything else is left to the app's commands. */
const press = (e: KeyboardEvent): boolean => {
  const mod = MAC ? e.metaKey : e.ctrlKey,
    how = movement(e, MAC);
  if (how) {
    go(how, e.shiftKey);
    return true;
  }
  goal = undefined;
  switch (e.key) {
    case "Backspace":
      erase(
        -1,
        MAC && e.metaKey ? "lineStart" : (MAC ? e.altKey : e.ctrlKey) ? "wordLeft" : undefined,
      );
      return true;
    case "Delete":
      erase(1, (MAC ? e.altKey : e.ctrlKey) ? "wordRight" : undefined);
      return true;
    case "Enter":
      if (mod || e.altKey) return false;
      if (e.shiftKey) type(CH.line);
      else if (!leaveList(true)) type("\n");
      return true;
    case "Tab":
      if (mod || e.altKey) return false;
      if (!nextCell(e.shiftKey) && !e.shiftKey) type("\t");
      return true;
  }
  if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "a") {
    const at = place();
    if (at) setCaret(at.text.story, 0, st.storyLength(at.story));
    return true;
  }
  return false;
};

/** Pans so that the caret can be seen, and puts the hidden field there for input methods. */
const follow = (area: HTMLTextAreaElement, reveal: boolean) => {
  const { text, doc, view, viewport: v } = get();
  const at = text && doc.stories[text.story] && caretAt(layoutStory(doc, text.story), text.focus);
  const item = at && findItem(doc, at.key.split("/")[0]);
  if (!at || !item) return;
  const on = boardItem(item);
  const r = boundsOf(
    [
      { x: at.x, y: at.top },
      { x: at.x, y: at.bottom },
    ].map((p) => toScreen(toPage(on, p))),
  );
  const over = (a: number, b: number, max: number) =>
    a < 48 ? 48 - a : b > max - 32 ? Math.max(max - 32 - b, 48 - a) : 0;
  const dx = over(r.x, r.x + r.w, v.w),
    dy = over(r.y, r.y + r.h, v.h);
  if (reveal && (dx || dy)) set({ view: { ...view, x: view.x + dx, y: view.y + dy } });
  const keep = (n: number, max: number) => Math.max(0, Math.min(max - 24, n));
  area.style.left = `${keep(r.x + (reveal ? dx : 0), v.w)}px`;
  area.style.top = `${keep(r.y + (reveal ? dy : 0), v.h)}px`;
  area.style.height = `${Math.max(12, Math.min(60, r.h))}px`;
};

/**
 * The hidden field that takes the keyboard while text on a page is edited. It is empty, or holds
 * the selected text, so that typing, input methods and the clipboard all work as in any field.
 */
export const TextInput = () => {
  const ref = useRef<HTMLTextAreaElement>(null);
  const editing = useStore((s) => !!s.text);
  useEffect(() => {
    const area = ref.current;
    if (!area) return;
    let from = 0,
      composing = false;
    const refill = () => {
      if (composing) return;
      const { text } = get();
      const some = !!text && text.anchor !== text.focus;
      const value = some ? outside(selectedParas()) || " " : "";
      if (area.value !== value) area.value = value;
      // Selecting also takes the focus, which may be in a panel.
      if (value && document.activeElement === area) area.select();
    };
    const keydown = (e: KeyboardEvent) => {
      if (!get().text) return;
      if (e.isComposing || composing || e.keyCode === 229) {
        e.stopPropagation();
        return;
      }
      if (press(e)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const key = e.key.toLowerCase(),
        mod = MAC ? e.metaKey : e.ctrlKey;
      // Characters, also those typed with AltGr or the Mac's Option key.
      const types =
        e.key.length === 1 &&
        ((!e.ctrlKey && !e.metaKey && (!e.altKey || MAC)) || e.getModifierState("AltGraph"));
      if (types || e.key === "Dead" || e.key === "Process") e.stopPropagation();
      else if (mod && !e.altKey && "cxv".includes(key)) {
        // The clipboard events that follow do the work.
        pastePlain = key === "v" && e.shiftKey;
        e.stopPropagation();
      }
    };
    const beforeInput = (e: InputEvent) => {
      // The field's own undo knows nothing of the document.
      if (e.inputType.startsWith("history") || e.inputType.startsWith("format")) e.preventDefault();
    };
    const input = () => {
      if (composing) return;
      const value = cleaned(area.value);
      area.value = "";
      if (get().text) type(value);
      refill();
    };
    const compose = (e: CompositionEvent) => {
      const { text } = get();
      if (!text) return;
      if (e.type === "compositionstart") {
        composing = true;
        from = Math.min(text.anchor, text.focus);
        if (text.anchor !== text.focus) deleteText();
        setLive({ composing: [from, from] });
        return;
      }
      // Each update takes the place of the one before it.
      const [a, b] = live.composing ?? [from, from];
      const look = text.look;
      set({ text: { ...text, anchor: a, focus: b, look } });
      if (e.data) typeAtCaret(e.data);
      else if (a !== b) deleteText();
      setLive({ composing: [a, a + e.data.length] });
      if (e.type === "compositionend") {
        composing = false;
        setLive({ composing: null });
        growRow();
        // Some browsers still send an input event after this one.
        area.value = "";
        setTimeout(refill);
      }
    };
    const clipboard = (e: ClipboardEvent) => {
      if (!get().text || !e.clipboardData) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type === "paste") {
        const text = cleaned(e.clipboardData.getData("text/plain"));
        breakMerge();
        if (copied && !pastePlain && text === cleaned(copied.text)) {
          insertParas(copied.paras);
          growRow();
        } else type(text);
        pastePlain = false;
        breakMerge();
        return;
      }
      const paras = selectedParas();
      if (!paras.length) return;
      copied = { text: outside(paras), paras };
      e.clipboardData.setData("text/plain", copied.text);
      if (e.type === "cut") {
        breakMerge();
        deleteText();
        breakMerge();
      }
    };
    /** After a click on a panel's button, typing still goes to the text. */
    const elsewhere = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (!get().text || get().dialog || t === area || e.key === "Escape") return;
      if (
        t.closest?.(
          "input, textarea, select, dialog, [contenteditable], [role=dialog], [role=menu], [role=menubar], [role=listbox], [role=slider]",
        )
      )
        return;
      if (t.closest?.("button, a, [role=option]") && /^(Enter| |Tab|Arrow.*|Home|End)$/.test(e.key))
        return;
      if (["Shift", "Alt", "Control", "Meta"].includes(e.key)) return;
      area.focus({ preventScroll: true });
      refill();
      keydown(e);
    };
    const focus = () => {
      const on = document.activeElement;
      const busy =
        on instanceof HTMLElement && on !== area && !!on.closest("input, textarea, select, dialog");
      if (get().text && !busy) {
        area.focus({ preventScroll: true });
        refill();
      }
    };
    const stop = useStore.subscribe((s, p) => {
      if (s.text && (s.text !== p.text || s.doc !== p.doc)) {
        if (!p.text || s.text.story !== p.text.story) focus();
        refill();
        follow(area, !isDragging());
      } else if (s.text && s.view !== p.view) follow(area, false);
      else if (!s.text && p.text) {
        area.value = "";
        if (document.activeElement === area) area.blur();
        if (composing) {
          composing = false;
          setLive({ composing: null });
        }
      }
    });
    const off = new AbortController(),
      { signal } = off;
    area.addEventListener("keydown", keydown, { signal });
    area.addEventListener("beforeinput", beforeInput, { signal });
    area.addEventListener("input", input, { signal });
    for (const k of ["compositionstart", "compositionupdate", "compositionend"] as const)
      area.addEventListener(k, compose, { signal });
    for (const k of ["copy", "cut", "paste"] as const)
      area.addEventListener(k, clipboard, { signal });
    window.addEventListener("keydown", elsewhere, { signal, capture: true });
    return () => {
      stop();
      off.abort();
    };
  }, []);
  return (
    <textarea
      ref={ref}
      className="cv-input"
      aria-label="Text on the page"
      aria-hidden={!editing}
      tabIndex={-1}
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      wrap="off"
    />
  );
};

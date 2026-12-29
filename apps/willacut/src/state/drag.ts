import type { PointerEvent as ReactPointerEvent } from "react";
import type { TitleSpec } from "../core/types";
import type { MediaFile } from "../engine/files";
import { importFiles } from "./actions";

/** Things that can be dragged from a panel onto the timeline. */
export type DragItem =
  | { type: "media"; ids: string[] }
  | { type: "title"; name: string; title: Partial<TitleSpec>; place?: { x?: number; y?: number } }
  | { type: "solid"; color: string }
  | { type: "adjust" }
  | { type: "effect"; id: string }
  | { type: "transition"; id: string };

/** The timeline, which shows what a drop would do and then does it. */
export interface DropTarget {
  /** `null` stands for system files, whose kind is not known yet. False when it cannot land here. */
  over(item: DragItem | null, x: number, y: number, insert: boolean): boolean;
  drop(item: DragItem, x: number, y: number, insert: boolean): void;
  leave(): void;
  contains(x: number, y: number): boolean;
}
let target: DropTarget | null = null;

/** Returns a function that takes the target away again. */
export function setDropTarget(t: DropTarget): () => void {
  target = t;
  return () => {
    if (target === t) target = null;
  };
}

/**
 * Starts dragging from a panel. Call it from onPointerDown. `onClick` runs when the pointer never
 * moved. HTML drag and drop is not used, because Windows blocks it while files can be dropped in.
 */
export function dragFromPanel(
  e: ReactPointerEvent,
  item: DragItem,
  label: string,
  onClick?: () => void,
) {
  if (e.button !== 0) return;
  const { clientX, clientY, pointerId } = e;
  let tag: HTMLElement | null = null;
  let at = { x: clientX, y: clientY };
  let insert = false;
  let ok = false;

  const show = () => {
    if (!tag) return;
    ok = target?.over(item, at.x, at.y, insert) ?? false;
    tag.style.translate = `${at.x + 14}px ${at.y + 12}px`;
    tag.classList.toggle("off", !ok);
    tag.textContent = ok && insert ? `Insert ${label}` : label;
  };
  const stop = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", stop);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("keyup", key, true);
    document.documentElement.classList.remove("dragging");
    tag?.remove();
    target?.leave();
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    at = { x: ev.clientX, y: ev.clientY };
    insert = ev.ctrlKey || ev.metaKey;
    if (!tag) {
      if (Math.hypot(at.x - clientX, at.y - clientY) < 4) return;
      tag = document.createElement("div");
      tag.className = "drag-tag";
      document.body.append(tag);
      document.documentElement.classList.add("dragging");
    }
    show();
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const moved = tag !== null;
    const land = ok;
    const to = target;
    stop();
    // Otherwise the panel keeps the arrow keys, which now belong to the timeline.
    if (moved) (document.activeElement as HTMLElement | null)?.blur();
    if (!moved) onClick?.();
    else if (land) to?.drop(item, at.x, at.y, insert);
  };
  const key = (ev: KeyboardEvent) => {
    if (!tag) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.type === "keydown") stop();
    } else if (ev.key === "Control" || ev.key === "Meta") {
      insert = ev.type === "keydown";
      show();
    }
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", stop);
  window.addEventListener("keydown", key, true);
  window.addEventListener("keyup", key, true);
}

/** Shows where system files would land. Null when they have left the window or were dropped. */
export function hoverFiles(at: { x: number; y: number } | null) {
  if (!at || !target?.contains(at.x, at.y)) target?.leave();
  else target.over(null, at.x, at.y, false);
}

/**
 * Adds system files to the project and places them where they were dropped. False when that is not
 * over the timeline, so that the caller can do something else with them.
 */
export async function dropFilesAt(files: MediaFile[], x: number, y: number): Promise<boolean> {
  const to = target;
  if (!to?.contains(x, y)) return false;
  to.leave();
  const ids = await importFiles(files);
  if (ids.length) to.drop({ type: "media", ids }, x, y, false);
  return true;
}

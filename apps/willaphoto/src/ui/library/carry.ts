import type { PointerEvent as Press } from "react";
import { addToAlbum } from "../../state/actions";

/**
 * Drags photos to an album. The browser's own dragging does not work in the Windows app,
 * because files dropped from outside go through the desktop side.
 */
export const carry = (e: Press, ids: number[], tap: () => void) => {
  const from = { x: e.clientX, y: e.clientY };
  let ghost: HTMLElement | null = null,
    over: Element | null = null;
  const mark = (next: Element | null) => {
      if (next === over) return;
      over?.classList.remove("is-over");
      next?.classList.add("is-over");
      over = next;
    },
    move = (m: PointerEvent) => {
      if (!ghost) {
        if (Math.hypot(m.clientX - from.x, m.clientY - from.y) < 8) return;
        ghost = document.createElement("div");
        ghost.className = "ghost";
        ghost.textContent = ids.length === 1 ? "1 photo" : `${ids.length} photos`;
        document.body.append(ghost);
        document.body.classList.add("is-carrying");
      }
      ghost.style.translate = `${m.clientX + 14}px ${m.clientY + 12}px`;
      mark(document.elementFromPoint(m.clientX, m.clientY)?.closest("[data-album]") ?? null);
    },
    clean = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", clean);
      window.removeEventListener("keydown", stop, true);
      document.body.classList.remove("is-carrying");
      ghost?.remove();
      mark(null);
    },
    drop = () => {
      const album = (over as HTMLElement | null)?.dataset.album,
        moved = !!ghost;
      clean();
      if (album) addToAlbum(Number(album), ids);
      else if (!moved) tap();
    },
    stop = (k: KeyboardEvent) => {
      if (k.key !== "Escape") return;
      k.stopPropagation();
      clean();
    };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", drop);
  window.addEventListener("pointercancel", clean);
  window.addEventListener("keydown", stop, true);
};

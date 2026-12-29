import type { MouseEvent, PointerEvent } from "react";
import { type DragItem, dragFromPanel } from "../../state/drag";
import { Icon } from "../controls";

/** Makes a button that can be dragged to the timeline, clicked, or pressed with the keyboard. */
export const grab = (item: DragItem, label: string, run: () => void) => ({
  onPointerDown: (e: PointerEvent) => {
    if (e.button === 0) dragFromPanel(e, item, label, run);
  },
  // A click made with the keyboard has no detail. Pointer clicks go through dragFromPanel.
  onClick: (e: MouseEvent) => {
    if (e.detail === 0) run();
  },
});

export function Search(p: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <label className="search">
      <Icon name="search" />
      <input
        type="search"
        aria-label={p.label}
        placeholder={p.label}
        value={p.value}
        onChange={(e) => p.onChange(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") p.onChange("");
        }}
      />
    </label>
  );
}

/** True when every word of the query is found in one of the texts. */
export const matches = (query: string, ...texts: string[]) => {
  const all = texts.join(" ").toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => all.includes(word));
};

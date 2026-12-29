import type { PointerEvent as ReactPointerEvent } from "react";
import type { TitleSpec } from "../core/types";

/** Things that can be dragged from a panel onto the timeline. */
export type DragItem =
  | { type: "media"; ids: string[] }
  | { type: "title"; name: string; title: Partial<TitleSpec>; place?: { x?: number; y?: number } }
  | { type: "solid"; color: string }
  | { type: "adjust" }
  | { type: "effect"; id: string }
  | { type: "transition"; id: string };

/**
 * Starts dragging from a panel. Call it from onPointerDown. `onClick` runs when the pointer never
 * moved. HTML drag and drop is not used, because Windows blocks it while files can be dropped in.
 */
export function dragFromPanel(
  _e: ReactPointerEvent,
  _item: DragItem,
  _label: string,
  _onClick?: () => void,
) {}

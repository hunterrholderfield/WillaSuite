import { produce } from "immer";
import type { Project, Sequence } from "../../core/types";
import { run } from "../../state/actions";
import { activeSequence, endGesture, get } from "../../state/store";
import { NOTHING, setView, type View } from "./view";

/** An edit that returns the clips it put down, which the timeline draws as being dragged. */
export type Recipe = (p: Project, seq: Sequence) => string[];

/**
 * Shows the timeline as an edit would leave it. The document stays as it is, so a drag that is
 * cancelled leaves no trace, and what is shown is exactly what letting go does.
 */
export function present(recipe: Recipe, extra: Partial<View> = {}): Sequence {
  let landing: string[] = [];
  const next = produce(get().project, (p) => {
    landing = recipe(p, activeSequence(p));
  });
  const preview = activeSequence(next);
  setView({ ...extra, preview, landing });
  return preview;
}

export function commit(recipe: Recipe): string[] {
  let ids: string[] = [];
  endGesture();
  setView(NOTHING);
  run((p, seq) => {
    ids = recipe(p, seq);
  });
  return ids;
}

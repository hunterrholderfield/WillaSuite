import type { Id, Project } from "../../model/types";
import { get } from "../../state/store";
import { gridStep } from "./ticks";

const REACH = 8;

/** The target closest to `at`, or null when none is within 8 px. */
export const nearest = (at: number, targets: Iterable<number>, per: number): number | null => {
  let best: number | null = null,
    distance = REACH * per;
  for (const t of targets)
    if (Math.abs(t - at) <= distance) {
      best = t;
      distance = Math.abs(t - at);
    }
  return best;
};

/**
 * Moves a position on the timeline to a clip edge, marker, the cursor, the start or one of `extra` when
 * one is within 8 px, else to a grid line. Does nothing while snapping is off. `skip` lists clips and
 * markers that are being moved, so they do not stick to where they are.
 */
export const snapTo = (
  project: Project,
  at: number,
  per: number,
  extra: number[] = [],
  skip: Id[] = [],
): number => {
  const s = get();
  if (!s.snap) return Math.round(at);
  const markers = project.markers.filter((m) => !skip.includes(m.id)).map((m) => m.at),
    targets = [0, s.mixCursor, ...extra, ...markers];
  for (const t of project.tracks)
    for (const c of t.clips) if (!skip.includes(c.id)) targets.push(c.start, c.start + c.length);
  return Math.round(nearest(at, targets, per) ?? snapToGrid(project, at, per));
};
export const snapToGrid = (project: Project, at: number, per: number): number => {
  const step = gridStep(project, get().timeFormat, per);
  return nearest(at, [Math.round(at / step) * step], per) ?? at;
};

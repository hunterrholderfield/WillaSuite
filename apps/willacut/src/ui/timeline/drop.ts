import { isEmpty, placeFiles, placeMade } from "../../core/edit";
import { isAudioEffect } from "../../core/effects";
import { makeClip } from "../../core/factory";
import { clipEnd } from "../../core/time";
import type { Clip, MediaRef, TrackKind } from "../../core/types";
import {
  adjustClip,
  applyEffect,
  type Cut,
  cutsOf,
  putFiles,
  putMade,
  putTransition,
  selectClips,
  solidClip,
  stillLength,
  targetIndex,
  titleClip,
} from "../../state/actions";
import type { DragItem, DropTarget } from "../../state/drag";
import { activeSequence, get, notify } from "../../state/store";
import { firstFrom, rowAt, trackIn } from "./hit";
import { present } from "./preview";
import { autoscroll, lane } from "./scroll";
import { layoutOf, NOTHING, setView, snapped, snapTargets, view, zoomToFit } from "./view";

const sequence = () => activeSequence(get().project);

/** The track under a point. One past the last means a new track. */
export function laneAt(y: number): { kind: TrackKind; index: number } {
  const seq = sequence();
  const { rows, middle } = layoutOf(seq, view().height);
  const row = rows.find((r) => y >= r.top && y < r.top + r.height);
  if (row) return { kind: row.kind, index: row.index };
  if (!rows.length || y < rows[0].top) return { kind: "video", index: seq.video.length };
  const last = rows[rows.length - 1];
  if (y >= last.top + last.height) return { kind: "audio", index: seq.audio.length };
  return y < middle ? { kind: "video", index: 0 } : { kind: "audio", index: 0 };
}

/** Where a clip dropped at a point goes. Sound on a video track, and the reverse, use its partner. */
function spotAt(x: number, y: number, length: number) {
  const at = lane.point(x, y);
  const seq = sequence();
  const to = laneAt(at.y);
  const pointer = Math.max(0, Math.round((get().scrollX + at.x) / get().zoom));
  // The first clip always starts the sequence.
  if (isEmpty(seq)) return { frame: 0, snap: null, ...tracksFor(to) };
  const { d, at: snap } = snapped(snapTargets(seq), [pointer, pointer + length], 0);
  return { frame: Math.max(0, pointer + d), snap, ...tracksFor(to) };
}
/** A shot dropped on the second video track puts its sound on the second audio track. */
function tracksFor(to: { kind: TrackKind; index: number }) {
  if (to.index === 0)
    return {
      video: to.kind === "video" ? 0 : targetIndex("video"),
      audio: to.kind === "audio" ? 0 : targetIndex("audio"),
    };
  const partner = to.kind === "video" ? "audio" : "video";
  const index = Math.min(to.index, sequence()[partner].length);
  return to.kind === "video"
    ? { video: to.index, audio: index }
    : { video: targetIndex("video"), audio: to.index };
}

const filesOf = (ids: string[]): MediaRef[] =>
  ids.flatMap((id) => get().project.media.find((m) => m.id === id) ?? []);

/** Seconds a file will last, for snapping its end. */
const framesOf = (files: MediaRef[]) => {
  const seq = sequence();
  let total = 0;
  for (const m of files)
    total +=
      m.kind === "image"
        ? stillLength(seq)
        : (((m.mark.out ?? m.duration) - (m.mark.in ?? 0)) * seq.rate[0]) / seq.rate[1];
  return Math.floor(total + 0.01);
};

function madeFrom(item: DragItem | null): Clip | null {
  if (item === null) return makeClip({ name: "Drop to add", kind: "solid", color: "#00000000" });
  if (item.type === "title") return titleClip(item.title, item.name, item.place);
  if (item.type === "solid") return solidClip(item.color);
  if (item.type === "adjust") return adjustClip();
  return null;
}

function clipUnder(x: number, y: number, kind: TrackKind): string | null {
  const at = lane.point(x, y);
  const row = rowAt(view().layout, at.y);
  const track = row && trackIn(sequence(), row);
  if (!track || track.kind !== kind || track.locked) return null;
  const frame = (at.x + get().scrollX) / get().zoom;
  const clip = track.clips[firstFrom(track.clips, frame)];
  return clip && clip.start <= frame && clipEnd(clip) > frame ? clip.id : null;
}

function cutUnder(x: number, y: number, type: string): Cut | null {
  const at = lane.point(x, y);
  const row = rowAt(view().layout, at.y);
  const track = row && trackIn(sequence(), row);
  if (!track || track.locked || (type === "crossfade") !== (track.kind === "audio")) return null;
  const frame = (at.x + get().scrollX) / get().zoom;
  let best: Cut | null = null;
  for (const cut of cutsOf(track))
    if (!best || Math.abs(cut.frame - frame) < Math.abs(best.frame - frame)) best = cut;
  return best && Math.abs(best.frame - frame) * get().zoom < 60 ? best : null;
}

/** Kept through one drag, so that the ghost does not get a new id at every move. */
let made: { item: DragItem | null; clip: Clip | null } | null = null;
const madeFor = (item: DragItem | null) => {
  if (!made || made.item !== item) made = { item, clip: madeFrom(item) };
  return made.clip;
};

export const dropTarget: DropTarget = {
  contains: (x, y) => lane.contains(x, y),

  over(item, x, y, insert) {
    if (!lane.contains(x, y)) {
      this.leave();
      return false;
    }
    autoscroll(x, y, () => this.over(item, x, y, insert));
    if (item?.type === "effect") {
      const clip = clipUnder(x, y, isAudioEffect(item.id) ? "audio" : "video");
      setView({ dropOn: clip ? { clip } : null, landing: clip ? [clip] : [] });
      return clip !== null;
    }
    if (item?.type === "transition") {
      const cut = cutUnder(x, y, item.id);
      setView({ dropOn: cut && { trackId: cut.track.id, frame: cut.frame } });
      return cut !== null;
    }
    const mode = insert ? "insert" : "overwrite";
    if (item?.type === "media") {
      const files = filesOf(item.ids);
      if (!files.length) return false;
      const { snap, ...at } = spotAt(x, y, framesOf(files));
      present((p, seq) => placeFiles(p, seq, files, at, mode).ids, { snapAt: snap });
      return true;
    }
    const clip = madeFor(item)!;
    const length = stillLength(sequence());
    const { snap, frame, video } = spotAt(x, y, length);
    present((p, seq) => placeMade(p, seq, { ...clip, start: frame, length }, video, mode), {
      snapAt: snap,
    });
    return true;
  },

  drop(item, x, y, insert) {
    this.leave();
    if (item.type === "effect") {
      const clip = clipUnder(x, y, isAudioEffect(item.id) ? "audio" : "video");
      if (!clip) return;
      applyEffect(item.id, [clip]);
      selectClips([clip]);
      return;
    }
    if (item.type === "transition") {
      const cut = cutUnder(x, y, item.id);
      if (cut) putTransition(item.id, cut);
      return;
    }
    const mode = insert ? "insert" : "overwrite";
    if (item.type === "media") {
      const files = filesOf(item.ids);
      if (!files.length) return notify("These files are no longer in the project.", true);
      const first = isEmpty(sequence());
      const { snap: _, ...at } = spotAt(x, y, framesOf(files));
      putFiles(files, at, mode);
      if (first) zoomToFit();
      return;
    }
    const { frame, video } = spotAt(x, y, stillLength(sequence()));
    putMade(madeFrom(item)!, frame, video, mode);
  },

  leave() {
    made = null;
    autoscroll(null);
    setView(NOTHING);
  },
};

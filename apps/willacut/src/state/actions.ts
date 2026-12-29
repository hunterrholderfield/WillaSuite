import {
  addTrackTo,
  changeSpeed,
  copyClip,
  freshLinks,
  locate,
  locateAll,
  type Mode,
  moveClips,
  type Place,
  place,
  placeFiles,
  placeMade,
  removeClips,
  removeSpan,
  splitAt,
  tidy,
  tracksOf,
  trimEdge,
  withLinks,
} from "../core/edit";
import { effectDef, isAudioEffect, makeEffect, TRANSITIONS } from "../core/effects";
import {
  DEFAULT_STILL_SECONDS,
  makeClip,
  makeProps,
  makeSequence,
  makeTitle,
  uid,
} from "../core/factory";
import { clipEnd, RATES, sample, sequenceLength, toFrames } from "../core/time";
import type {
  Animated,
  Caption,
  Clip,
  Ease,
  Effect,
  Marker,
  MediaRef,
  Project,
  PropKey,
  Sequence,
  TitleSpec,
  Track,
  TrackKind,
  Transition,
} from "../core/types";
import type { MediaFile } from "../engine/files";
import { media } from "../engine/media";
import {
  activeSequence,
  edit,
  endGesture,
  get,
  notify,
  openSequence,
  set,
  setFrame,
} from "./store";

/** Every edit the interface can make. Each call is one undo step unless a `merge` name says otherwise. */

const sequence = () => activeSequence(get().project);

/** Edits, then keeps the playhead inside the sequence. */
export function run(recipe: (p: Project, seq: Sequence) => void, merge?: string) {
  edit(recipe, merge);
  setFrame(get().frame);
}

/** The ids that can be changed. Says so when all of them are on locked tracks. */
function changeable(ids: string[]): string[] {
  const at = locateAll(sequence(), ids);
  const open = at.filter((x) => !x.track.locked);
  if (at.length && !open.length)
    notify(`${at[0].track.name} is locked. Unlock it to change its clips.`, true);
  return open.map((x) => x.clip.id);
}

const reach = (ids: string[]) => (get().linked ? withLinks(sequence(), ids) : ids);

/** The index of the track that receives new clips. */
export function targetIndex(kind: TrackKind): number {
  const s = get();
  const id = kind === "video" ? s.targetVideo : s.targetAudio;
  return Math.max(
    0,
    activeSequence(s.project)[kind].findIndex((t) => t.id === id),
  );
}

/** The video and audio tracks that receive new clips. */
export function targetTracks(): Track[] {
  const seq = sequence();
  return [seq.video[targetIndex("video")], seq.audio[targetIndex("audio")]].filter(Boolean);
}

/* Media */

/** Adds files to the project. Files it cannot read are reported and skipped. Returns new media ids. */
export async function importFiles(files: MediaFile[]): Promise<string[]> {
  const refs: MediaRef[] = [];
  const ids: string[] = [];
  const failed: string[] = [];
  for (const file of files) {
    const known = get().project.media.find((m) => m.path && m.path === file.path);
    if (known) {
      ids.push(known.id);
      continue;
    }
    try {
      const ref = await media.probe(file);
      refs.push(ref);
      ids.push(ref.id);
    } catch (e) {
      failed.push(`${file.name} could not be added. ${e instanceof Error ? e.message : ""}`.trim());
    }
  }
  if (refs.length)
    edit((p) => {
      p.media.push(...refs);
    });
  if (failed.length === 1) notify(failed[0], true);
  else if (failed.length)
    notify(`${failed.length} files could not be added. ${failed.slice(0, 3).join(" ")}`, true);
  return ids;
}

/** Says when an empty sequence took the size and rate of its first video. */
export function tellMatched(m: MediaRef | null) {
  if (!m) return;
  const { width, height, rate } = sequence();
  const label = RATES.find((r) => r.rate[0] === rate[0] && r.rate[1] === rate[1])?.label;
  notify(`Sequence set to ${width} × ${height} at ${label} fps to match ${m.name}.`);
}

/** `insert` pushes later clips along, `overwrite` replaces, `append` goes at the end. */
export type PlaceMode = "insert" | "overwrite" | "append";
export function placeMedia(mediaIds: string[], mode: PlaceMode) {
  const files = mediaIds.flatMap((id) => get().project.media.find((m) => m.id === id) ?? []);
  if (!files.length) return;
  const at = { frame: get().frame, video: targetIndex("video"), audio: targetIndex("audio") };
  if (mode === "append")
    at.frame = Math.max(
      0,
      ...tracksOf(sequence()).flatMap((t) => (t.clips.length ? clipEnd(t.clips.at(-1)!) : 0)),
    );
  putFiles(files, at, mode === "insert" ? "insert" : "overwrite");
}

export function putFiles(
  files: MediaRef[],
  at: { frame: number; video: number; audio: number },
  mode: Mode,
) {
  let done = { ids: [] as string[], end: 0, matched: null as MediaRef | null };
  edit((p, seq) => {
    done = placeFiles(p, seq, files, at, mode);
    done.matched &&= files.find((m) => m.id === done.matched?.id) ?? null;
  });
  tellMatched(done.matched);
  selectClips(done.ids);
  setFrame(done.end);
  set({ viewer: "sequence" });
}

/** Removes files from the project, together with the clips that use them. */
export function removeMedia(ids: string[]) {
  const gone = new Set(ids);
  const uses = (c: Clip) => c.mediaId !== null && gone.has(c.mediaId);
  for (const seq of get().project.sequences)
    for (const t of tracksOf(seq))
      if (t.locked && t.clips.some(uses)) {
        notify(`${t.name} in ${seq.name} is locked and uses this file. Unlock it first.`, true);
        return;
      }
  run((p) => {
    p.media = p.media.filter((m) => !gone.has(m.id));
    for (const seq of p.sequences) {
      for (const t of tracksOf(seq))
        if (t.clips.some(uses)) t.clips = t.clips.filter((c) => !uses(c));
      tidy(seq);
    }
  });
}

/* Generated clips, placed at the playhead on the first free video track */

export const stillLength = (seq: Sequence) =>
  Math.max(1, Math.round(toFrames(seq.rate, DEFAULT_STILL_SECONDS)));

export const titleClip = (
  title: Partial<TitleSpec>,
  name: string,
  at: { x?: number; y?: number } = {},
): Clip => {
  const props = makeProps();
  props.x.value = at.x ?? 0;
  props.y.value = at.y ?? 0;
  return makeClip({ name, kind: "title", title: makeTitle(title), props });
};
export const solidClip = (color: string) => makeClip({ name: "Solid", kind: "solid", color });
export const adjustClip = () => makeClip({ name: "Adjustment", kind: "adjust" });

export function putMade(clip: Clip, frame: number, video: number | null, mode: Mode) {
  let ids: string[] = [];
  edit((p, seq) => {
    ids = placeMade(p, seq, { ...clip, start: frame, length: stillLength(seq) }, video, mode);
  });
  selectClips(ids);
  set({ viewer: "sequence" });
}

export function addTitle(title: Partial<TitleSpec>, name: string, at?: { x?: number; y?: number }) {
  putMade(titleClip(title, name, at), get().frame, null, "overwrite");
}
export function addSolid(color: string) {
  putMade(solidClip(color), get().frame, null, "overwrite");
}
export function addAdjustment() {
  putMade(adjustClip(), get().frame, null, "overwrite");
}

/* Selected clips */

/** With linking on, linked clips come along. Adding clips that are all selected removes them. */
export function selectClips(ids: string[], additive = false) {
  const more = reach(ids);
  let selection = more;
  if (additive) {
    const now = new Set(get().selection);
    const all = more.length > 0 && more.every((id) => now.has(id));
    for (const id of more) all ? now.delete(id) : now.add(id);
    selection = [...now];
  }
  set({ selection, transition: null, keys: [] });
}

export function selectAll() {
  const open = tracksOf(sequence()).filter((t) => !t.locked);
  set({ selection: open.flatMap((t) => t.clips.map((c) => c.id)), transition: null, keys: [] });
}

export function removeSelected(ripple: boolean) {
  const s = get();
  if (s.transition) return removeTransition(s.transition);
  const ids = changeable(s.selection);
  if (ids.length) run((p, seq) => removeClips(p, seq, ids, ripple));
}

/** The clips a cut at a frame would split: the selected ones there, or those on the targeted tracks. */
export function cutTargets(frame = get().frame, allTracks = false): string[] {
  const seq = sequence();
  const crossing = (t: Track) =>
    t.locked ? [] : t.clips.filter((c) => c.start < frame && clipEnd(c) > frame).map((c) => c.id);
  const all = tracksOf(seq).flatMap(crossing);
  if (allTracks) return all;
  const selected = new Set(get().selection);
  const chosen = all.filter((id) => selected.has(id));
  if (chosen.length) return chosen;
  const linked = new Set(reach(targetTracks().flatMap(crossing)));
  return all.filter((id) => linked.has(id));
}

export function splitAtPlayhead(allTracks = false) {
  splitClips(cutTargets(get().frame, allTracks), get().frame);
}
export function splitClips(ids: string[], frame: number) {
  if (ids.length) edit((p, seq) => void splitAt(p, seq, ids, frame));
}

interface Clipboard {
  /** `index` counts tracks from the lowest copied one of that kind. */
  clips: { kind: TrackKind; index: number; clip: Clip }[];
  transitions: { kind: TrackKind; index: number; tr: Transition }[];
}
let clipboard: Clipboard = { clips: [], transitions: [] };
let effectClipboard: Record<TrackKind, Effect[]> = { video: [], audio: [] };

export const canPaste = () => clipboard.clips.length > 0;
export const canPasteEffects = () =>
  effectClipboard.video.length + effectClipboard.audio.length > 0;

function gather(ids: string[]): Clipboard {
  const seq = sequence();
  const wanted = new Set(ids);
  const board: Clipboard = { clips: [], transitions: [] };
  const start = Math.min(...locateAll(seq, ids).map((x) => x.clip.start));
  for (const kind of ["video", "audio"] as const) {
    const first = seq[kind].findIndex((t) => t.clips.some((c) => wanted.has(c.id)));
    seq[kind].slice(Math.max(0, first)).forEach((t, index) => {
      for (const c of t.clips)
        if (wanted.has(c.id))
          board.clips.push({ kind, index, clip: { ...c, start: c.start - start } });
      for (const tr of t.transitions)
        if ([tr.left, tr.right].every((id) => id === null || wanted.has(id)))
          board.transitions.push({ kind, index, tr });
    });
  }
  return board;
}

/** Puts copies of the clipboard's clips on the timeline and selects them. Returns their end. */
function putCopies(board: Clipboard, frame: number, base: Record<TrackKind, number>, mode: Mode) {
  let ids: string[] = [];
  let end = frame;
  run((p, seq) => {
    const copies = new Map<string, Clip>();
    const tracks = new Map<string, Track>();
    const taken = { video: 0, audio: 0 };
    const items = board.clips.flatMap<Place>(({ kind, index, clip }) => {
      const key = `${kind}${index}`;
      if (!tracks.has(key)) {
        // Two copied tracks never land on one, even when a locked track in between is skipped.
        let i = Math.max(base[kind] + index, taken[kind]);
        while (seq[kind][i]?.locked) i++;
        while (seq[kind].length <= i) addTrackTo(seq, kind);
        taken[kind] = i + 1;
        tracks.set(key, seq[kind][i]);
      }
      const copy = copyClip(clip);
      // The file may have been removed since it was copied.
      if (copy.mediaId && !p.media.some((m) => m.id === copy.mediaId)) return [];
      copy.start = frame + clip.start;
      copies.set(clip.id, copy);
      end = Math.max(end, clipEnd(copy));
      return [{ clip: copy, track: tracks.get(key)! }];
    });
    freshLinks([...copies.values()]);
    for (const { kind, index, tr } of board.transitions) {
      const left = tr.left && copies.get(tr.left)?.id;
      const right = tr.right && copies.get(tr.right)?.id;
      if (left !== undefined && right !== undefined)
        tracks.get(`${kind}${index}`)?.transitions.push({ ...tr, id: uid(), left, right });
    }
    place(p, seq, items, mode);
    ids = items.map((x) => x.clip.id);
  });
  set({ selection: ids, transition: null, keys: [] });
  return end;
}

export function copySelected() {
  const { selection } = get();
  if (selection.length) clipboard = gather(selection);
}
export function cutSelected() {
  const ids = changeable(get().selection);
  if (!ids.length) return;
  clipboard = gather(ids);
  run((p, seq) => removeClips(p, seq, ids, false));
}
export function paste(mode: Mode = "overwrite") {
  if (!clipboard.clips.length) return;
  const base = { video: targetIndex("video"), audio: targetIndex("audio") };
  setFrame(putCopies(clipboard, get().frame, base, mode));
}

/** Puts copies right after the selection and pushes later clips along. */
export function duplicateSelected() {
  const seq = sequence();
  const at = locateAll(seq, changeable(get().selection));
  if (!at.length) return;
  const first = (kind: TrackKind) =>
    Math.max(
      0,
      seq[kind].findIndex((t) => at.some((x) => x.track.id === t.id)),
    );
  const board = gather(at.map((x) => x.clip.id));
  const end = Math.max(...at.map((x) => clipEnd(x.clip)));
  putCopies(board, end, { video: first("video"), audio: first("audio") }, "insert");
}

export function nudgeSelected(frames: number) {
  const ids = changeable(get().selection);
  if (ids.length) edit((p, seq) => void moveClips(p, seq, ids, { by: frames }), `nudge ${ids}`);
}

export function toggleEnabled() {
  const ids = changeable(get().selection);
  const on = locateAll(sequence(), ids).some((x) => !x.clip.enabled);
  patchClips(ids, { enabled: on });
}

export function linkSelected(link: boolean) {
  const ids = changeable(link ? get().selection : withLinks(sequence(), get().selection));
  if (link && ids.length < 2) return notify("Select two or more clips to link them.");
  edit((_p, seq) => {
    const linkId = link ? uid() : null;
    for (const { clip } of locateAll(seq, ids)) clip.linkId = linkId;
    tidy(seq);
  });
}

export function setSpeed(clipIds: string[], speed: number, reverse: boolean, ripple: boolean) {
  const ids = changeable(reach(clipIds));
  if (!ids.length || !(speed > 0)) return;
  run((p, seq) => changeSpeed(p, seq, ids, speed, reverse, ripple));
}

/** Trims the clips under the playhead to it. */
export function trimToPlayhead(edge: "start" | "end", ripple: boolean) {
  const { frame, linked } = get();
  const ids = cutTargets();
  endGesture();
  // Later clips can only follow one edit, so a ripple trim works on the first clip and its links.
  for (const id of ripple ? ids.slice(0, 1) : ids) {
    edit((p, seq) => {
      const at = locate(seq, id);
      if (!at) return;
      const from = edge === "start" ? at.clip.start : clipEnd(at.clip);
      trimEdge(p, seq, id, edge, frame - from, { ripple, linked: ripple && linked });
    }, "trim to playhead");
    if (ripple && edge === "start") {
      const at = locate(sequence(), id);
      if (at) setFrame(at.clip.start);
    }
  }
  endGesture();
}

/** Changes plain fields such as `name`, `blend`, `fadeIn`, `color`. */
export function patchClips(
  ids: string[],
  patch: Partial<Pick<Clip, "name" | "blend" | "fadeIn" | "fadeOut" | "color" | "enabled">>,
  merge?: string,
) {
  const open = changeable(ids);
  if (!open.length) return;
  edit((_p, seq) => {
    for (const { clip } of locateAll(seq, open)) {
      Object.assign(clip, patch);
      clip.fadeIn = Math.max(0, Math.min(clip.length, Math.round(clip.fadeIn)));
      clip.fadeOut = Math.max(0, Math.min(clip.length, Math.round(clip.fadeOut)));
      // The fade being changed wins when the two would overlap.
      if (patch.fadeOut !== undefined)
        clip.fadeIn = Math.min(clip.fadeIn, clip.length - clip.fadeOut);
      else clip.fadeOut = Math.min(clip.fadeOut, clip.length - clip.fadeIn);
    }
  }, merge);
}

/** Edits one clip, unless its track is locked. */
function editClip(id: string, recipe: (clip: Clip, track: Track) => void, merge?: string) {
  if (!changeable([id]).length) return;
  edit((_p, seq) => {
    const at = locate(seq, id);
    if (at) recipe(at.clip, at.track);
  }, merge);
}

export function patchTitle(clipId: string, patch: Partial<TitleSpec>, merge?: string) {
  editClip(
    clipId,
    (c) => {
      if (c.title) Object.assign(c.title, patch);
    },
    merge,
  );
}

/* Animated numbers. `path` is a clip property, or "effectId/paramKey" for an effect's number. */
export type AnimPath = PropKey | `${string}/${string}`;

export function animatedAt(clip: Clip, path: AnimPath): Animated | null {
  if (!path.includes("/")) return clip.props[path as PropKey] ?? null;
  const [effectId, key] = path.split("/");
  const v = clip.effects.find((e) => e.id === effectId)?.params[key];
  return v === undefined || typeof v === "string" ? null : v;
}

/** The playhead inside a clip, in frames from its start. */
const playheadIn = (clip: Clip) => Math.max(0, Math.min(clip.length - 1, get().frame - clip.start));

function putKey(a: Animated, t: number, v: number) {
  const at = a.keys.find((k) => k.t === t);
  if (at) at.v = v;
  else {
    const i = a.keys.findIndex((k) => k.t > t);
    const before = a.keys[(i < 0 ? a.keys.length : i) - 1];
    a.keys.splice(i < 0 ? a.keys.length : i, 0, {
      id: uid(),
      t,
      v,
      ease: before?.ease ?? "linear",
    });
  }
}

/** Sets the number at the playhead: adds or changes a keyframe when it is animated. */
export function setValue(clipIds: string[], path: AnimPath, value: number, merge?: string) {
  const ids = changeable(clipIds);
  if (!ids.length) return;
  edit((_p, seq) => {
    for (const { clip } of locateAll(seq, ids)) {
      const a = animatedAt(clip, path);
      if (!a) continue;
      if (a.keys.length) putKey(a, playheadIn(clip), value);
      else a.value = value;
    }
  }, merge);
}

/** Adds a keyframe at the playhead, or removes the one that is there. */
export function toggleKeyframe(clipId: string, path: AnimPath) {
  editClip(clipId, (clip) => {
    const a = animatedAt(clip, path);
    if (!a) return;
    const t = playheadIn(clip);
    const v = sample(a, t);
    const i = a.keys.findIndex((k) => k.t === t);
    if (i < 0) putKey(a, t, v);
    else {
      a.keys.splice(i, 1);
      if (!a.keys.length) a.value = v;
    }
  });
}

/** Removes all keyframes and keeps the current value, or adds the first one. */
export function toggleAnimated(clipId: string, path: AnimPath) {
  editClip(clipId, (clip) => {
    const a = animatedAt(clip, path);
    if (!a) return;
    const t = playheadIn(clip);
    if (a.keys.length) {
      a.value = sample(a, t);
      a.keys = [];
    } else putKey(a, t, a.value);
  });
}

export function jumpToKeyframe(clipId: string, path: AnimPath, direction: -1 | 1) {
  const clip = locate(sequence(), clipId)?.clip;
  const a = clip && animatedAt(clip, path);
  if (!a) return;
  const now = get().frame - clip.start;
  const inside = a.keys.filter((k) => k.t >= 0 && k.t < clip.length);
  const next = direction > 0 ? inside.find((k) => k.t > now) : inside.findLast((k) => k.t < now);
  if (next) setFrame(clip.start + next.t);
}

export function setEase(clipId: string, path: AnimPath, keyId: string, ease: Ease) {
  editClip(clipId, (clip) => {
    const key = animatedAt(clip, path)?.keys.find((k) => k.id === keyId);
    if (key) key.ease = ease;
  });
}

export function resetValue(clipIds: string[], path: AnimPath) {
  const ids = changeable(clipIds);
  if (!ids.length) return;
  const plain = makeProps();
  edit((_p, seq) => {
    for (const { clip } of locateAll(seq, ids)) {
      const a = animatedAt(clip, path);
      if (!a) continue;
      const [effectId, key] = path.split("/");
      const type = clip.effects.find((e) => e.id === effectId)?.type;
      const fresh = key
        ? effectDef(type ?? "")?.params.find((d) => d.key === key)?.default
        : plain[path as PropKey].value;
      if (typeof fresh !== "number") continue;
      a.value = fresh;
      a.keys = [];
    }
  });
}

/* Effects and transitions */

/** Adds an effect to clips (default: the selection). Skips clips of the wrong kind and says so. */
export function applyEffect(type: string, clipIds: string[] = get().selection) {
  const def = effectDef(type);
  if (!def) return;
  if (!clipIds.length) return notify(`Select a clip first, then add ${def.label}.`);
  const ids = changeable(clipIds);
  if (!ids.length) return;
  const kind: TrackKind = isAudioEffect(type) ? "audio" : "video";
  const at = locateAll(sequence(), ids);
  const fits = at.filter((x) => x.track.kind === kind);
  const links = new Set(fits.map((x) => x.clip.linkId));
  // The sound of a shot that did get the effect is not worth a message.
  const skipped = at.filter(
    (x) => x.track.kind !== kind && !(x.clip.linkId && links.has(x.clip.linkId)),
  );
  if (fits.length)
    edit((_p, seq) => {
      for (const { clip } of locateAll(
        seq,
        fits.map((x) => x.clip.id),
      ))
        clip.effects.push(makeEffect(type));
    });
  if (skipped.length)
    notify(
      `${def.label} works on ${kind === "audio" ? "sound" : "picture"} clips only.${
        fits.length
          ? ` ${skipped.length} other ${skipped.length === 1 ? "clip was" : "clips were"} skipped.`
          : ""
      }`,
      !fits.length,
    );
}

function editEffect(
  clipId: string,
  effectId: string,
  recipe: (e: Effect, all: Effect[]) => void,
  merge?: string,
) {
  editClip(
    clipId,
    (clip) => {
      const e = clip.effects.find((x) => x.id === effectId);
      if (e) recipe(e, clip.effects);
    },
    merge,
  );
}

export function patchEffect(
  clipId: string,
  effectId: string,
  patch: Partial<Effect>,
  merge?: string,
) {
  editEffect(clipId, effectId, (e) => void Object.assign(e, patch), merge);
}
export function setEffectText(
  clipId: string,
  effectId: string,
  key: string,
  value: string,
  merge?: string,
) {
  editEffect(
    clipId,
    effectId,
    (e) => {
      e.params[key] = value;
    },
    merge,
  );
}
export function removeEffect(clipId: string, effectId: string) {
  editEffect(clipId, effectId, (e, all) => void all.splice(all.indexOf(e), 1));
}
export function moveEffect(clipId: string, effectId: string, by: -1 | 1) {
  editEffect(clipId, effectId, (e, all) => {
    const from = all.indexOf(e);
    const to = from + by;
    if (to < 0 || to >= all.length) return;
    all.splice(from, 1);
    all.splice(to, 0, e);
  });
}

export function copyEffects() {
  const at = locateAll(sequence(), get().selection).filter((x) => x.clip.effects.length);
  if (!at.length) return notify("The selected clip has no effects to copy.");
  const first = (kind: TrackKind) => at.find((x) => x.track.kind === kind)?.clip.effects ?? [];
  effectClipboard = { video: first("video"), audio: first("audio") };
}
export function pasteEffects() {
  const ids = changeable(get().selection);
  if (!ids.length || !canPasteEffects()) return;
  edit((_p, seq) => {
    for (const { clip, track } of locateAll(seq, ids))
      clip.effects.push(
        ...copyClip({
          ...makeClip({ name: "", kind: "solid" }),
          effects: effectClipboard[track.kind],
        }).effects,
      );
  });
}

/** A place a transition can go: a cut, or an open end of a clip. */
export interface Cut {
  track: Track;
  left: string | null;
  right: string | null;
  frame: number;
}
export function cutsOf(track: Track): Cut[] {
  const { clips } = track;
  return clips.flatMap((c, i) => {
    const before = clips[i - 1];
    const joined = before && clipEnd(before) === c.start;
    const cuts: Cut[] = [{ track, left: joined ? before.id : null, right: c.id, frame: c.start }];
    if (clips[i + 1]?.start !== clipEnd(c))
      cuts.push({ track, left: c.id, right: null, frame: clipEnd(c) });
    return cuts;
  });
}

/** Adds a transition at a cut, or changes the one that is there. */
export function putTransition(type: string, cut: Cut) {
  const audio = cut.track.kind === "audio";
  if (cut.track.locked) return void changeable([cut.left ?? cut.right!]);
  if (type === "crossfade" ? !audio : audio && !TRANSITIONS.some((t) => t.id === type)) return;
  let id: string = uid();
  edit((_p, seq) => {
    const track = tracksOf(seq).find((t) => t.id === cut.track.id);
    if (!track) return;
    const there = track.transitions.find(
      (t) => (cut.left && t.left === cut.left) || (cut.right && t.right === cut.right),
    );
    if (there) {
      there.type = audio ? "crossfade" : type;
      id = there.id;
      return;
    }
    track.transitions.push({
      id,
      type: audio ? "crossfade" : type,
      left: cut.left,
      right: cut.right,
      length: Math.max(2, Math.round(toFrames(seq.rate, 1))),
    });
    tidy(seq);
  });
  if (!tracksOf(sequence()).some((t) => t.transitions.some((x) => x.id === id)))
    return notify("These clips are too short for a transition.", true);
  selectTransition(id);
}

export function selectTransition(id: string) {
  set({ transition: id, selection: [], keys: [] });
}

/** Adds a transition at the cut nearest the playhead on the selected or targeted track. */
export function applyTransition(type: string) {
  const { selection, frame } = get();
  const kind: TrackKind = type === "crossfade" ? "audio" : "video";
  const chosen = new Set(selection);
  const seq = sequence();
  const own = seq[kind].flatMap((track) =>
    cutsOf(track).filter((c) => [c.left, c.right].some((id) => id && chosen.has(id))),
  );
  const cuts = own.length
    ? own
    : seq[kind][targetIndex(kind)]
      ? cutsOf(seq[kind][targetIndex(kind)])
      : [];
  if (!cuts.length)
    return notify(`Add a clip to ${seq[kind][targetIndex(kind)]?.name ?? "a track"} first.`);
  // A real cut wins over an open end at the same distance.
  const far = (c: Cut) => Math.abs(c.frame - frame) + (c.left && c.right ? 0 : 0.5);
  putTransition(
    type,
    cuts.reduce((a, b) => (far(b) < far(a) ? b : a)),
  );
}

const trackOfTransition = (seq: Sequence, id: string) =>
  tracksOf(seq).find((t) => t.transitions.some((x) => x.id === id));

function editTransition(
  id: string,
  recipe: (tr: Transition, track: Track) => void,
  merge?: string,
) {
  const at = trackOfTransition(sequence(), id);
  if (!at) return;
  if (at.locked) return notify(`${at.name} is locked. Unlock it to change its transitions.`, true);
  edit((_p, seq) => {
    const track = trackOfTransition(seq, id);
    const tr = track?.transitions.find((x) => x.id === id);
    if (track && tr) recipe(tr, track);
    tidy(seq);
  }, merge);
}
export function patchTransition(
  id: string,
  patch: Partial<Pick<Transition, "type" | "length">>,
  merge?: string,
) {
  editTransition(
    id,
    (tr) => {
      Object.assign(tr, patch);
      tr.length = Math.max(2, Math.round(tr.length));
    },
    merge,
  );
}
export function moveTransition(id: string, to: Cut) {
  editTransition(id, (tr, track) => {
    const taken = to.track.transitions.some(
      (t) => t.id !== id && ((to.left && t.left === to.left) || (to.right && t.right === to.right)),
    );
    if (taken || track.id !== to.track.id) return;
    tr.left = to.left;
    tr.right = to.right;
  });
}
export function removeTransition(id: string) {
  editTransition(
    id,
    (tr, track) => void track.transitions.splice(track.transitions.indexOf(tr), 1),
  );
}

/* Tracks, markers, range, captions, sequences */

export function addTrack(kind: "video" | "audio") {
  edit((_p, seq) => void addTrackTo(seq, kind));
}
export function removeTrack(id: string) {
  const seq = sequence();
  const track = tracksOf(seq).find((t) => t.id === id);
  if (!track) return;
  if (track.locked) return notify(`${track.name} is locked. Unlock it to remove it.`, true);
  if (seq[track.kind].length === 1)
    return notify(`A sequence needs at least one ${track.kind} track.`);
  run((_p, d) => {
    d[track.kind] = d[track.kind].filter((t) => t.id !== id);
    tidy(d);
  });
}
export function patchTrack(
  id: string,
  patch: Partial<{
    name: string;
    muted: boolean;
    solo: boolean;
    locked: boolean;
    height: number;
    volume: number;
    pan: number;
  }>,
  merge?: string,
) {
  edit((_p, seq) => {
    const t = tracksOf(seq).find((x) => x.id === id);
    if (t) Object.assign(t, patch);
  }, merge);
}
export function setMasterVolume(db: number, merge?: string) {
  edit((_p, seq) => {
    seq.masterVolume = db;
  }, merge);
}

const MARKER_COLOR = "#EDB04F";
export function addMarker(name = "") {
  const { frame } = get();
  if (sequence().markers.some((m) => m.frame === frame)) return;
  edit((_p, seq) => {
    seq.markers.push({ id: uid(), frame, name, color: MARKER_COLOR });
    seq.markers.sort((a, b) => a.frame - b.frame);
  });
}
export function patchMarker(
  id: string,
  patch: { name?: string; color?: string; frame?: number },
  merge?: string,
) {
  edit((_p, seq) => {
    const m: Marker | undefined = seq.markers.find((x) => x.id === id);
    if (!m) return;
    Object.assign(m, patch);
    m.frame = Math.max(0, Math.round(m.frame));
    seq.markers.sort((a, b) => a.frame - b.frame);
  }, merge);
}
export function removeMarker(id: string) {
  edit((_p, seq) => {
    seq.markers = seq.markers.filter((m) => m.id !== id);
  });
}

/** Goes to the previous or next cut, marker or edge. */
export function jumpToEdit(direction: -1 | 1) {
  const seq = sequence();
  const { frame } = get();
  const stops = [0, sequenceLength(seq), ...seq.markers.map((m) => m.frame)];
  for (const t of tracksOf(seq)) for (const c of t.clips) stops.push(c.start, clipEnd(c));
  const next = stops.filter((f) => (direction > 0 ? f > frame : f < frame));
  if (next.length) setFrame(direction > 0 ? Math.min(...next) : Math.max(...next));
}

/** Marks the range at the playhead. In the clip viewer it marks the file instead. */
export function mark(edge: "in" | "out") {
  const s = get();
  if (s.viewer === "source" && s.sourceId) {
    edit((p) => {
      const m = p.media.find((x) => x.id === s.sourceId);
      if (!m) return;
      // The marked part includes the picture that is showing.
      const at = edge === "out" && m.fps ? s.sourceTime + 1 / m.fps : s.sourceTime;
      setMark(m.mark, edge, Math.min(m.duration, at));
    });
    return;
  }
  edit((_p, seq) => {
    const end = sequenceLength(seq);
    const at = edge === "out" ? Math.max(1, Math.min(end, s.frame + 1)) : s.frame;
    setMark(seq.range, edge, at);
  });
}
/** A mark that would end the range before it starts clears the other one. */
function setMark(m: { in: number | null; out: number | null }, edge: "in" | "out", at: number) {
  m[edge] = at;
  if (m.in === null || m.out === null || m.in < m.out) return;
  if (edge === "in") m.out = null;
  else m.in = null;
}
export function clearMarks() {
  const s = get();
  edit((p, seq) => {
    const file = s.viewer === "source" && p.media.find((x) => x.id === s.sourceId);
    if (file) file.mark = { in: null, out: null };
    else seq.range = { in: null, out: null };
  });
}

/** Removes the marked range from every unlocked track. `ripple` closes the gap. */
export function removeRange(ripple: boolean) {
  const { range } = sequence();
  if (range.in === null && range.out === null)
    return notify("Mark a range first, with In and Out points.");
  const from = range.in ?? 0;
  run((p, seq) => {
    removeSpan(p, seq, from, range.out ?? sequenceLength(seq), ripple);
    seq.range = { in: null, out: null };
  });
  if (ripple) setFrame(from);
}

export function addCaption() {
  const { frame } = get();
  const seq = sequence();
  if (seq.captions.some((c) => c.start <= frame && c.end > frame))
    return notify("There is already a caption here. Move the playhead to add another.");
  const next = Math.min(...seq.captions.filter((c) => c.start > frame).map((c) => c.start));
  const end = Math.min(next, frame + Math.max(1, Math.round(toFrames(seq.rate, 2))));
  edit((_p, d) => {
    d.captions.push({ id: uid(), start: frame, end, text: "" });
    d.captions.sort((a, b) => a.start - b.start);
  });
}
export function patchCaption(id: string, patch: Partial<Caption>, merge?: string) {
  edit((_p, seq) => {
    const c = seq.captions.find((x) => x.id === id);
    if (!c) return;
    Object.assign(c, patch);
    c.start = Math.max(0, Math.round(c.start));
    c.end = Math.max(c.start + 1, Math.round(c.end));
    seq.captions.sort((a, b) => a.start - b.start);
  }, merge);
}
export function removeCaption(id: string) {
  edit((_p, seq) => {
    seq.captions = seq.captions.filter((c) => c.id !== id);
  });
}

function freeName(wanted: string): string {
  const taken = new Set(get().project.sequences.map((s) => s.name));
  let name = wanted;
  for (let n = 2; taken.has(name); n++) name = `${wanted} ${n}`;
  return name;
}
export function newSequence() {
  const { width, height, rate } = sequence();
  let n = get().project.sequences.length + 1;
  while (get().project.sequences.some((s) => s.name === `Sequence ${n}`)) n++;
  const seq = makeSequence({ name: `Sequence ${n}`, width, height, rate: [...rate] });
  edit((p) => void p.sequences.push(seq));
  openSequence(seq.id);
}
export function duplicateSequence(id: string) {
  const from = get().project.sequences.find((s) => s.id === id);
  if (!from) return;
  const seq = structuredClone(from);
  seq.id = uid();
  seq.name = freeName(`${from.name} copy`);
  for (const x of [...seq.markers, ...seq.captions]) x.id = uid();
  const copies: Clip[] = [];
  for (const t of tracksOf(seq)) {
    t.id = uid();
    const ids = new Map<string, string>();
    t.clips = t.clips.map((c) => {
      const copy = copyClip(c);
      ids.set(c.id, copy.id);
      copies.push(copy);
      return copy;
    });
    for (const tr of t.transitions) {
      tr.id = uid();
      tr.left = tr.left && (ids.get(tr.left) ?? null);
      tr.right = tr.right && (ids.get(tr.right) ?? null);
    }
  }
  freshLinks(copies);
  edit((p) => void p.sequences.push(seq));
  openSequence(seq.id);
}
export function removeSequence(id: string) {
  const { sequences, activeSequenceId } = get().project;
  if (sequences.length === 1) return notify("A project needs at least one sequence.");
  const i = sequences.findIndex((s) => s.id === id);
  if (i < 0) return;
  if (id === activeSequenceId) openSequence((sequences[i + 1] ?? sequences[i - 1]).id);
  edit((p) => {
    p.sequences = p.sequences.filter((s) => s.id !== id);
  });
}

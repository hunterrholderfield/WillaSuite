import { sample } from "../../core/time";
import type { Animated, Clip, Effect, MediaRef, Sequence, TitleSpec } from "../../core/types";
import { naturalSize } from "../../engine/compositor";
import { type AnimPath, patchTitle, setValue } from "../../state/actions";
import { activeSequence, edit, get, set } from "../../state/store";

export function animated(clip: Clip, path: AnimPath): Animated | null {
  const at = path.indexOf("/");
  if (at < 0) return clip.props[path as keyof Clip["props"]] ?? null;
  const value = clip.effects.find((e) => e.id === path.slice(0, at))?.params[path.slice(at + 1)];
  return typeof value === "object" ? value : null;
}

/** The selected clips, apart by what they are: pictures and sounds have different settings. */
export function pickClips(seq: Sequence, ids: string[]) {
  const from = (tracks: Sequence["video"]) =>
    tracks.flatMap((t) => t.clips.filter((c) => ids.includes(c.id)));
  return { video: from(seq.video), audio: from(seq.audio) };
}

/** The effect in the same place on another clip: the nth of its type. */
export function peerEffect(from: Clip, effect: Effect, to: Clip): Effect | undefined {
  if (from === to) return effect;
  const n = from.effects.filter((e) => e.type === effect.type).indexOf(effect);
  return to.effects.filter((e) => e.type === effect.type)[n];
}

/** Changes one effect on every given clip as one undo step. */
export function editEffects(
  clips: Clip[],
  effect: Effect,
  change: (effects: Effect[], index: number) => void,
  merge?: string,
) {
  const targets = clips.flatMap((c) => peerEffect(clips[0], effect, c)?.id ?? []);
  edit((_p, seq) => {
    for (const t of [...seq.video, ...seq.audio])
      for (const c of t.clips) {
        const i = c.effects.findIndex((e) => targets.includes(e.id));
        if (i >= 0) change(c.effects, i);
      }
  }, merge);
}

/**
 * Changes a title. Clips are placed by their middle, so text aligned to a side would drift as it
 * grows. This moves the clip so that the aligned edge stays put.
 */
export function editTitle(id: string, patch: Partial<TitleSpec>, merge = `title-${id}`) {
  const size = () => {
    const seq = activeSequence(get().project);
    const clip = seq.video.flatMap((t) => t.clips).find((c) => c.id === id);
    return clip?.title
      ? { clip, title: clip.title, width: naturalSize(seq, clip, undefined).width }
      : null;
  };
  const before = size();
  patchTitle(id, patch, merge);
  const after = size();
  if (!before || !after || after.title.align === "center" || patch.align) return;
  const { props, start } = after.clip;
  if (props.x.keys.length || props.y.keys.length) return;
  const t = get().frame - start;
  const side = after.title.align === "left" ? 0.5 : -0.5;
  const by = ((after.width - before.width) * side * sample(props.scale, t)) / 100;
  if (Math.abs(by) < 0.5) return;
  const turn = (sample(props.rotation, t) * Math.PI) / 180;
  setValue([id], "x", Math.round(props.x.value + by * Math.cos(turn)), merge);
  if (turn) setValue([id], "y", Math.round(props.y.value + by * Math.sin(turn)), merge);
}

export const mediaOf = (media: MediaRef[], clip: Clip) => media.find((m) => m.id === clip.mediaId);

const HISTORY = 200;
/** Runs several edits and leaves one undo step behind. */
export function asOneStep(run: () => void) {
  const { past, project } = get();
  run();
  if (get().project !== project) set({ past: [...past.slice(-HISTORY + 1), project] });
}

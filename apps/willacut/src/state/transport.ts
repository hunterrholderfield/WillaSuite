/** Playback controls for whichever viewer is showing (`viewer` in the store). */
import { toFrames, toSeconds } from "../core/time";
import { openSource, play } from "../engine/player";
import { get, set, setFrame } from "./store";

export function togglePlay() {
  play(get().shuttle ? 0 : 1);
}

export function pause() {
  if (get().shuttle) play(0);
}

/** Like the J, K and L keys: repeated presses in one direction go 1x, 2x, 4x, 8x. K stops. */
export function shuttle(direction: -1 | 0 | 1) {
  const now = get().shuttle;
  const same = direction !== 0 && Math.sign(now) === direction;
  play(same ? direction * Math.min(8, Math.abs(now) * 2) : direction);
}

/** Moves by frames and stops playback. */
export function step(frames: number) {
  pause();
  const { viewer, frame, sourceTime } = get();
  if (viewer === "sequence") return setFrame(frame + frames);
  const source = openSource();
  if (!source) return;
  const { rate } = source.seq;
  const next = toSeconds(rate, Math.round(toFrames(rate, sourceTime)) + frames);
  set({ sourceTime: Math.min(source.ref.duration, Math.max(0, next)) });
}

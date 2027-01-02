import { indexAt } from "../core/timeline";
import { SoundPlayer } from "../engine/audio";
import { media } from "../engine/media";
import { get, notify, set, trackOf } from "./store";

const sound = new SoundPlayer(media);
let raf = 0;
let run = 0;

export const loopOf = (p: { range: [number, number] | null; length: number }): [number, number] =>
  p.range ?? [0, p.length];

export function stop() {
  run++;
  cancelAnimationFrame(raf);
  sound.stop();
  if (get().playing) set({ playing: false });
}

export async function play(from?: number) {
  const id = ++run;
  const { project: p, frame } = get();
  const [first, end] = loopOf(p);
  const start = from ?? (frame >= first && frame < end - 1 ? frame : first);
  set({ playing: true, frame: start, shapes: [] });
  let clock: () => number;
  try {
    clock = await sound.play(p, start / p.fps, end / p.fps);
  } catch (e) {
    if (id === run) {
      stop();
      notify(`Playback could not start: ${(e as Error).message}`, true);
    }
    return;
  }
  if (id !== run) return;
  const tick = () => {
    if (id !== run) return;
    const s = get();
    if (!s.playing) return stop();
    // An edit while playing, such as a new frame rate, starts the clock again from here.
    if (s.project !== p) return void play(Math.min(s.frame, loopOf(s.project)[1] - 1));
    const f = start + Math.floor(clock() * p.fps);
    if (f >= end) {
      if (s.loop) return void play(first);
      set({ frame: end - 1 });
      return stop();
    }
    if (f !== s.frame) set({ frame: f });
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

export const togglePlay = () => (get().playing ? stop() : void play());

/** Goes to a frame, with its slice of sound when `hear` is set. */
export function goTo(frame: number, hear = false) {
  if (get().playing) stop();
  const { project, frame: now } = get();
  const f = Math.min(project.length - 1, Math.max(0, Math.round(frame)));
  if (f === now) return;
  set({ frame: f, shapes: [] });
  if (hear) sound.blip(project, f);
}

/** Jumps to where the previous or next drawing on this layer starts. */
export function jump(dir: -1 | 1) {
  const s = get();
  const t = trackOf(s.project, s.active);
  if (!t) return goTo(s.frame + dir, true);
  const i = indexAt(t, s.frame);
  const on = t.cells[i]?.at === s.frame;
  const to = t.cells[dir > 0 ? i + 1 : on ? i - 1 : i];
  goTo(to ? to.at : dir > 0 ? s.project.length - 1 : 0, true);
}

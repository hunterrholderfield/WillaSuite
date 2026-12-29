import { SoundPlayer } from "../engine/audio";
import { media } from "../engine/media";
import { activeScene, get, notify, set } from "./store";

const sound = new SoundPlayer(media);
let raf = 0;
let run = 0;

export function stop() {
  run++;
  cancelAnimationFrame(raf);
  sound.stop();
  if (get().playing) set({ playing: false });
}

export async function play() {
  const id = ++run;
  const { project, frame } = get();
  const scene = activeScene(project);
  const [first, end] = scene.range;
  const from = frame >= first && frame < end - 1 ? frame : first;
  set({ playing: true, frame: from, keys: [] });
  let clock: (() => number) | null;
  try {
    clock = await sound.play(project, scene, from / scene.fps, end / scene.fps);
  } catch (e) {
    if (id === run) {
      stop();
      notify(`Playback could not start: ${(e as Error).message}`, true);
    }
    return;
  }
  if (id !== run || !clock) return;
  const tick = () => {
    if (id !== run) return;
    const s = get();
    if (!s.playing || activeScene(s.project).id !== scene.id) return stop();
    const f = from + Math.floor(clock() * scene.fps);
    if (f >= end) {
      if (s.loop) {
        set({ frame: first });
        void play();
      } else {
        set({ frame: end - 1 });
        stop();
      }
      return;
    }
    if (f !== s.frame) set({ frame: f });
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

export function togglePlay() {
  if (get().playing) stop();
  else void play();
}

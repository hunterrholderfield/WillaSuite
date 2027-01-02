import type { Project } from "../core/types";
import type { MediaStore } from "./media";

/** Starts every sound so that second `from` of the animation is heard at context time `when`. */
function schedule(
  ctx: BaseAudioContext,
  p: Project,
  media: MediaStore,
  from: number,
  to: number,
  when: number,
): AudioBufferSourceNode[] {
  const nodes: AudioBufferSourceNode[] = [];
  for (const s of p.sounds) {
    const buffer = media.get(s.asset)?.sound;
    if (!buffer || s.muted) continue;
    const at = s.start / p.fps;
    const start = Math.max(from, at);
    const end = Math.min(to, at + buffer.duration);
    if (end <= start) continue;
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = s.gain;
    node.connect(gain).connect(ctx.destination);
    node.start(when + start - from, start - at, end - start);
    nodes.push(node);
  }
  return nodes;
}

const audible = (p: Project, media: MediaStore) =>
  p.sounds.some((s) => !s.muted && media.get(s.asset)?.sound);

/** Plays the sound live and keeps the clock that the picture follows. */
export class SoundPlayer {
  private nodes: AudioBufferSourceNode[] = [];

  constructor(private media: MediaStore) {}

  /** Returns a function giving the seconds since playback began. */
  async play(p: Project, from: number, to: number): Promise<() => number> {
    this.stop();
    if (!audible(p, this.media)) {
      const t0 = performance.now();
      return () => (performance.now() - t0) / 1000;
    }
    const ctx = this.media.context;
    await ctx.resume();
    const zero = ctx.currentTime + 0.03;
    this.nodes = schedule(ctx, p, this.media, from, to, zero);
    return () => Math.max(0, ctx.currentTime - zero);
  }

  /** Plays the sound of a single frame, for finding a syllable while moving along the timeline. */
  blip(p: Project, frame: number) {
    if (!audible(p, this.media)) return;
    this.stop();
    const ctx = this.media.context;
    void ctx.resume();
    const length = Math.max(0.06, 1 / p.fps);
    const from = frame / p.fps;
    this.nodes = schedule(ctx, p, this.media, from, from + length, ctx.currentTime);
  }

  stop() {
    for (const n of this.nodes) {
      n.stop();
      n.disconnect();
    }
    this.nodes = [];
  }
}

/** Mixes the sound for export. Returns null when there is none. */
export async function mixdown(
  p: Project,
  media: MediaStore,
  from: number,
  to: number,
): Promise<AudioBuffer | null> {
  if (!audible(p, media)) return null;
  const rate = 48000;
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil((to - from) * rate)), rate);
  if (!schedule(ctx, p, media, from, to, 0).length) return null;
  return ctx.startRendering();
}

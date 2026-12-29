import type { MediaStore } from "./media";
import { layerReader, nestedFrame } from "./render";
import type { Project, Scene } from "./types";

/** One stretch of sound on the scene's clock, in seconds. */
export interface Clip {
  assetId: string;
  /** When it is heard. */
  at: number;
  /** How long it is heard for. */
  length: number;
  /** Where in the file it starts. */
  offset: number;
  rate: number;
  /** Volume at a moment on the scene's clock, where 1 is unchanged. */
  gain(time: number): number;
}

/** Lists the sound in a scene, including sound inside nested scenes. */
export function collectClips(project: Project, scene: Scene, depth = 0): Clip[] {
  if (depth > 8) return [];
  const audible = scene.layers.filter(
    (l) => l.kind === "audio" || l.kind === "video" || l.kind === "scene",
  );
  const solo = scene.layers.some((l) => l.solo);
  const clips: Clip[] = [];
  for (const l of audible) {
    if (l.muted || (solo && !l.solo)) continue;
    const start = Math.max(0, l.in);
    const end = Math.min(scene.duration, l.out);
    if (end <= start) continue;
    const own = (time: number) =>
      Math.max(0, layerReader(scene, l, time * scene.fps).num("volume", 100) / 100);
    if (l.kind !== "scene") {
      if (!l.assetId) continue;
      let at = start / scene.fps;
      let offset = ((start - l.start) / scene.fps) * l.speed;
      if (offset < 0) {
        at -= offset / l.speed;
        offset = 0;
      }
      const length = end / scene.fps - at;
      if (length > 0)
        clips.push({ assetId: l.assetId, at, length, offset, rate: l.speed, gain: own });
      continue;
    }
    const nested = project.scenes.find((s) => s.id === l.sceneId);
    if (!nested) continue;
    // Map each nested clip onto this scene's clock, then trim it to the layer.
    const zero = l.start / scene.fps;
    for (const c of collectClips(project, nested, depth + 1)) {
      const from = Math.max(zero + c.at / l.speed, start / scene.fps);
      const to = Math.min(zero + (c.at + c.length) / l.speed, end / scene.fps);
      if (to <= from) continue;
      const inner = (time: number) => nestedFrame(scene, l, nested, time * scene.fps) / nested.fps;
      clips.push({
        assetId: c.assetId,
        at: from,
        length: to - from,
        offset: c.offset + ((from - zero) * l.speed - c.at) * c.rate,
        rate: c.rate * l.speed,
        gain: (time) => own(time) * c.gain(inner(time)),
      });
    }
  }
  return clips;
}

/** Schedules clips so that scene time `from` plays at the context time `when`. */
async function schedule(
  ctx: BaseAudioContext,
  media: MediaStore,
  clips: Clip[],
  from: number,
  to: number,
  when: () => number,
) {
  const loaded = await Promise.all(
    clips.map(async (c) => ({ c, buffer: await media.audio(c.assetId) })),
  );
  const zero = when();
  const nodes: AudioBufferSourceNode[] = [];
  for (const { c, buffer } of loaded) {
    const start = Math.max(from, c.at);
    const end = Math.min(to, c.at + c.length);
    if (!buffer || end <= start) continue;
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.playbackRate.value = c.rate;
    const gain = ctx.createGain();
    const steps = Math.min(4000, Math.max(2, Math.ceil((end - start) * 30)));
    const curve = Float32Array.from({ length: steps }, (_, i) =>
      c.gain(start + ((end - start) * i) / (steps - 1)),
    );
    if (curve.every((g) => g === curve[0])) gain.gain.value = curve[0];
    else gain.gain.setValueCurveAtTime(curve, zero + start - from, end - start);
    node.connect(gain).connect(ctx.destination);
    node.start(zero + start - from, c.offset + (start - c.at) * c.rate, (end - start) * c.rate);
    nodes.push(node);
  }
  return { nodes, zero };
}

/** Plays the scene's sound live and keeps the clock that the preview follows. */
export class SoundPlayer {
  private nodes: AudioBufferSourceNode[] = [];
  private run = 0;

  constructor(private media: MediaStore) {}

  /** Returns a function giving the seconds since playback began, or null if stopped while loading. */
  async play(
    project: Project,
    scene: Scene,
    from: number,
    to: number,
  ): Promise<(() => number) | null> {
    this.stop();
    const id = ++this.run;
    const clips = collectClips(project, scene).filter((c) => c.at < to && c.at + c.length > from);
    if (!clips.length) {
      const t0 = performance.now();
      return () => (performance.now() - t0) / 1000;
    }
    const ctx = this.media.context;
    await ctx.resume();
    const { nodes, zero } = await schedule(
      ctx,
      this.media,
      clips,
      from,
      to,
      () => ctx.currentTime + 0.03,
    );
    if (id !== this.run) {
      nodes.forEach(silence);
      return null;
    }
    this.nodes = nodes;
    return () => Math.max(0, ctx.currentTime - zero);
  }

  stop() {
    this.run++;
    this.nodes.forEach(silence);
    this.nodes = [];
  }
}

function silence(n: AudioBufferSourceNode) {
  n.stop();
  n.disconnect();
}

/** Mixes the scene's sound for export. Returns null when there is none. */
export async function mixdown(
  project: Project,
  scene: Scene,
  media: MediaStore,
  from: number,
  to: number,
): Promise<AudioBuffer | null> {
  const clips = collectClips(project, scene);
  const heard = await Promise.all(clips.map((c) => media.audio(c.assetId)));
  if (!heard.some(Boolean)) return null;
  const rate = 48000;
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil((to - from) * rate)), rate);
  await schedule(ctx, media, clips, from, to, () => 0);
  return ctx.startRendering();
}

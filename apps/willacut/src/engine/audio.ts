import { clipEnd, sample, toSeconds, transitionSpan } from "../core/time";
import type { Clip, Sequence, Track } from "../core/types";
import {
  connectEffects,
  effectsDelay,
  effectsShape,
  effectsTail,
  gainOf,
  type Knob,
} from "./audio-effects";
import { media } from "./media";
import { PcmReader, resample, type Stereo } from "./pcm";

/** One clip as it is heard, including the parts that a transition adds at its ends. */
export interface Part {
  clip: Clip;
  trackId: string;
  /** Frames. */
  from: number;
  to: number;
  /** Loudness from volume, fades and transitions at a frame, which need not be whole. */
  gain: (frame: number) => number;
  moving: boolean;
  /** Changes with everything that `gain` depends on besides the clip. */
  joins: string;
}

/** Only soloed tracks are heard when there are any. */
export const isAudible = (seq: Sequence, track: Track) =>
  !track.muted && (track.solo || !seq.audio.some((t) => t.solo));

export function partsOf(track: Track): Part[] {
  return track.clips.flatMap((clip) => {
    if (!clip.enabled || clip.kind !== "media" || !clip.mediaId) return [];
    let from = clip.start;
    let to = clipEnd(clip);
    const curves: ((frame: number) => number)[] = [];
    let joins = "";
    for (const tr of track.transitions) {
      if (tr.left !== clip.id && tr.right !== clip.id) continue;
      const span = transitionSpan(track, tr);
      if (!span) continue;
      const [a, b] = span;
      const through = (f: number) => Math.min(1, Math.max(0, (f - a) / (b - a)));
      // Equal power, so that the level does not dip in the middle.
      if (tr.right === clip.id) {
        from = Math.min(from, a);
        curves.push((f) => Math.sin((through(f) * Math.PI) / 2));
      } else {
        to = Math.max(to, b);
        curves.push((f) => Math.cos((through(f) * Math.PI) / 2));
      }
      joins += `${tr.right === clip.id ? "in" : "out"}${a}-${b};`;
    }
    const { volume } = clip.props;
    const gain = (frame: number) => {
      const t = frame - clip.start;
      let g = gainOf(sample(volume, t));
      if (clip.fadeIn > 0) g *= Math.min(1, Math.max(0, t / clip.fadeIn));
      if (clip.fadeOut > 0) g *= Math.min(1, Math.max(0, (clip.length - t) / clip.fadeOut));
      for (const curve of curves) g *= curve(frame);
      return g;
    };
    const moving = !!(volume.keys.length || clip.fadeIn || clip.fadeOut || curves.length);
    return [{ clip, trackId: track.id, from, to, gain, moving, joins }];
  });
}

/** Everything about a part that needs its sound to be read again when it changes. */
export const shapeOf = ({ clip: c, trackId, from, to }: Part) =>
  [
    trackId,
    from,
    to,
    c.mediaId,
    c.start,
    c.srcIn,
    c.speed,
    c.reverse,
    effectsShape(c.effects),
  ].join("/");

/** Seconds between points of a curve. */
const CURVE = 0.01;
/** Seconds that cover a change of a level, so that it does not click. */
const SMOOTH = 0.012;

interface Strip {
  input: GainNode;
  volume: GainNode;
  balance: Balance;
  heard: GainNode;
}

/** How loud each side is at a pan of -100 to 100. The far side fades and the near one stays. */
const leftOf = (pan: number) => Math.min(1, Math.max(0, 1 - pan / 100));
const rightOf = (pan: number) => leftOf(-pan);

/**
 * Moves sound to one side. A StereoPannerNode would add both sides of a stereo file together, which
 * makes the sound of most files twice as loud at the edges.
 */
class Balance {
  readonly input: ChannelSplitterNode;
  readonly output: ChannelMergerNode;
  readonly left: AudioParam;
  readonly right: AudioParam;
  constructor(ctx: BaseAudioContext, pan: number) {
    this.input = ctx.createChannelSplitter(2);
    this.output = ctx.createChannelMerger(2);
    const side = (channel: number, value: number) => {
      const node = ctx.createGain();
      node.gain.value = value;
      this.input.connect(node, channel);
      node.connect(this.output, 0, channel);
      return node.gain;
    };
    this.left = side(0, leftOf(pan));
    this.right = side(1, rightOf(pan));
  }
}

/** A gain that always carries two channels. */
function stereoGain(ctx: BaseAudioContext, value = 1): GainNode {
  const node = ctx.createGain();
  node.channelCount = 2;
  node.channelCountMode = "explicit";
  node.gain.value = value;
  return node;
}

/**
 * The mixing desk: clips into tracks into the master level. The same one plays and exports.
 * Sound starts at sample 0, which is `startFrame` of the sequence and `startAt` on the context.
 */
export class Mix {
  readonly output: GainNode;
  readonly strips = new Map<string, Strip>();
  startAt = 0;

  constructor(
    readonly ctx: BaseAudioContext,
    public seq: Sequence,
    readonly startFrame: number,
    /** Sequence seconds per second heard. */
    readonly tempo = 1,
    /** Taps for level meters. */
    readonly meter?: (id: string, from: AudioNode) => void,
  ) {
    this.output = stereoGain(ctx, gainOf(seq.masterVolume));
    for (const track of seq.audio) this.#strip(track);
    meter?.("master", this.output);
  }

  #strip(track: Track): Strip {
    const { ctx } = this;
    const input = stereoGain(ctx);
    const volume = stereoGain(ctx, gainOf(track.volume));
    const balance = new Balance(ctx, track.pan);
    const heard = stereoGain(ctx, isAudible(this.seq, track) ? 1 : 0);
    input.connect(volume).connect(balance.input);
    balance.output.connect(heard).connect(this.output);
    this.meter?.(track.id, heard);
    const strip = { input, volume, balance, heard };
    this.strips.set(track.id, strip);
    return strip;
  }

  strip(id: string): Strip {
    const track = this.seq.audio.find((t) => t.id === id);
    return this.strips.get(id) ?? this.#strip(track!);
  }

  /** Moves faders to where a changed sequence has them. */
  update(seq: Sequence) {
    this.seq = seq;
    const now = this.ctx.currentTime;
    const to = (param: AudioParam, value: number) => param.setTargetAtTime(value, now, 0.008);
    to(this.output.gain, gainOf(seq.masterVolume));
    for (const track of seq.audio) {
      const s = this.strips.get(track.id) ?? this.#strip(track);
      to(s.volume.gain, gainOf(track.volume));
      to(s.balance.left, leftOf(track.pan));
      to(s.balance.right, rightOf(track.pan));
      to(s.heard.gain, isAudible(seq, track) ? 1 : 0);
    }
  }

  /** The sample at which a frame is heard. */
  sampleOf(frame: number) {
    const seconds = toSeconds(this.seq.rate, frame - this.startFrame) / this.tempo;
    return Math.round(seconds * this.ctx.sampleRate);
  }

  frameOf(sample: number) {
    const [num, den] = this.seq.rate;
    return this.startFrame + ((sample / this.ctx.sampleRate) * this.tempo * num) / den;
  }

  timeOf(sample: number) {
    return this.startAt + sample / this.ctx.sampleRate;
  }
}

/** Plays one part into a mix. */
export class Voice {
  readonly shape: string;
  /** First sample not scheduled yet. */
  filled: number;
  readonly end: number;
  readonly delay: number;
  readonly tail: number;
  released = false;
  /** Set while a player is reading for it. */
  busy = false;
  #level: GainNode;
  #balance: Balance;
  #gate: GainNode;
  #input: GainNode;
  #effects: ReturnType<typeof connectEffects>;
  #sources = new Set<AudioBufferSourceNode>();
  #base: number;
  #step: number;

  constructor(
    readonly mix: Mix,
    public part: Part,
    readonly reader: PcmReader,
    from: number,
    /** Fades in over a moment, for a voice that takes over from another. */
    soft = false,
  ) {
    const { ctx, seq, tempo } = mix;
    const { clip } = part;
    this.shape = shapeOf(part);
    this.filled = Math.max(from, mix.sampleOf(part.from));
    this.end = mix.sampleOf(part.to);
    this.delay = effectsDelay(clip.effects);
    this.tail = effectsTail(clip.effects);
    const direction = clip.reverse ? -1 : 1;
    const into = toSeconds(seq.rate, mix.startFrame - clip.start) * clip.speed * direction;
    this.#base = (clip.srcIn + into) * reader.rate;
    this.#step = (direction * clip.speed * tempo * reader.rate) / ctx.sampleRate;

    this.#input = stereoGain(ctx);
    this.#effects = connectEffects(ctx, this.#input, clip.effects);
    this.#level = stereoGain(ctx);
    this.#balance = new Balance(ctx, 0);
    this.#gate = stereoGain(ctx, soft ? 0 : 1);
    this.#effects.output.connect(this.#level).connect(this.#balance.input);
    this.#balance.output.connect(this.#gate);
    this.#gate.connect(mix.strip(part.trackId).input);
  }

  get #knobs(): Knob[] {
    const { part } = this;
    const { pan } = part.clip.props;
    const { start } = part.clip;
    const turns = () => pan.keys.length > 1;
    return [
      { param: this.#level.gain, at: (t) => part.gain(start + t), moving: () => part.moving },
      { param: this.#balance.left, at: (t) => leftOf(sample(pan, t)), moving: turns },
      { param: this.#balance.right, at: (t) => rightOf(sample(pan, t)), moving: turns },
      ...this.#effects.knobs,
    ];
  }

  /** Reads the next `count` samples. The result schedules them. Calls must not overlap. */
  async read(count: number): Promise<() => void> {
    const from = this.filled;
    const to = Math.min(from + count, this.end);
    if (from >= to) return () => {};
    const data = await resample(this.reader, this.#base, this.#step, from, to - from);
    return () => this.#schedule(from, to, data);
  }

  #schedule(from: number, to: number, data: Stereo) {
    if (this.released) return;
    const { ctx } = this.mix;
    this.filled = to;
    this.#curves(from, to);
    const buffer = ctx.createBuffer(2, to - from, ctx.sampleRate);
    for (const c of [0, 1]) buffer.copyToChannel(data[c] as Float32Array<ArrayBuffer>, c);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.#input);
    const at = this.mix.timeOf(from) - this.delay;
    // Sound that is ready too late joins in where it should be by now.
    const now = ctx.currentTime;
    const late = now > 0 ? Math.max(0, now + 0.003 - at) : 0;
    if (late >= buffer.duration) return;
    source.start(at + late, late);
    this.#keep(source);
    if (to < this.end || !this.tail) return;
    // Some browsers stop an effect together with its last sound. Silence lets it ring out.
    const quiet = ctx.createBufferSource();
    quiet.buffer = ctx.createBuffer(2, ctx.sampleRate / 2, ctx.sampleRate);
    quiet.loop = true;
    quiet.connect(this.#input);
    const end = at + buffer.duration;
    quiet.start(Math.max(now, end - 0.02));
    quiet.stop(Math.max(now, end) + this.tail);
    this.#keep(quiet);
  }

  #keep(source: AudioBufferSourceNode) {
    this.#sources.add(source);
    source.onended = () => {
      source.disconnect();
      this.#sources.delete(source);
    };
  }

  /** Draws the curves of all levels between two samples. */
  #curves(from: number, to: number) {
    const { mix, part } = this;
    const step = Math.max(1, Math.round(CURVE * mix.ctx.sampleRate));
    const { start } = part.clip;
    for (const { param, at, moving } of this.#knobs) {
      const value = (n: number) => at(mix.frameOf(n) - start);
      let last = value(from);
      param.setValueAtTime(last, Math.max(0, mix.timeOf(from)));
      if (!moving()) continue;
      let flat = true;
      for (let n = from; n < to; ) {
        const before = n;
        n = Math.min(to, n + step);
        const v = value(n);
        if (v === last) {
          flat = true;
          continue;
        }
        // Ends a quiet stretch, because a ramp starts at the previous point.
        if (flat) param.setValueAtTime(last, Math.max(0, mix.timeOf(before)));
        param.linearRampToValueAtTime(v, Math.max(0, mix.timeOf(n)));
        flat = false;
        last = v;
      }
    }
  }

  /** Takes over changed numbers of a clip that otherwise stays the same. */
  retune(part: Part) {
    this.part = part;
    this.#effects.update(part.clip.effects);
    const { mix } = this;
    const { currentTime, sampleRate } = mix.ctx;
    const soon = Math.ceil((currentTime + SMOOTH - mix.startAt) * sampleRate);
    for (const { param, at } of this.#knobs) {
      const now = param.value;
      param.cancelScheduledValues(currentTime);
      param.setValueAtTime(now, currentTime);
      const n = Math.max(soon, mix.sampleOf(part.from));
      param.linearRampToValueAtTime(at(mix.frameOf(n) - part.clip.start), currentTime + SMOOTH);
    }
    if (soon < this.filled) this.#curves(Math.max(soon, mix.sampleOf(part.from)), this.filled);
  }

  /** Opens a voice that was made `soft`. */
  open(at: number) {
    this.#gate.gain.setValueAtTime(0, at);
    this.#gate.gain.linearRampToValueAtTime(1, at + SMOOTH);
  }

  /** Fades out and lets go of everything. */
  release(at = this.mix.ctx.currentTime) {
    if (this.released) return;
    this.released = true;
    this.reader.close();
    const { gain } = this.#gate;
    gain.cancelScheduledValues(at);
    gain.setValueAtTime(1, at);
    gain.linearRampToValueAtTime(0, at + SMOOTH);
    for (const s of this.#sources) s.stop(at + SMOOTH);
    const left = at + SMOOTH - this.mix.ctx.currentTime;
    setTimeout(() => this.#gate.disconnect(), left * 1000 + 100);
  }
}

/** A reader for the sound of a clip's file. Null when the file is missing or has none. */
export async function readerFor(clip: Clip, keep?: number): Promise<PcmReader | null> {
  const file = clip.mediaId ? media.file(clip.mediaId) : undefined;
  if (!file?.audio) return null;
  return new PcmReader(file, await file.audioRate(), keep);
}

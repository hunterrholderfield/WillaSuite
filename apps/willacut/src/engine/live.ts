import type { Sequence, Track } from "../core/types";
import { isAudible, Mix, type Part, partsOf, readerFor, shapeOf, Voice } from "./audio";

let context: AudioContext | null = null;
/** The one connection to the speakers. Browsers only allow sound after a click or key press. */
export function speakers(): AudioContext {
  context ??= new AudioContext({ latencyHint: "balanced" });
  if (context.state !== "running") context.resume().catch(() => {});
  return context;
}

/** Seconds of sound kept ready. Long, because timers in a hidden window run once a second. */
const AHEAD = 1.6;
const BLOCK = 0.4;
/** Seconds from the end of preparation until the first sound. */
const LEAD = 0.05;
/** Seconds given to a changed clip to take over from its old self. */
const SWAP = 0.15;

type Pair = [AnalyserNode, AnalyserNode];

/** Plays a sequence's sound from a frame, and tells the time by it. */
export class Live {
  /** False until sound and clock run. */
  running = false;
  #ctx = speakers();
  #mix: Mix;
  #voices = new Map<string, Voice>();
  /** Clips whose voice is being made. */
  #making = new Set<string>();
  /** Work that waits for the clock to start. */
  #queued: (() => void)[] = [];
  #meters = new Map<string, Pair>();
  #timer = 0;
  #stopped = false;
  /** Clock: a position in seconds and the system time it was true at. */
  #clock = { at: 0, now: 0, heard: 0, heardAt: 0 };
  #scratch = new Float32Array(2048);

  constructor(
    seq: Sequence,
    readonly startFrame: number,
    /** Speed. Silent when backwards or faster than double. */
    readonly shuttle: number,
  ) {
    this.#mix = new Mix(this.#ctx, seq, startFrame, shuttle, (id, from) => this.#meter(id, from));
    this.#mix.output.connect(this.#ctx.destination);
  }

  get #audible() {
    return this.shuttle > 0 && this.shuttle <= 2;
  }

  #meter(id: string, from: AudioNode) {
    const split = this.#ctx.createChannelSplitter(2);
    from.connect(split);
    const pair = [0, 1].map((i) => {
      const node = this.#ctx.createAnalyser();
      node.fftSize = this.#scratch.length;
      split.connect(node, i);
      return node;
    });
    this.#meters.set(id, pair as Pair);
  }

  /** Reads the first sound. Resolves when it is ready, or after a moment when reading is slow. */
  prepare(): Promise<unknown> {
    const first = this.#audible ? this.#schedule() : [];
    return Promise.race([Promise.all(first), new Promise((r) => setTimeout(r, 600))]);
  }

  /** Starts at a time of the speakers' clock, or as soon as possible. */
  begin(at = 0) {
    if (this.#stopped) return;
    // A whole sample, so that blocks fit together exactly.
    const { currentTime, sampleRate } = this.#ctx;
    this.#mix.startAt = Math.ceil(Math.max(at, currentTime + LEAD) * sampleRate) / sampleRate;
    const now = performance.now() / 1000;
    const ahead = this.#mix.startAt - currentTime;
    this.#clock = { at: -ahead - this.#latency, now, heard: currentTime, heardAt: now };
    this.running = true;
    for (const run of this.#queued) run();
    this.#queued = [];
    if (this.#audible) this.#timer = window.setInterval(() => this.#tick(), 100);
  }

  /** When a frame is played, on the speakers' clock. */
  timeOf(frame: number) {
    return this.#mix.timeOf(this.#mix.sampleOf(frame));
  }

  /** Goes silent at a time. */
  endAt(time: number) {
    this.#mix.output.gain.setValueAtTime(0, time);
  }

  get #latency() {
    // Not every browser tells the full delay to the speakers.
    return this.#ctx.outputLatency || this.#ctx.baseLatency || 0;
  }

  /** The frame heard right now, not rounded. */
  position(): number {
    if (!this.running) return this.startFrame;
    const c = this.#clock;
    const now = performance.now() / 1000;
    const heard = this.#ctx.currentTime;
    if (heard !== c.heard) {
      c.heard = heard;
      c.heardAt = now;
    }
    c.at += now - c.now;
    c.now = now;
    // Sound time moves in steps, so the system clock carries it and is pulled along gently.
    // Without a working sound device the system clock runs alone.
    if (now - c.heardAt < 0.25) {
      const off = heard + now - c.heardAt - this.#mix.startAt - this.#latency - c.at;
      c.at += Math.abs(off) > 0.08 ? off : off * 0.08;
    }
    const [num, den] = this.#mix.seq.rate;
    return this.startFrame + (Math.max(0, c.at) * this.shuttle * num) / den;
  }

  /** The sample the sound card is at. */
  get #now() {
    if (!this.running) return 0;
    return Math.max(0, (this.#ctx.currentTime - this.#mix.startAt) * this.#ctx.sampleRate);
  }

  /** Parts that sound within the time that is kept ready, by clip. */
  #upcoming(): Map<string, Part> {
    const from = this.#now;
    const to = from + AHEAD * this.#ctx.sampleRate;
    const { seq } = this.#mix;
    const near = (track: Track) =>
      partsOf(track).filter(
        (p) => this.#mix.sampleOf(p.to) > from && this.#mix.sampleOf(p.from) < to,
      );
    const parts = seq.audio.filter((t) => isAudible(seq, t)).flatMap(near);
    return new Map(parts.map((p) => [p.clip.id, p]));
  }

  #schedule(): Promise<unknown>[] {
    const jobs: Promise<unknown>[] = [];
    for (const [id, part] of this.#upcoming()) {
      const voice = this.#voices.get(id);
      if (!voice) jobs.push(this.#make(id, part, null));
      else void this.#extend(voice);
    }
    return jobs;
  }

  #tick() {
    if (this.#stopped) return;
    this.#schedule();
    const now = this.#now;
    const { sampleRate } = this.#ctx;
    for (const [id, voice] of this.#voices)
      if (now > voice.end + (voice.tail + 0.1) * sampleRate) {
        voice.release();
        this.#voices.delete(id);
      }
  }

  /** Makes a voice, or replaces `old` without a gap. Resolves when its first sound is read. */
  async #make(id: string, part: Part, old: Voice | null) {
    if (this.#making.has(id)) return;
    this.#making.add(id);
    try {
      const reader = await readerFor(part.clip);
      if (!reader) {
        old?.release();
        this.#voices.delete(id);
        return;
      }
      const rate = this.#ctx.sampleRate;
      const from = this.running ? Math.ceil(this.#now + (old ? SWAP : 0.03) * rate) : 0;
      const voice = new Voice(this.#mix, part, reader, from, !!old);
      const schedule = await voice.read(BLOCK * rate);
      const begin = () => {
        if (this.#stopped || (old && this.#voices.get(id) !== old)) return voice.release();
        this.#voices.set(id, voice);
        schedule();
        if (old) {
          const at = Math.max(this.#ctx.currentTime, this.#mix.timeOf(from));
          voice.open(at);
          old.release(at);
        }
        void this.#extend(voice);
      };
      if (this.running || this.#stopped) begin();
      else this.#queued.push(begin);
    } catch (e) {
      console.warn("Reading sound failed", e);
      return;
    } finally {
      this.#making.delete(id);
    }
    // The sequence may have changed again in the meantime.
    if (this.running) this.#refresh();
  }

  async #extend(voice: Voice) {
    if (voice.busy) return;
    voice.busy = true;
    const rate = this.#ctx.sampleRate;
    try {
      while (!voice.released && voice.filled < Math.min(voice.end, this.#now + AHEAD * rate))
        (await voice.read(BLOCK * rate))();
    } catch (e) {
      console.warn("Reading sound failed", e);
    } finally {
      voice.busy = false;
    }
  }

  /** Carries edits over into what is playing. */
  update(seq: Sequence) {
    if (this.#stopped || seq === this.#mix.seq) return;
    this.#mix.update(seq);
    if (this.running) this.#refresh();
  }

  #refresh() {
    if (this.#stopped || !this.#audible) return;
    const { seq } = this.#mix;
    const parts = new Map(
      seq.audio.flatMap((t) => (isAudible(seq, t) ? partsOf(t) : [])).map((p) => [p.clip.id, p]),
    );
    for (const [id, voice] of this.#voices) {
      const part = parts.get(id);
      if (!part) {
        // A muted track fades out by its own fader.
        voice.release(this.#ctx.currentTime + 0.03);
        this.#voices.delete(id);
      } else if (shapeOf(part) !== voice.shape) {
        const here = this.#now;
        if (
          this.#mix.sampleOf(part.to) <= here ||
          this.#mix.sampleOf(part.from) > here + AHEAD * this.#ctx.sampleRate
        ) {
          voice.release();
          this.#voices.delete(id);
        } else void this.#make(id, part, voice);
      } else if (part.clip !== voice.part.clip || part.joins !== voice.part.joins)
        voice.retune(part);
    }
    this.#schedule();
  }

  /** Peak level per meter, left and right, in decibels. */
  levels(): Record<string, [number, number]> {
    const peak = (node: AnalyserNode) => {
      node.getFloatTimeDomainData(this.#scratch);
      let max = 0;
      for (const v of this.#scratch) max = Math.max(max, Math.abs(v));
      return max > 1e-5 ? 20 * Math.log10(max) : -100;
    };
    return Object.fromEntries([...this.#meters].map(([id, [l, r]]) => [id, [peak(l), peak(r)]]));
  }

  stop() {
    if (this.#stopped) return;
    this.#stopped = true;
    this.running = false;
    clearInterval(this.#timer);
    for (const voice of this.#voices.values()) voice.release();
    this.#voices.clear();
    const { output } = this.#mix;
    output.gain.cancelScheduledValues(0);
    output.gain.setTargetAtTime(0, this.#ctx.currentTime, 0.006);
    setTimeout(() => output.disconnect(), 100);
  }
}

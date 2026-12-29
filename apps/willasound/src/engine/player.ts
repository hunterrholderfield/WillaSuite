/** Playback: keeps the audio thread up to date with the session, and tells what is being heard. */
import { getBuffer } from "../model/audio";
import type { Id, Project } from "../model/types";
import { useStore } from "../state/store";
import type { Anchor, FromDeck, MeterNames, ToDeck } from "./deck";
import { buffersOf, diff, type MixSession, toMix } from "./session";
import type { Meter, Player } from "./types";
import workletUrl from "./worklet.ts?worker&url";

/** A paused context lets the computer sleep. This many ms after the last sound is soon enough. */
const REST = 20000;
const SCOPE = 32768;
/** The shortest loop, in samples. */
const MIN_LOOP = 128;

interface Output {
  rate: number;
  context: AudioContext;
  node: AudioWorkletNode;
  sides: AnalyserNode[];
  /** What the audio thread has. */
  session: MixSession | null;
  sent: Set<Id>;
}

const tidy = (loop: [number, number] | null | undefined): [number, number] | null => {
  if (!loop) return null;
  const from = Math.max(0, Math.round(loop[0]));
  return [from, Math.max(from + MIN_LOOP, Math.round(loop[1]))];
};

/** Rejects when it takes too long, which is what browsers do without a sound device: nothing. */
const within = <T>(promise: Promise<T>, ms: number, message: string) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });

/** The audio clock at the speakers, in seconds, moving evenly. */
class Clock {
  private offset: number | null = null;
  private asked = 0;
  constructor(private readonly context: AudioContext) {}
  private measure(now: number): number {
    const { context } = this,
      stamp = context.getOutputTimestamp?.();
    if (stamp?.contextTime && stamp.performanceTime) {
      const age = now - stamp.performanceTime / 1000,
        at = stamp.contextTime + age;
      // Some browsers report times that never move, or that are ahead of what has been made.
      if (age > -0.1 && age < 1 && at <= context.currentTime + 0.1 && at > context.currentTime - 2)
        return at;
    }
    return context.currentTime - (context.outputLatency || context.baseLatency || 0);
  }
  now(): number {
    const now = performance.now() / 1000;
    if (this.offset === null || now - this.asked > 0.004) {
      const offset = this.measure(now) - now,
        off = this.offset === null ? 1 : offset - this.offset;
      // The audio clock moves in jumps, so it only steers this one gently.
      this.offset =
        this.offset === null || Math.abs(off) > 0.08 ? offset : this.offset + off * 0.04;
      this.asked = now;
    }
    return now + this.offset;
  }
}

class WorkletPlayer implements Player {
  playing = false;
  onEnd: (() => void) | null = null;
  private project: Project | null = null;
  private output: Promise<Output> | null = null;
  private ready: Output | null = null;
  private clock: Clock | null = null;
  /** Counts calls to play and stop, to tell late answers apart. */
  private run = 0;
  /** The last of those that the audio thread was told to play. */
  private started = 0;
  private from = 0;
  private end = Infinity;
  /** A loop that was set while playback was still starting. */
  private looped: [number, number] | null | undefined;
  private anchors: Anchor[] = [];
  private names: MeterNames = { tracks: [], effects: [] };
  private meters: { frame: number; names: MeterNames; values: Float32Array }[] = [];
  /** When each track last made a sound. */
  private loud = new Map<Id, number>();
  private rest: ReturnType<typeof setTimeout> | undefined;
  private readonly scratch = new Float32Array(SCOPE);

  constructor() {
    useStore.subscribe((s, old) => {
      if (s.metronome !== old.metronome) this.send({ type: "metronome", on: s.metronome });
    });
  }

  private send(message: ToDeck, transfer: Transferable[] = []) {
    this.ready?.node.port.postMessage(message, transfer);
  }

  private open(rate: number): Promise<Output> {
    // With a rate given, the browser converts to whatever the device runs at.
    const context = new AudioContext({ sampleRate: rate, latencyHint: "balanced" });
    const make = async (): Promise<Output> => {
      await context.audioWorklet.addModule(workletUrl);
      const node = new AudioWorkletNode(context, "willasound-player", {
          numberOfInputs: 0,
          outputChannelCount: [2],
        }),
        split = new ChannelSplitterNode(context, { numberOfOutputs: 2 }),
        sides = [0, 1].map((side) => {
          const analyser = new AnalyserNode(context, { fftSize: SCOPE });
          split.connect(analyser, side);
          return analyser;
        });
      node.connect(split);
      node.connect(context.destination);
      return { rate, context, node, sides, session: null, sent: new Set() };
    };
    return make().catch((e) => {
      void context.close();
      throw e;
    });
  }

  private close() {
    const { output } = this;
    if (this.playing) this.stop();
    clearTimeout(this.rest);
    this.output = this.ready = this.clock = null;
    this.meters = [];
    void output?.then(
      ({ context }) => context.close(),
      () => {},
    );
  }

  private connect(rate: number): Promise<Output> {
    if (this.output) return this.output;
    const output = this.open(rate).then(
      (ready) => {
        if (this.output !== output) return ready;
        this.ready = ready;
        this.clock = new Clock(ready.context);
        ready.node.port.onmessage = (e: MessageEvent<FromDeck>) => {
          if (this.ready === ready) this.receive(e.data);
        };
        ready.node.onprocessorerror = () => {
          if (this.ready !== ready) return;
          this.close();
          this.onEnd?.();
        };
        this.send({ type: "metronome", on: useStore.getState().metronome });
        this.sync();
        return ready;
      },
      (e) => {
        // The next try starts over.
        if (this.output === output) this.output = null;
        throw e;
      },
    );
    this.output = output;
    return output;
  }

  load(project: Project) {
    if (this.project && this.project.rate !== project.rate) this.close();
    this.project = project;
    if (this.ready) this.sync();
    // Getting ready early makes the first play start at once. Failures show up there.
    else this.connect(project.rate).catch(() => {});
  }

  private sync() {
    const { ready, project } = this;
    if (!ready || !project) return;
    const session = toMix(project),
      patch = diff(ready.session, session);
    ready.session = session;
    if (!patch) return;
    // Buffers go first, because the session uses them.
    const used = patch.clips.length || patch.heads.length ? buffersOf(session) : ready.sent;
    for (const id of used) {
      const buffer = ready.sent.has(id) ? undefined : getBuffer(id);
      if (!buffer) continue;
      const channels = buffer.channels.map((c) => c.slice());
      this.send(
        { type: "buffer", id, channels },
        channels.map((c) => c.buffer),
      );
      ready.sent.add(id);
    }
    this.send({ type: "session", patch });
    const ids = [...ready.sent].filter((id) => !used.has(id));
    if (!ids.length) return;
    this.send({ type: "drop", ids });
    for (const id of ids) ready.sent.delete(id);
  }

  async play(from: number, options: { loop?: [number, number] | null; end?: number } = {}) {
    if (!this.project) return;
    clearTimeout(this.rest);
    const run = ++this.run,
      loop = tidy(options.loop);
    this.from = Math.max(0, Math.round(from));
    this.end = options.end === undefined ? Infinity : Math.round(options.end);
    this.anchors = [];
    this.looped = undefined;
    this.playing = true;
    try {
      const { context } = await this.connect(this.project.rate);
      if (this.run !== run) return;
      if (context.state !== "running")
        await within(
          context.resume(),
          3000,
          "No sound output was found. Connect speakers or headphones, then try again.",
        );
    } catch (e) {
      if (this.run === run) this.playing = false;
      throw e;
    }
    // Stopped or started again in the meantime.
    if (this.run !== run) return;
    this.started = run;
    this.send({
      type: "play",
      run,
      from: this.from,
      loop: this.looped === undefined ? loop : this.looped,
      end: Number.isFinite(this.end) ? this.end : null,
    });
  }

  setLoop(loop: [number, number] | null) {
    if (!this.playing) return;
    if (this.started === this.run) this.send({ type: "loop", loop: tidy(loop) });
    else this.looped = tidy(loop);
  }

  stop() {
    this.run++;
    this.playing = false;
    this.anchors = [];
    this.send({ type: "stop" });
    this.relax();
  }
  private relax() {
    clearTimeout(this.rest);
    this.rest = setTimeout(() => {
      if (!this.playing) void this.ready?.context.suspend();
    }, REST);
  }

  private receive(m: FromDeck) {
    if (m.type === "names") this.names = m.names;
    else if (m.type === "meters") {
      const { names } = this;
      this.meters.push({ frame: m.frame, names, values: m.values });
      if (this.meters.length > 200) this.meters.shift();
      names.tracks.forEach((id, i) => {
        if (m.values[i * 4] + m.values[i * 4 + 1] > 1e-5) this.loud.set(id, m.frame);
      });
    } else if (m.run !== this.run) return;
    else if (m.type === "anchor") this.anchors.push(m);
    else {
      const wait = Math.max(0, m.frame - this.heard()) / (this.ready?.rate ?? 1);
      setTimeout(() => {
        if (this.run !== m.run) return;
        this.playing = false;
        this.relax();
        this.onEnd?.();
      }, wait * 1000);
    }
  }

  /** The frame of the audio clock that is at the speakers now. */
  private heard() {
    return this.ready && this.clock ? this.clock.now() * this.ready.rate : 0;
  }

  position() {
    const heard = this.heard(),
      { anchors } = this;
    while (anchors.length > 1 && anchors[1].frame <= heard) anchors.shift();
    const anchor = anchors[0];
    if (!anchor) return this.from;
    const at = anchor.at + Math.max(0, heard - anchor.frame),
      { loop } = anchor;
    if (!loop || anchor.at >= loop[1]) return Math.min(at, Math.max(this.end, anchor.at));
    return at < loop[1] ? at : loop[0] + ((at - loop[0]) % (loop[1] - loop[0]));
  }

  private moment() {
    const heard = this.heard(),
      { meters } = this;
    while (meters.length > 1 && meters[1].frame <= heard) meters.shift();
    const now = meters[0];
    return now && this.ready && heard - now.frame < this.ready.rate * 0.3 ? now : undefined;
  }

  meter(id: Id | "main"): Meter | undefined {
    const now = this.moment(),
      i = now ? now.names.tracks.indexOf(id) * 4 : -1;
    if (!now || !this.ready || i < 0) return undefined;
    if (now.frame - (this.loud.get(id) ?? -Infinity) > this.ready.rate) return undefined;
    const v = now.values;
    return { peak: [v[i], v[i + 1]], rms: [v[i + 2], v[i + 3]] };
  }

  reduction(effect: Id) {
    const now = this.moment(),
      i = now ? now.names.effects.indexOf(effect) : -1;
    return now && i >= 0 ? now.values[now.names.tracks.length * 4 + i] : 0;
  }

  scope(left: Float32Array, right: Float32Array) {
    [left, right].forEach((out, side) => {
      out.fill(0);
      if (!this.ready) return;
      this.ready.sides[side].getFloatTimeDomainData(this.scratch);
      const n = Math.min(out.length, SCOPE);
      out.set(this.scratch.subarray(SCOPE - n), out.length - n);
    });
  }
}

export const createPlayer = (): Player => new WorkletPlayer();

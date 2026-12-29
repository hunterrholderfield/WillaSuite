/** What runs in the audio thread: a mixer with a play button, driven by messages. */
import type { Id } from "../model/types";
import { Mixer } from "./mixer";
import { applyPatch, type MixSession, type Patch } from "./session";

export type ToDeck =
  | { type: "buffer"; id: Id; channels: Float32Array[] }
  | { type: "drop"; ids: Id[] }
  | { type: "session"; patch: Patch }
  | { type: "play"; run: number; from: number; loop: [number, number] | null; end: number | null }
  | { type: "loop"; loop: [number, number] | null }
  | { type: "stop" }
  | { type: "metronome"; on: boolean };

/** From this frame of the audio clock on, playback is heard from `at`, at normal speed and round the loop. */
export interface Anchor {
  frame: number;
  at: number;
  loop: [number, number] | null;
}
export interface MeterNames {
  tracks: Id[];
  effects: Id[];
}
/** `run` is the number of the `play` message that this belongs to. */
export type FromDeck =
  | ({ type: "anchor"; run: number } & Anchor)
  | { type: "ended"; run: number; frame: number }
  | { type: "names"; names: MeterNames }
  | { type: "meters"; frame: number; values: Float32Array };

const METER_EVERY = 1024;
/** Quieter than this counts as silence. */
export const SILENT = 1e-5;
/** The longest that effects may ring on after the end, in seconds. */
export const MAX_TAIL = 10;
/** How much silence shows that nothing more will come. Echoes have pauses, but none longer than their tail. */
export const quietTime = (mixer: Mixer) => Math.min(2.5, Math.max(0.1, mixer.tail)) * mixer.rate;

export class Deck {
  readonly mixer: Mixer;
  private session: MixSession | null = null;
  private names: MeterNames = { tracks: [], effects: [] };
  /** The latest play or stop, which waits for what is playing to fade out. */
  private next: Extract<ToDeck, { type: "play" | "stop" }> | null = null;
  private run = 0;
  private active = false;
  private loop: [number, number] | null = null;
  /** The delay that the last anchor was made for, or -1 to make a new one. */
  private anchored = -1;
  private ended = false;
  private quiet = 0;
  private metered = 0;

  constructor(
    rate: number,
    private readonly post: (message: FromDeck, transfer?: Transferable[]) => void,
  ) {
    this.mixer = new Mixer(rate);
  }

  receive(m: ToDeck) {
    switch (m.type) {
      case "buffer":
        return this.mixer.addBuffer(m.id, m.channels);
      case "drop":
        for (const id of m.ids) this.mixer.dropBuffer(id);
        return;
      case "session":
        this.session = applyPatch(this.session, m.patch);
        this.mixer.load(this.session);
        this.names = this.mixer.meterNames();
        return this.post({ type: "names", names: this.names });
      case "metronome":
        this.mixer.metronome = m.on;
        return;
      case "loop":
        if (this.next?.type === "play") this.next.loop = m.loop;
        // While effects ring out there is nothing left to go round.
        if (this.ended) return;
        this.loop = m.loop;
        this.mixer.setLoop(m.loop);
        this.anchored = -1;
        return;
      default:
        this.next = m;
    }
  }

  /** Fills both arrays. `frame` is the audio clock at the first sample. */
  process(left: Float32Array, right: Float32Array, frame: number) {
    const n = left.length;
    if (this.next && this.active) {
      this.mixer.render(left, right, n);
      for (let i = 0; i < n; i++) {
        const g = 1 - (i + 1) / n;
        left[i] *= g;
        right[i] *= g;
      }
      this.active = false;
      return;
    }
    if (this.next) this.begin(this.next);
    if (!this.active) {
      left.fill(0);
      right.fill(0);
      return;
    }
    const { mixer } = this;
    if (this.anchored !== mixer.latency) this.anchor(frame);
    mixer.render(left, right, n);
    // Starting in the middle of a sound would click.
    const first = mixer.elapsed - n - mixer.latency;
    if (first < 64)
      for (let i = 0; i < n; i++) {
        const g = Math.min(1, Math.max(0, first + i + 1) / 64);
        left[i] *= g;
        right[i] *= g;
      }
    this.meter(frame, n);
    this.finish(left, right, frame + n);
  }

  private begin(m: NonNullable<Deck["next"]>) {
    this.next = null;
    if (m.type === "stop") return this.mixer.halt();
    this.run = m.run;
    this.loop = m.loop;
    this.mixer.start(m.from, m);
    this.active = true;
    this.ended = false;
    this.anchored = -1;
    this.metered = this.quiet = 0;
  }

  private anchor(frame: number) {
    const { mixer, loop, run } = this,
      { latency } = mixer,
      lead = Math.max(0, latency - mixer.elapsed);
    this.anchored = latency;
    const at = mixer.behind(latency);
    this.post({ type: "anchor", run, frame: frame + lead, at, loop });
  }

  private meter(frame: number, n: number) {
    this.metered += n;
    if (this.metered < METER_EVERY) return;
    this.metered = 0;
    const values = this.mixer.readMeters(this.names);
    this.post({ type: "meters", frame, values }, [values.buffer]);
  }

  /** After the end, goes on until the effects have rung out. */
  private finish(left: Float32Array, right: Float32Array, frame: number) {
    const { mixer } = this,
      over = mixer.over - mixer.latency;
    if (over < 0) return;
    if (!this.ended) {
      this.ended = true;
      this.quiet = 0;
      this.post({ type: "ended", run: this.run, frame: frame - over });
    }
    for (let i = 0; i < left.length; i++)
      this.quiet = Math.abs(left[i]) + Math.abs(right[i]) > SILENT ? 0 : this.quiet + 1;
    if (this.quiet < quietTime(mixer) && over < MAX_TAIL * mixer.rate) return;
    this.active = false;
    mixer.halt();
  }
}

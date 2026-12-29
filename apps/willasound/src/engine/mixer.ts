/**
 * Turns a session into sound, a few samples at a time. The same code plays live and exports files, so what
 * you hear is what you get. No DOM here, and `render` allocates nothing.
 */
import { effectById } from "../dsp/effects";
import { defaults, type EffectDef, type Processor } from "../dsp/types";
import {
  clamp,
  dbToGain,
  type Effect,
  fadeGain,
  type Id,
  type Lane,
  laneValue,
  type Params,
  type Point,
} from "../model/types";
import type { MixClip, MixSession, MixTrack } from "./session";

/** Faders and automation move in steps of this many samples, with straight lines between. */
const STEP = 128;
/** How fast a fader follows an edit, in seconds. */
const GLIDE = 0.005;
/** How long an effect takes to come in or go away, in seconds. */
const SWITCH = 0.01;

/** A gain that never jumps. Automation is followed exactly; only edits are smoothed. */
class Gain {
  private from = 0;
  private to = 0;
  /** What is left of the jump made by the last edit. */
  private rest = 0;
  constructor(private readonly keep: number) {}
  get silent() {
    return this.from === 0 && this.to === 0 && this.rest === 0;
  }
  /** Goes to a value at once. */
  snap(value: number) {
    this.from = this.to = value;
    this.rest = 0;
  }
  /** Ends the current step early, `t` of the way through. */
  cut(t: number) {
    if (t < 1) this.to = this.from + (this.to - this.from) * t;
  }
  /** Says what the value should have been by now, after an edit changed it. */
  edited(value: number) {
    this.rest = this.to - value;
  }
  /** Heads for the value at the end of the next step. */
  step(value: number) {
    this.rest *= this.keep;
    if (Math.abs(this.rest) < 1e-6) this.rest = 0;
    this.from = this.to;
    this.to = value + this.rest;
  }
  apply(data: Float32Array, phase: number, n: number) {
    const { from, to } = this;
    if (from === to) {
      if (to !== 1) for (let i = 0; i < n; i++) data[i] *= to;
      return;
    }
    const slope = (to - from) / STEP;
    for (let i = 0; i < n; i++) data[i] *= from + slope * (phase + i);
  }
  add(source: Float32Array, out: Float32Array, phase: number, n: number) {
    const { from, to } = this;
    if (from === to) {
      if (to !== 0) for (let i = 0; i < n; i++) out[i] += source[i] * to;
      return;
    }
    const slope = (to - from) / STEP;
    for (let i = 0; i < n; i++) out[i] += source[i] * (from + slope * (phase + i));
  }
}

/** Holds sound back by a number of samples. Keeps the past even when that is 0, so it can grow without a hole. */
class Delay {
  private l = new Float32Array(8192);
  private r = new Float32Array(8192);
  private at = 0;
  private now = 0;
  private before = 0;
  private fade = 0;
  set(length: number, live: boolean) {
    if (length === this.now) return;
    if (length + STEP > this.l.length) this.grow(length + STEP);
    this.before = this.now;
    this.fade = live ? STEP : 0;
    this.now = length;
  }
  private grow(least: number) {
    let size = this.l.length;
    while (size < least) size *= 2;
    const l = new Float32Array(size),
      r = new Float32Array(size),
      mask = this.l.length - 1;
    for (let back = 1; back <= this.l.length; back++) {
      l[(this.at - back) & (size - 1)] = this.l[(this.at - back) & mask];
      r[(this.at - back) & (size - 1)] = this.r[(this.at - back) & mask];
    }
    this.l = l;
    this.r = r;
  }
  clear() {
    this.l.fill(0);
    this.r.fill(0);
    this.fade = 0;
  }
  /** Takes in sound without changing it. */
  hear(left: Float32Array, right: Float32Array, n: number) {
    const { l, r } = this,
      mask = l.length - 1;
    for (let i = 0; i < n; i++) {
      const w = (this.at + i) & mask;
      l[w] = left[i];
      r[w] = right[i];
    }
    this.at = (this.at + n) & 0x3fffffff;
  }
  process(left: Float32Array, right: Float32Array, n: number) {
    const start = this.at;
    this.hear(left, right, n);
    const { l, r, now, before } = this,
      mask = l.length - 1;
    if (!now && !this.fade) return;
    for (let i = 0; i < n; i++) {
      const a = (start + i - now) & mask;
      if (this.fade > 0) {
        const b = (start + i - before) & mask,
          t = this.fade-- / STEP;
        left[i] = l[a] + (l[b] - l[a]) * t;
        right[i] = r[a] + (r[b] - r[a]) * t;
      } else {
        left[i] = l[a];
        right[i] = r[a];
      }
    }
  }
}

const dryL = new Float32Array(STEP),
  dryR = new Float32Array(STEP);

/** One effect in a chain. */
class Slot {
  readonly id: Id;
  readonly type: string;
  readonly latency: number;
  readonly proc: Processor;
  on: boolean;
  /** How much of the effect is heard, from 0 to 1. */
  wet: number;
  gone = false;
  /** Has not made any sound yet. */
  private fresh = true;
  /** Is up to date with the sound that passes by. */
  private ready = false;
  private wait = 0;
  /** Keeps the sound in time while the effect is off. */
  private readonly dry: Delay | null;
  private params: Params = {};
  private lanes: { param: string; points: Point[] }[] = [];
  private stale = true;
  constructor(
    effect: Effect,
    private readonly def: EffectDef,
    rate: number,
  ) {
    this.id = effect.id;
    this.type = effect.type;
    this.on = effect.on;
    this.wet = effect.on ? 1 : 0;
    this.proc = def.create(rate);
    this.latency = Math.round(this.proc.latency ?? 0);
    this.dry = this.latency ? new Delay() : null;
    this.dry?.set(this.latency, false);
  }
  load(effect: Effect, lanes: Lane[]) {
    const params = { ...defaults(this.def.params), ...effect.params },
      prefix = `${effect.id}/`;
    if (Object.keys(params).some((k) => params[k] !== this.params[k])) this.stale = true;
    this.params = params;
    this.lanes = lanes
      .filter((l) => l.points.length && l.target.startsWith(prefix))
      .map((l) => ({ param: l.target.slice(prefix.length), points: l.points }));
    this.on = effect.on;
    this.gone = false;
  }
  get tail() {
    return this.on ? (this.def.tail?.(this.params) ?? 0) : 0;
  }
  automate(at: number) {
    for (let i = 0; i < this.lanes.length; i++) {
      const { param, points } = this.lanes[i],
        value = laneValue(points, at);
      if (value === this.params[param]) continue;
      this.params[param] = value;
      this.stale = true;
    }
    if (this.stale) this.proc.set(this.params);
    this.stale = false;
    if (this.fresh) this.forget();
  }
  /** Drops what was heard. Settings are given again, in case the processor goes back to its first ones. */
  private forget() {
    this.proc.reset();
    this.proc.set(this.params);
    this.fresh = false;
  }
  reset(at: number) {
    this.fresh = true;
    this.automate(at);
    this.dry?.clear();
    this.wet = this.on ? 1 : 0;
    this.ready = this.on;
  }
  process(left: Float32Array, right: Float32Array, n: number, speed: number) {
    if (!this.on && !this.wet) {
      this.ready = false;
      return this.dry?.process(left, right, n);
    }
    if (this.on && this.wet === 1) {
      this.dry?.hear(left, right, n);
      return this.proc.process(left, right, n);
    }
    if (!this.wet && !this.ready) {
      this.forget();
      this.ready = true;
      this.wait = this.latency;
    }
    for (let i = 0; i < n; i++) {
      dryL[i] = left[i];
      dryR[i] = right[i];
    }
    this.dry?.process(dryL, dryR, n);
    this.proc.process(left, right, n);
    for (let i = 0; i < n; i++) {
      if (!this.on) this.wet = Math.max(0, this.wet - speed);
      else if (this.wait > 0) this.wait--;
      else this.wet = Math.min(1, this.wet + speed);
      left[i] = dryL[i] + (left[i] - dryL[i]) * this.wet;
      right[i] = dryR[i] + (right[i] - dryR[i]) * this.wet;
    }
  }
}

/** The effects of one track. */
class Chain {
  slots: Slot[] = [];
  latency = 0;
  tail = 0;
  /** A new arrangement that waits until the track has been faded out. */
  private next: { effects: Effect[]; lanes: Lane[] } | null = null;
  private gate = 1;
  private hold = 0;
  private readonly speed: number;
  constructor(
    private readonly rate: number,
    private readonly find: (id: string) => EffectDef | undefined,
  ) {
    this.speed = 1 / (SWITCH * rate);
  }

  load(effects: Effect[], lanes: Lane[], live: boolean) {
    const known = new Map(this.slots.map((s) => [s.id, s])),
      slots = effects.flatMap((e) => {
        const def = this.find(e.type);
        if (!def) return [];
        const old = known.get(e.id),
          slot = old?.type === e.type ? old : new Slot(e, def, this.rate);
        return [{ slot, effect: e }];
      }),
      kept = new Set(slots.map((s) => s.slot)),
      stays = this.slots.filter((s) => kept.has(s)),
      moved = slots.filter((s) => stays.includes(s.slot)).some((s, i) => s.slot !== stays[i]),
      shifts =
        this.slots.some((s) => !kept.has(s) && s.latency) ||
        slots.some((s) => s.slot.latency && !stays.includes(s.slot));
    if (live && (moved || shifts)) {
      // Effects cannot trade places without a click, so the track is briefly faded out for that.
      this.next = { effects, lanes };
      return;
    }
    this.next = null;
    const out: Slot[] = [];
    let i = 0;
    const leaving = (until?: Slot) => {
      for (; i < this.slots.length && this.slots[i] !== until; i++) {
        const s = this.slots[i];
        if (!live || kept.has(s)) continue;
        s.on = false;
        s.gone = true;
        out.push(s);
      }
    };
    for (const { slot, effect } of slots) {
      if (stays.includes(slot)) {
        leaving(slot);
        i++;
      } else if (live) slot.wet = 0;
      slot.load(effect, lanes);
      out.push(slot);
    }
    leaving();
    this.slots = out;
    this.latency = out.reduce((n, s) => n + s.latency, 0);
    this.tail = out.reduce((n, s) => n + s.tail, 0);
  }

  /** Starts over, with nothing heard and nothing fading. */
  reset(at: number) {
    if (this.next) this.load(this.next.effects, this.next.lanes, false);
    this.slots = this.slots.filter((s) => !s.gone);
    for (const s of this.slots) s.reset(at);
    this.gate = 1;
    this.hold = 0;
  }

  /** `before` is the delay of the sound that comes in. */
  step(mixer: Mixer, before: number) {
    if (this.next && !this.gate) {
      this.load(this.next.effects, this.next.lanes, false);
      this.hold = this.latency;
    }
    for (let i = 0, late = before; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s.gone && !s.wet) {
        this.slots.splice(i--, 1);
        continue;
      }
      s.automate(mixer.behind(late));
      late += s.latency;
    }
  }

  process(left: Float32Array, right: Float32Array, n: number) {
    for (let i = 0; i < this.slots.length; i++) this.slots[i].process(left, right, n, this.speed);
    if (!this.next && this.gate === 1) return;
    for (let i = 0; i < n; i++) {
      if (this.next) this.gate = Math.max(0, this.gate - this.speed * 2);
      else if (this.hold > 0) this.hold--;
      else this.gate = Math.min(1, this.gate + this.speed * 2);
      left[i] *= this.gate;
      right[i] *= this.gate;
    }
  }
}

/** Peak and power since the last look. */
class Level {
  private l = 0;
  private r = 0;
  private ll = 0;
  private rr = 0;
  private n = 0;
  hear(left: Float32Array, right: Float32Array, n: number) {
    for (let i = 0; i < n; i++) {
      const l = Math.abs(left[i]),
        r = Math.abs(right[i]);
      if (l > this.l) this.l = l;
      if (r > this.r) this.r = r;
      this.ll += l * l;
      this.rr += r * r;
    }
    this.n += n;
  }
  read(out: Float32Array, at: number) {
    const n = this.n || 1;
    out[at] = this.l;
    out[at + 1] = this.r;
    out[at + 2] = Math.sqrt(this.ll / n);
    out[at + 3] = Math.sqrt(this.rr / n);
    this.l = this.r = this.ll = this.rr = this.n = 0;
  }
}

/** A clip with its samples at hand. */
interface Placed {
  start: number;
  end: number;
  clip: MixClip;
  pieces: { at: number; length: number; start: number; l: Float32Array; r: Float32Array }[];
}
interface Lineup {
  clips: Placed[];
  /** For each clip, where the last of it and all earlier ones ends. */
  reach: number[];
}
const EMPTY: Lineup = { clips: [], reach: [] };

/** A track or bus while it plays. */
class Strip {
  readonly l = new Float32Array(STEP);
  readonly r = new Float32Array(STEP);
  readonly left: Gain;
  readonly right: Gain;
  readonly chain: Chain;
  readonly delay = new Delay();
  readonly level = new Level();
  /** Where the sound goes after the fader. `strip` is null for the main output. */
  outs: { strip: Strip | null; level: number; gain: Gain }[] = [];
  lineup = EMPTY;
  /** What played before the last edit, while it is being faded out. */
  old: Lineup | null = null;
  fade = 0;
  gone = false;
  volume: Point[] | null = null;
  pan: Point[] | null = null;
  constructor(
    public track: MixTrack,
    rate: number,
    find: (id: string) => EffectDef | undefined,
    readonly keep: number,
  ) {
    this.left = new Gain(keep);
    this.right = new Gain(keep);
    this.chain = new Chain(rate, find);
  }
  /** Works out the gain of one side at a position. */
  side(right: boolean, at: number) {
    const { track } = this;
    if (track.mute || this.gone) return 0;
    const volume = dbToGain(this.volume ? laneValue(this.volume, at) : track.volume),
      pan = clamp(this.pan ? laneValue(this.pan, at) : track.pan, -1, 1),
      toward = right ? pan : -pan;
    if (!pan) return volume;
    // Mono sound moves at constant power. In stereo sound only the other side is turned down.
    return track.mono
      ? volume * Math.SQRT2 * Math.sin(((1 + toward) * Math.PI) / 4)
      : volume * (toward < 0 ? Math.cos((toward * Math.PI) / 2) : 1);
  }
}

export interface PlayRange {
  loop?: [number, number] | null;
  /** Clips are silent from here on, but effects ring out. */
  end?: number | null;
}

export class Mixer {
  /** Plays a click on every beat. */
  metronome = false;
  /** The position of the next sample that goes in. It is heard `latency` samples later. */
  pos = 0;
  /** Samples made since `start`. */
  elapsed = 0;
  private session: MixSession | null = null;
  private readonly buffers = new Map<Id, Float32Array[]>();
  private placed = new WeakMap<MixClip, Placed>();
  /** Audio tracks, then buses, including those that are fading out. */
  private tracks: Strip[] = [];
  private buses: Strip[] = [];
  private readonly strips = new Map<Id, Strip>();
  private readonly main: Chain;
  private readonly fader: Gain;
  private readonly mainLevel = new Level();
  /** Tracks that skip the buses wait here for them. */
  private readonly direct = new Delay();
  private readonly directL = new Float32Array(STEP);
  private readonly directR = new Float32Array(STEP);
  private readonly outL = new Float32Array(STEP);
  private readonly outR = new Float32Array(STEP);
  private readonly click = new Float32Array(STEP);
  private readonly clickR = new Float32Array(STEP);
  private readonly clickDelay = new Delay();
  private clickAge = Infinity;
  private clickHz = 0;
  private readonly tmpL = new Float32Array(STEP);
  private readonly tmpR = new Float32Array(STEP);
  private readonly keep: number;
  private trackLatency = 0;
  private busLatency = 0;
  private loop: [number, number] | null = null;
  private end = Infinity;
  private from = 0;
  private wrapped = false;
  private running = false;
  private edited = false;
  /** How far into the current step we are. */
  private phase = 0;
  private due = true;

  constructor(
    readonly rate: number,
    private readonly find: (id: string) => EffectDef | undefined = effectById,
  ) {
    this.keep = Math.exp(-STEP / (rate * GLIDE));
    this.fader = new Gain(this.keep);
    this.main = new Chain(rate, find);
  }

  /** Buffers must be here before a session that uses them. */
  addBuffer(id: Id, channels: Float32Array[]) {
    this.buffers.set(id, channels);
  }
  dropBuffer(id: Id) {
    this.buffers.delete(id);
  }

  /** The delay from a position going in to it being heard. */
  get latency() {
    return this.trackLatency + this.busLatency + this.main.latency;
  }
  /** The longest any effect keeps ringing, in seconds. */
  get tail() {
    const longest = (list: Strip[]) => list.reduce((n, s) => Math.max(n, s.chain.tail), 0);
    return longest(this.tracks) + longest(this.buses) + this.main.tail;
  }
  /** Samples since the end was passed, or less than 0 before it. */
  get over() {
    return this.looping ? -1 : this.pos - this.end;
  }
  private get looping() {
    return !!this.loop && this.pos < this.loop[1];
  }

  /** The position that went in `delay` samples ago. */
  behind(delay: number) {
    const at = this.pos - delay;
    if (this.wrapped && this.loop && at < this.loop[0]) {
      const [a, b] = this.loop;
      return b - 1 - ((a - at - 1) % (b - a));
    }
    return Math.max(at, Math.min(this.from, this.pos));
  }

  /** Changes what plays. Works at any time, and keeps the state of effects that are still there. */
  load(session: MixSession) {
    const live = this.running,
      old = this.session,
      audio: Strip[] = [],
      buses: Strip[] = [];
    this.session = session;
    this.edited = true;
    for (const track of session.tracks) {
      let strip = this.strips.get(track.id);
      const was = strip?.track;
      if (!strip || strip.track.kind !== track.kind) {
        strip = new Strip(track, this.rate, this.find, this.keep);
        this.strips.set(track.id, strip);
      }
      strip.gone = false;
      strip.track = track;
      (track.kind === "bus" ? buses : audio).push(strip);
      if (was === track) continue;
      if (was?.clips !== track.clips) {
        if (live) {
          strip.old = strip.lineup;
          strip.fade = STEP;
        }
        strip.lineup = this.lineup(track.clips);
      }
      const lane = (target: string) => {
        const points = track.lanes.find((l) => l.target === target)?.points;
        return points?.length ? points : null;
      };
      strip.volume = lane("volume");
      strip.pan = lane("pan");
      if (!was || was.effects !== track.effects || was.lanes !== track.lanes)
        strip.chain.load(track.effects, track.lanes, live && !!was);
    }
    const now = new Set([...audio, ...buses]),
      leaving = (list: Strip[]) => {
        if (!live) return [];
        const out = list.filter((s) => !now.has(s) && !s.left.silent);
        for (const s of out) s.gone = true;
        return out;
      };
    this.tracks = [...audio, ...leaving(this.tracks)];
    this.buses = [...buses, ...leaving(this.buses)];
    for (const [id, s] of this.strips) if (!now.has(s)) this.strips.delete(id);
    this.route(live);
    if (old?.master.effects !== session.master.effects)
      this.main.load(session.master.effects, [], live);
    this.align();
  }

  /** Connects tracks, and decides what is silenced by solo. */
  private route(live: boolean) {
    const anySolo = [...this.tracks, ...this.buses].some((s) => !s.gone && s.track.solo),
      fed = new Set<Strip>();
    for (const s of [...this.tracks, ...this.buses]) {
      if (s.gone) continue;
      const { track } = s,
        levels = new Map<Strip | null, number>();
      const add = (to: Strip | null, level: number) => {
        levels.set(to, (levels.get(to) ?? 0) + level);
      };
      if (track.kind === "bus") add(null, !anySolo || track.solo || fed.has(s) ? 1 : 0);
      else {
        const bus = track.output ? this.strips.get(track.output) : undefined,
          open = (to: Strip | null) => !anySolo || track.solo || !!to?.track.solo;
        if (track.output) add(bus ?? null, open(bus ?? null) ? 1 : 0);
        for (const send of track.sends) {
          const to = this.strips.get(send.bus);
          if (to?.track.kind === "bus") add(to, open(to) ? dbToGain(send.level) : 0);
        }
        if (track.solo) for (const to of levels.keys()) if (to) fed.add(to);
      }
      const outs = s.outs.filter((o) => levels.has(o.strip) || (live && !o.gain.silent));
      for (const o of outs) o.level = levels.get(o.strip) ?? 0;
      for (const [strip, level] of levels)
        if (!outs.some((o) => o.strip === strip))
          outs.push({ strip, level, gain: new Gain(this.keep) });
      s.outs = outs;
    }
  }

  private lineup(clips: MixClip[]): Lineup {
    const placed = clips.map((clip) => {
      const known = this.placed.get(clip);
      if (known) return known;
      const out: Placed = { clip, start: clip.start, end: clip.start + clip.length, pieces: [] };
      for (const x of clip.pieces) {
        const data = this.buffers.get(x.buffer);
        if (!data) continue;
        const length = Math.min(x.length, data[0].length - x.start);
        if (length > 0)
          out.pieces.push({ at: x.at, length, start: x.start, l: data[0], r: data[1] ?? data[0] });
      }
      this.placed.set(clip, out);
      return out;
    });
    placed.sort((a, b) => a.start - b.start);
    let last = 0;
    return {
      clips: placed,
      reach: placed.map((p) => {
        last = Math.max(last, p.end);
        return last;
      }),
    };
  }

  /** Starts from silence at a position. */
  start(from: number, { loop = null, end = null }: PlayRange = {}) {
    this.pos = this.from = from;
    this.loop = loop;
    this.end = end ?? Infinity;
    this.wrapped = false;
    this.elapsed = 0;
    this.phase = 0;
    this.due = true;
    this.running = false;
    this.clickAge = Infinity;
    this.tracks = this.tracks.filter((s) => !s.gone);
    this.buses = this.buses.filter((s) => !s.gone);
    for (const s of [...this.tracks, ...this.buses]) {
      s.chain.reset(from);
      s.delay.clear();
      s.level.read(this.tmpL, 0);
      s.old = null;
    }
    this.main.reset(from);
    this.mainLevel.read(this.tmpL, 0);
    this.direct.clear();
    this.clickDelay.clear();
    this.align();
  }
  /** Until the next start, changes take effect at once instead of smoothly. */
  halt() {
    this.running = false;
  }
  setLoop(loop: [number, number] | null) {
    this.loop = loop;
    this.wrapped = false;
    if (loop && this.pos > loop[1]) this.jump(loop[0]);
  }
  private jump(to: number) {
    this.pos = to;
    this.from = Math.min(this.from, to);
    this.wrapped = true;
    this.due = true;
  }

  /** Makes the next `n` samples. */
  render(left: Float32Array, right: Float32Array, n: number) {
    for (let done = 0; done < n; ) {
      const { loop } = this;
      if (loop && this.pos === loop[1]) this.jump(loop[0]);
      if (this.due || this.phase === STEP) this.step();
      let k = Math.min(n - done, STEP - this.phase);
      if (loop && this.looping) k = Math.min(k, loop[1] - this.pos);
      else if (this.pos < this.end) k = Math.min(k, this.end - this.pos);
      this.segment(k);
      for (let i = 0; i < k; i++) {
        left[done + i] = this.outL[i];
        right[done + i] = this.outR[i];
      }
      this.pos += k;
      this.phase += k;
      this.elapsed += k;
      done += k;
    }
  }

  /** Evens out the delays of effects, so that everything stays in time. */
  private align() {
    let tracks = 0,
      buses = 0;
    for (let i = 0; i < this.tracks.length; i++)
      tracks = Math.max(tracks, this.tracks[i].chain.latency);
    for (let i = 0; i < this.buses.length; i++)
      buses = Math.max(buses, this.buses[i].chain.latency);
    this.trackLatency = tracks;
    this.busLatency = buses;
    for (let i = 0; i < this.tracks.length; i++)
      this.tracks[i].delay.set(tracks - this.tracks[i].chain.latency, this.running);
    for (let i = 0; i < this.buses.length; i++)
      this.buses[i].delay.set(buses - this.buses[i].chain.latency, this.running);
    this.direct.set(buses, this.running);
    this.clickDelay.set(this.latency, this.running);
  }

  /** Sets where every gain is heading for the next few samples. */
  private step() {
    const t = this.phase / STEP;
    for (let i = 0; i < this.tracks.length; i++) this.tracks[i].chain.step(this, 0);
    for (let i = 0; i < this.buses.length; i++) this.buses[i].chain.step(this, this.trackLatency);
    this.main.step(this, this.trackLatency + this.busLatency);
    this.align();
    for (let i = this.tracks.length - 1; i >= 0; i--)
      if (this.stepStrip(this.tracks[i], 0, t)) this.tracks.splice(i, 1);
    for (let i = this.buses.length - 1; i >= 0; i--)
      if (this.stepStrip(this.buses[i], this.trackLatency, t)) this.buses.splice(i, 1);
    const volume = dbToGain(this.session?.master.volume ?? 0);
    this.head(this.fader, volume, volume, t);
    this.running = true;
    this.edited = false;
    this.due = false;
    this.phase = 0;
  }
  private head(gain: Gain, now: number, then: number, t: number) {
    if (!this.running) gain.snap(now);
    else {
      gain.cut(t);
      if (this.edited) gain.edited(now);
    }
    gain.step(then);
  }
  /** Returns whether the strip is done fading out. */
  private stepStrip(s: Strip, before: number, t: number) {
    const at = this.behind(before + s.chain.latency);
    this.head(s.left, s.side(false, at), s.side(false, at + STEP), t);
    this.head(s.right, s.side(true, at), s.side(true, at + STEP), t);
    for (let i = 0; i < s.outs.length; i++)
      this.head(s.outs[i].gain, s.outs[i].level, s.outs[i].level, t);
    return s.gone && s.left.silent && s.right.silent;
  }

  private segment(n: number) {
    const { outL, outR, directL, directR, phase } = this;
    outL.fill(0);
    outR.fill(0);
    directL.fill(0);
    directR.fill(0);
    for (let i = 0; i < this.buses.length; i++) {
      this.buses[i].l.fill(0);
      this.buses[i].r.fill(0);
    }
    const plays = this.looping || this.pos < this.end;
    for (let i = 0; i < this.tracks.length; i++) {
      const s = this.tracks[i];
      s.l.fill(0);
      s.r.fill(0);
      if (plays) this.clips(s, n);
      this.finish(s, directL, directR, phase, n);
    }
    for (let i = 0; i < this.buses.length; i++) this.finish(this.buses[i], outL, outR, phase, n);
    this.direct.process(directL, directR, n);
    for (let i = 0; i < n; i++) {
      outL[i] += directL[i];
      outR[i] += directR[i];
    }
    this.main.process(outL, outR, n);
    this.fader.apply(outL, phase, n);
    this.fader.apply(outR, phase, n);
    this.mainLevel.hear(outL, outR, n);
    this.beats(plays, n);
  }

  /** Runs a strip's sound through its effects and fader, and on to where it goes. */
  private finish(s: Strip, mainL: Float32Array, mainR: Float32Array, phase: number, n: number) {
    s.chain.process(s.l, s.r, n);
    s.delay.process(s.l, s.r, n);
    s.left.apply(s.l, phase, n);
    s.right.apply(s.r, phase, n);
    let heard = false;
    for (let i = 0; i < s.outs.length; i++) {
      const { strip, gain } = s.outs[i];
      if (!gain.silent) heard = true;
      gain.add(s.l, strip ? strip.l : mainL, phase, n);
      gain.add(s.r, strip ? strip.r : mainR, phase, n);
    }
    if (heard) s.level.hear(s.l, s.r, n);
  }

  private clips(s: Strip, n: number) {
    this.addClips(s.lineup, s.l, s.r, n);
    if (!s.old) return;
    const { tmpL, tmpR } = this;
    tmpL.fill(0);
    tmpR.fill(0);
    this.addClips(s.old, tmpL, tmpR, n);
    for (let i = 0; i < n && s.fade > 0; i++) {
      const t = s.fade-- / STEP;
      s.l[i] += (tmpL[i] - s.l[i]) * t;
      s.r[i] += (tmpR[i] - s.r[i]) * t;
    }
    if (!s.fade) s.old = null;
  }

  private addClips({ clips, reach }: Lineup, l: Float32Array, r: Float32Array, n: number) {
    const { pos } = this,
      stop = pos + n;
    let lo = 0,
      hi = reach.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (reach[mid] > pos) hi = mid;
      else lo = mid + 1;
    }
    for (; lo < clips.length && clips[lo].start < stop; lo++) {
      const { clip, pieces, start, end } = clips[lo],
        a = Math.max(pos, start) - start,
        b = Math.min(stop, end) - start;
      if (b <= a) continue;
      let p = 0,
        q = pieces.length;
      while (p < q) {
        const mid = (p + q) >> 1;
        if (pieces[mid].at + pieces[mid].length > a) q = mid;
        else p = mid + 1;
      }
      for (; p < pieces.length && pieces[p].at < b; p++) {
        const x = pieces[p],
          from = Math.max(a, x.at),
          to = Math.min(b, x.at + x.length),
          read = x.start - x.at,
          write = start - pos,
          { gain, length, fadeIn, fadeOut } = clip,
          out = length - fadeOut.length,
          plain = from >= fadeIn.length && to <= out,
          mix = clip.channels === 1 && x.l !== x.r;
        for (let i = from; i < to; i++) {
          let g = gain;
          if (!plain) {
            if (i < fadeIn.length) g *= fadeGain(fadeIn.shape, i / fadeIn.length);
            if (i > out) g *= fadeGain(fadeOut.shape, (length - i) / fadeOut.length);
          }
          if (mix) {
            const v = ((x.l[read + i] + x.r[read + i]) / 2) * g;
            l[write + i] += v;
            r[write + i] += v;
          } else {
            l[write + i] += x.l[read + i] * g;
            r[write + i] += x.r[read + i] * g;
          }
        }
      }
    }
  }

  /** The metronome. It is added last, so effects and meters never see it. */
  private beats(plays: boolean, n: number) {
    const { click, clickR, rate, pos } = this,
      { bpm, beats } = this.session?.tempo ?? { bpm: 120, beats: 4 },
      gap = (60 * rate) / bpm;
    let beat = Math.floor(pos / gap) - 1;
    while (Math.round(beat * gap) < pos) beat++;
    let next = this.metronome && plays ? Math.round(beat * gap) - pos : n;
    for (let i = 0; i < n; i++) {
      if (i === next) {
        this.clickAge = 0;
        this.clickHz = beat % beats ? 1100 : 1650;
        next = Math.round(++beat * gap) - pos;
      }
      const t = this.clickAge++ / rate;
      click[i] = clickR[i] =
        t < 0.06 ? 0.4 * Math.sin(2 * Math.PI * this.clickHz * t) * Math.exp(-90 * t) : 0;
    }
    this.clickDelay.process(click, clickR, n);
    for (let i = 0; i < n; i++) {
      this.outL[i] += click[i];
      this.outR[i] += clickR[i];
    }
  }

  /** What the numbers of `readMeters` belong to: tracks and "main", then effects. */
  meterNames(): { tracks: Id[]; effects: Id[] } {
    const s = this.session;
    return {
      tracks: [...(s?.tracks.map((t) => t.id) ?? []), "main"],
      effects: s
        ? [...s.tracks.flatMap((t) => t.effects), ...s.master.effects].map((e) => e.id)
        : [],
    };
  }
  /** Peak left and right, then RMS left and right, for each track since the last call. Then dB per effect. */
  readMeters(names: { tracks: Id[]; effects: Id[] }): Float32Array<ArrayBuffer> {
    const out = new Float32Array(names.tracks.length * 4 + names.effects.length);
    names.tracks.forEach((id, i) => {
      (id === "main" ? this.mainLevel : this.strips.get(id)?.level)?.read(out, i * 4);
    });
    const at = names.tracks.length * 4,
      place = new Map(names.effects.map((id, i) => [id, i]));
    for (const chain of [...[...this.strips.values()].map((s) => s.chain), this.main])
      for (const s of chain.slots) {
        const i = place.get(s.id);
        if (i !== undefined && s.on) out[at + i] = s.proc.reduction ?? 0;
      }
    return out;
  }
}

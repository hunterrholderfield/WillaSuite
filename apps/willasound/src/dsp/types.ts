/** What effects and one-off processes look like to the rest of the app. No DOM here: this runs in the audio thread. */
import type { Params } from "../model/types";

export interface ParamSpec {
  id: string;
  label: string;
  min: number;
  max: number;
  default: number;
  step?: number;
  unit?: "dB" | "Hz" | "ms" | "s" | "%" | ":1" | "st" | "ct" | "LUFS" | "×" | "";
  /** "log" spreads the slider by ratio, for frequencies and times. */
  scale?: "linear" | "log";
  /** Named choices. The value is the index. */
  options?: string[];
}
export interface Preset {
  name: string;
  params: Params;
}

/** A running effect. It always works in stereo. */
export interface Processor {
  /** Called whenever values change, also many times per second during automation. Must not click or allocate. */
  set(params: Params): void;
  /** Changes the first `n` samples of both channels in place. `n` is at most 128 while playing and up to 8192 elsewhere. */
  process(left: Float32Array, right: Float32Array, n: number): void;
  /** Forgets everything heard so far, as if just created. */
  reset(): void;
  /** Delay between input and output in samples, fixed for the life of the processor. Playback evens it out between tracks. */
  latency?: number;
  /** For meters: how much the level is being lowered right now, in dB, 0 or more. */
  reduction?: number;
}

export type EffectGroup = "Tone" | "Dynamics" | "Space" | "Color" | "Repair" | "Utility";
/** An effect that runs while the sound plays. */
export interface EffectDef {
  id: string;
  name: string;
  group: EffectGroup;
  /** A few plain words, sentence case, no full stop. */
  summary: string;
  params: ParamSpec[];
  presets: Preset[];
  create(rate: number): Processor;
  /** How long the effect rings after its input ends, in seconds. */
  tail?(params: Params): number;
  /** The gain at each frequency in dB, for effects with a curve to draw. */
  response?(params: Params, rate: number, freqs: Float32Array): Float32Array;
}

export type ProcessGroup = "Levels" | "Repair" | "Time and pitch" | "Cleanup" | "Generate";
export interface ProcessContext {
  /** From 0 to 1. */
  progress(done: number): void;
  /** A noise print from `learnNoise`, for noise reduction. */
  noise?: Float32Array[];
}
/** A change that needs the whole selection at once, so it cannot run live. Runs in a worker. */
export interface ProcessDef {
  id: string;
  name: string;
  group: ProcessGroup;
  summary: string;
  params: ParamSpec[];
  presets?: Preset[];
  /** Needs a noise print first. */
  needsNoise?: boolean;
  /** Makes sound from nothing. `input` is then silent and as long as the requested result. */
  generates?: boolean;
  /** Returns new arrays, as many as it was given. The length may differ, for example after stretching. */
  run(input: Float32Array[], rate: number, params: Params, ctx: ProcessContext): Float32Array[];
}

export const defaults = (params: ParamSpec[]): Params =>
  Object.fromEntries(params.map((p) => [p.id, p.default]));

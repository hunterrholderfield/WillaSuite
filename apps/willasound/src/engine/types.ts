import type { Id, Project } from "../model/types";

/** Peak and RMS level of the last moment, left and right, as gain (1 is full scale). */
export interface Meter {
  peak: [number, number];
  rms: [number, number];
}

/** Plays sessions. One instance, made by `createPlayer` in player.ts. */
export interface Player {
  /**
   * Sets what plays. Called with a new object after every edit, also while playing, and must then change
   * without a gap. Only what differs from last time is sent to the audio thread.
   */
  load(project: Project): void;
  /** Starts at a position. With a loop, playback jumps from its end to its start. Otherwise it stops by itself at `end`. */
  play(from: number, options?: { loop?: [number, number] | null; end?: number }): Promise<void>;
  setLoop(loop: [number, number] | null): void;
  stop(): void;
  /** What is being heard now, in samples, allowing for output delay. Cheap enough for every frame. */
  position(): number;
  readonly playing: boolean;
  /** Called when playback reaches `end`. */
  onEnd: (() => void) | null;
  /** Levels for the current moment; undefined while silent for a while. `id` is a track, or "main". */
  meter(id: Id | "main"): Meter | undefined;
  /** How much an effect lowers the level right now, in dB. */
  reduction(effect: Id): number;
  /** Copies the newest samples of the main output into both arrays, for spectrum and phase displays. */
  scope(left: Float32Array, right: Float32Array): void;
}

export interface InputDevice {
  id: string;
  name: string;
  channels: number;
  isDefault: boolean;
}
export interface Recording {
  /** Peak per input channel since the last call, as gain. */
  levels(): number[];
  /** Samples recorded so far, at the session rate. */
  length(): number;
  /** What has been recorded so far, for drawing: [low, high] pairs per 256 samples for one channel. */
  peaks(channel: number): Float32Array;
  /** Ends the recording and returns every input channel at the session rate. */
  stop(): Promise<Float32Array[]>;
  /** Called if the device goes away. What was recorded is still returned by `stop`. */
  onError: ((message: string) => void) | null;
}

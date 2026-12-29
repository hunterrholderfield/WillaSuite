/** One animation loop for everything that shows live levels. It rests while nothing plays. */
import { useEffect, useRef } from "react";
import { create } from "zustand";
import { RealFFT } from "../../dsp/fft";
import type { Meter, Player } from "../../engine/types";
import type { Id } from "../../model/types";
import { get, useStore } from "../../state/store";
import { getPlayer, getRecording } from "../../state/transport";

/** Time for meters to fall to the bottom after the sound ends. */
const LINGER = 4000;
const listeners = new Set<() => void>();
let frame = 0,
  /** Counts frames, so that shared readings are taken once in each. */
  count = 0,
  lastSound = -Infinity,
  heard = false,
  inputs: number[] = [];

/** The player, but never before something has played: making one early would be blocked by the browser. */
export const activePlayer = (): Player | null => {
  if (!heard) return null;
  try {
    return getPlayer();
  } catch {
    // A computer without sound output.
    heard = false;
    return null;
  }
};
const run = () => {
  count++;
  if (get().transport !== "stopped") lastSound = performance.now();
  const recording = getRecording();
  inputs = recording ? recording.levels() : [];
  for (const fn of listeners) fn();
  frame = listeners.size && performance.now() - lastSound < LINGER ? requestAnimationFrame(run) : 0;
};
const wake = () => {
  if (!frame && get().transport !== "stopped") frame = requestAnimationFrame(run);
};
useStore.subscribe((s, old) => {
  if (s.transport === old.transport) return;
  if (s.transport !== "stopped") {
    heard = true;
    useClipped.setState({ over: {} });
  }
  wake();
});

/** Runs `fn` on every frame while sound plays and shortly after. */
export const useLive = (fn: () => void) => {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    const call = () => latest.current();
    listeners.add(call);
    wake();
    return () => {
      listeners.delete(call);
    };
  }, []);
};

/** The peak of each input channel during this frame while recording. The recording gives each peak only once. */
export const inputLevels = () => inputs;

/** The level to show for a track or "main": its input while it records, else what it plays. */
export const levelOf = (id: Id | "main"): Meter | undefined => {
  if (inputs.length) {
    const track = get().project.tracks.find((t) => t.id === id);
    if (track?.armed) {
      const l = inputs[track.input[0]] ?? inputs[0],
        r = inputs[track.input[1] ?? track.input[0]] ?? l;
      return { peak: [l, r], rms: [l * 0.6, r * 0.6] };
    }
  }
  return get().transport === "stopped" ? undefined : activePlayer()?.meter(id);
};

/** Tracks that went over full scale since playback started or the light was cleared. */
export const useClipped = create<{ over: Record<Id, true> }>()(() => ({ over: {} }));
export const markClipped = (id: Id) => {
  if (!useClipped.getState().over[id])
    useClipped.setState((s) => ({ over: { ...s.over, [id]: true } }));
};
export const clearClipped = (id: Id) =>
  useClipped.setState((s) => {
    const { [id]: _, ...over } = s.over;
    return { over };
  });

export const SCOPE = 4096;
const left = new Float32Array(SCOPE),
  right = new Float32Array(SCOPE);
let scoped = -1;
/** The newest samples of the main output, read once per frame. All zero while stopped. */
export const scope = () => {
  if (scoped !== count) {
    scoped = count;
    const player = get().transport === "stopped" ? null : activePlayer();
    if (player) player.scope(left, right);
    else {
      left.fill(0);
      right.fill(0);
    }
  }
  return { left, right };
};

const fft = new RealFFT(SCOPE),
  shape = Float32Array.from(
    { length: SCOPE },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SCOPE),
  ),
  input = new Float32Array(SCOPE),
  re = new Float64Array(fft.bins),
  im = new Float64Array(fft.bins);
/** The live spectrum of the main output in dB per bin, falling back slowly after peaks. */
const smooth = new Float32Array(fft.bins).fill(-120);
let analyzed = -1;
export const liveSpectrum = (): Float32Array => {
  if (analyzed === count) return smooth;
  analyzed = count;
  const s = scope();
  for (let i = 0; i < SCOPE; i++) input[i] = ((s.left[i] + s.right[i]) / 2) * shape[i];
  fft.forward(input, re, im);
  for (let i = 0; i < smooth.length; i++) {
    // A full-scale sine reads 0 dB: half the size, times the window's mean of a half.
    const db = 10 * Math.log10((re[i] ** 2 + im[i] ** 2) / (SCOPE / 4) ** 2 + 1e-12);
    smooth[i] = Math.max(db, smooth[i] - 1.1);
  }
  return smooth;
};

export const LOW_HZ = 20,
  HIGH_HZ = 20000;
const RATIO = Math.log(HIGH_HZ / LOW_HZ);
export const hzToX = (hz: number, width: number) => (Math.log(hz / LOW_HZ) / RATIO) * width;
export const xToHz = (x: number, width: number) => LOW_HZ * Math.exp((x / width) * RATIO);

/** Adds the live spectrum to the current path, from left to right. `yOf` places a level in dB. */
export const traceSpectrum = (
  ctx: CanvasRenderingContext2D,
  width: number,
  yOf: (db: number) => number,
) => {
  const bins = liveSpectrum(),
    per = get().project.rate / SCOPE;
  for (let x = 0; x <= width; x += 2) {
    const a = xToHz(x, width) / per,
      b = xToHz(x + 2, width) / per;
    let db = -120;
    if (b - a < 1) {
      // Bins are far apart at the low end, so the line runs between them.
      const i = Math.min(bins.length - 2, Math.floor(a));
      db = bins[i] + (bins[i + 1] - bins[i]) * (a - i);
    } else for (let i = Math.ceil(a); i <= b && i < bins.length; i++) db = Math.max(db, bins[i]);
    ctx.lineTo(x, yOf(db));
  }
};

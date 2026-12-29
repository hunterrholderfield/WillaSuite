import { realFFT } from "../fft";
import { frameSize, newSpectrum, type Spectrum, stft, windowed } from "../stft";
import type { ProcessDef } from "../types";

const sizeFor = (rate: number) => frameSize(rate, 0.043);

/**
 * The noise print of a stretch with only noise: the mean power of each frequency, per channel. Half a second
 * or more works best.
 */
export const learnNoise = (channels: Float32Array[], rate: number): Float32Array[] => {
  const size = sizeFor(rate),
    fft = realFFT(size),
    frame = new Float64Array(size),
    { re, im } = newSpectrum(fft.bins);
  return channels.map((x) => {
    const sum = new Float64Array(fft.bins),
      hop = size / 4,
      frames = Math.max(1, Math.floor((x.length - size) / hop) + 1),
      // A stretch shorter than one frame has less power in it than it stands for.
      share = frames * Math.min(1, Math.max(1, x.length) / size);
    for (let f = 0; f < frames; f++) {
      windowed(x, f * hop, frame);
      fft.forward(frame, re, im);
      for (let k = 0; k < fft.bins; k++) sum[k] += (re[k] * re[k] + im[k] * im[k]) / share;
    }
    // Short stretches give a ragged print, so gaps are filled up to their neighborhood. Hum stays sharp.
    return Float32Array.from(sum, (v, k) => {
      let near = 0,
        count = 0;
      for (let j = Math.max(0, k - 2); j <= Math.min(fft.bins - 1, k + 2); j++, count++)
        near += sum[j];
      return Math.max(v, near / count);
    });
  });
};

/** Frames that are averaged, centered on the one being changed. */
const FRAMES = 5;
const LAG = FRAMES >> 1;

export const denoise: ProcessDef = {
  id: "denoise",
  name: "Reduce noise",
  group: "Repair",
  summary: "Lower steady noise such as hiss, hum and fans",
  needsNoise: true,
  params: [
    { id: "strength", label: "Reduction", min: 0, max: 48, default: 20, step: 0.5, unit: "dB" },
    { id: "sensitivity", label: "Sensitivity", min: 0, max: 100, default: 50, step: 1, unit: "%" },
    { id: "smoothing", label: "Smoothing", min: 0, max: 100, default: 50, step: 1, unit: "%" },
    {
      id: "listen",
      label: "Keep",
      min: 0,
      max: 1,
      default: 0,
      options: ["The cleaned sound", "Only the noise"],
    },
  ],
  presets: [
    { name: "Light", params: { strength: 10, sensitivity: 45, smoothing: 50, listen: 0 } },
    { name: "Normal", params: { strength: 20, sensitivity: 50, smoothing: 50, listen: 0 } },
    { name: "Strong", params: { strength: 36, sensitivity: 65, smoothing: 70, listen: 0 } },
  ],
  run(input, rate, { strength, sensitivity, smoothing, listen }, { noise, progress }) {
    if (!noise?.length)
      throw new Error("Select a part with only noise and learn it first, then try again.");
    const size = sizeFor(rate),
      bins = size / 2 + 1,
      floor = 10 ** (-strength / 20),
      threshold = 2.5 * 2 ** ((sensitivity - 50) / 30),
      reach = Math.round((smoothing / 100) * 8),
      // How fast the gate may close, so that words keep their endings.
      close = 10 ** (-60 / 20 / (((0.05 + smoothing * 0.003) * rate) / (size / 4))),
      weight = input.map((_, c) => {
        const print = noise[c] ?? noise[0];
        return Float64Array.from(
          { length: bins },
          (_, k) => 1 / (Math.max(1e-12, print[k] ?? 0) * input.length * FRAMES),
        );
      }),
      past = Array.from({ length: FRAMES }, () => ({
        over: new Float64Array(bins),
        spectra: input.map((): Spectrum => newSpectrum(bins)),
      })),
      mean = new Float64Array(bins),
      total = new Float64Array(bins + 1),
      gain = new Float64Array(bins).fill(floor);
    return stft(
      input,
      size,
      (spectra, f) => {
        const { over, spectra: kept } = past[f % FRAMES],
          now = past[(f + FRAMES - LAG) % FRAMES].spectra;
        over.fill(0);
        spectra.forEach(({ re, im }, c) => {
          const w = weight[c];
          kept[c].re.set(re);
          kept[c].im.set(im);
          for (let k = 0; k < bins; k++) over[k] += (re[k] * re[k] + im[k] * im[k]) * w[k];
        });
        mean.fill(0);
        for (const p of past) for (let k = 0; k < bins; k++) mean[k] += p.over[k];
        for (let k = 0; k < bins; k++) total[k + 1] = total[k] + mean[k];
        for (let k = 0; k < bins; k++) {
          // Averaged over its neighborhood, noise is never far from 1, so no stray tones get through.
          // A lone line that stands out by itself counts too.
          const lo = Math.max(0, k - reach),
            hi = Math.min(bins, k + reach + 1),
            level = Math.max((total[hi] - total[lo]) / (hi - lo), mean[k] * 0.4),
            open = level > threshold ? Math.sqrt(1 - threshold / level) : 0;
          gain[k] = Math.max(floor, open, gain[k] * close);
        }
        spectra.forEach(({ re, im }, c) => {
          for (let k = 0; k < bins; k++) {
            const g = listen ? 1 - gain[k] : gain[k];
            re[k] = now[c].re[k] * g;
            im[k] = now[c].im[k] * g;
          }
        });
      },
      { lag: LAG, progress },
    );
  },
};

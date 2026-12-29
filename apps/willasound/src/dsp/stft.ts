/** Short overlapping spectra of a sound, changed and put back together. */
import { realFFT } from "./fft";

export interface Spectrum {
  re: Float64Array;
  im: Float64Array;
}
export const newSpectrum = (bins: number): Spectrum => ({
  re: new Float64Array(bins),
  im: new Float64Array(bins),
});

const windows = new Map<number, Float64Array>();
/** A Hann window that adds up evenly when overlapped. Shared, so do not change it. */
export const hann = (size: number): Float64Array => {
  let w = windows.get(size);
  if (!w) {
    w = Float64Array.from(
      { length: size },
      (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size),
    );
    windows.set(size, w);
  }
  return w;
};

/** The power of two closest to a length in seconds, so that results sound alike at every sample rate. */
export const frameSize = (rate: number, seconds: number) =>
  2 ** Math.max(6, Math.round(Math.log2(rate * seconds)));

/** Fills `frame` with windowed samples from `start`. Positions outside the sound are silent. */
export const windowed = (x: Float32Array, start: number, frame: Float64Array) => {
  const size = frame.length,
    w = hann(size),
    from = Math.max(0, -start),
    to = Math.min(size, x.length - start);
  if (from > 0 || to < size) frame.fill(0);
  for (let i = from; i < to; i++) frame[i] = x[start + i] * w[i];
};

/** Adds a windowed and scaled frame to `out`, leaving off what falls outside. */
export const overlap = (out: Float32Array, start: number, frame: Float64Array, scale: number) => {
  const size = frame.length,
    w = hann(size),
    to = Math.min(size, out.length - start);
  for (let i = Math.max(0, -start); i < to; i++) out[start + i] += frame[i] * w[i] * scale;
};

/**
 * Hands `edit` the spectrum of every channel, frame by frame, to change in place, and returns the sound
 * they make. Without changes the sound comes back as it was, up to its very ends.
 */
export const stft = (
  input: Float32Array[],
  size: number,
  edit: (channels: Spectrum[], frame: number) => void,
  options: {
    /** At most a quarter of the size, which is the default. */
    hop?: number;
    /** For an `edit` that looks ahead: what it leaves behind belongs this many frames earlier. */
    lag?: number;
    progress?(done: number): void;
  } = {},
): Float32Array[] => {
  const { hop = size / 4, lag = 0, progress } = options,
    n = input[0].length,
    fft = realFFT(size),
    frame = new Float64Array(size),
    spectra = input.map(() => newSpectrum(fft.bins)),
    out = input.map(() => new Float32Array(n)),
    frames = Math.ceil((n + size) / hop) - 1 + lag,
    // The squared window adds up to 3/8 of the overlap.
    scale = (8 * hop) / (3 * size);
  for (let f = 0; f < frames; f++) {
    const start = (f + 1) * hop - size;
    for (let c = 0; c < input.length; c++) {
      windowed(input[c], start, frame);
      fft.forward(frame, spectra[c].re, spectra[c].im);
    }
    edit(spectra, f);
    if (f >= lag)
      for (let c = 0; c < input.length; c++) {
        fft.inverse(spectra[c].re, spectra[c].im, frame);
        overlap(out[c], start - lag * hop, frame, scale);
      }
    if (f % 64 === 0) progress?.(f / frames);
  }
  return out;
};

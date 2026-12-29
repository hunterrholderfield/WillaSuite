/** The frequency view and edits to part of the frequency range. */
import { dbToGain } from "../model/types";
import { realFFT } from "./fft";
import { frameSize, newSpectrum, stft, windowed } from "./stft";

export interface SpectrogramOptions {
  columns: number;
  rows: number;
  /** A power of two. Longer tells frequencies apart better, shorter shows times better. */
  fftSize: number;
  minHz: number;
  maxHz: number;
  scale: "log" | "linear";
  /** Samples before and after the visible stretch, so that its edges are right. Half of `fftSize` is enough. */
  pad?: number;
}

const FLOOR = 1e-14;
/** The most spectra to look at per column when zoomed far out. */
const PER_COLUMN = 4;

/** Levels in dB, where a full scale sine is 0. Column by column, each from its lowest frequency up. */
export const spectrogram = (
  channel: Float32Array,
  rate: number,
  { columns, rows, fftSize, minHz, maxHz, scale, pad = 0 }: SpectrogramOptions,
): Float32Array => {
  const out = new Float32Array(columns * rows),
    fft = realFFT(fftSize),
    frame = new Float64Array(fftSize),
    { re, im } = newSpectrum(fft.bins),
    power = new Float64Array(fft.bins),
    levels = new Float64Array(fft.bins),
    width = Math.max(0, channel.length - 2 * pad) / columns,
    looks = Math.min(PER_COLUMN, Math.max(1, Math.ceil(width / (fftSize / 2)))),
    low = scale === "log" ? Math.max(1, minHz) : minHz,
    // Bin positions of the row edges and, in between, the row centers.
    marks = Float64Array.from({ length: 2 * rows + 1 }, (_, i) => {
      const t = i / (2 * rows),
        hz = scale === "log" ? low * (maxHz / low) ** t : low + (maxHz - low) * t;
      return Math.min(fft.bins - 1, (hz * fftSize) / rate);
    }),
    // A sine's peak is a quarter of the size, after the window.
    unit = (4 / fftSize) ** 2;
  for (let c = 0; c < columns; c++) {
    power.fill(0);
    for (let l = 0; l < looks; l++) {
      const center = pad + (c + (l + 0.5) / looks) * width;
      windowed(channel, Math.round(center - fftSize / 2), frame);
      fft.forward(frame, re, im);
      for (let k = 0; k < fft.bins; k++)
        power[k] = Math.max(power[k], re[k] * re[k] + im[k] * im[k]);
    }
    for (let k = 0; k < fft.bins; k++) levels[k] = 10 * Math.log10(power[k] * unit + FLOOR);
    for (let r = 0; r < rows; r++) {
      const mid = marks[2 * r + 1],
        k = Math.min(fft.bins - 2, Math.floor(mid));
      let level = levels[k] + (levels[k + 1] - levels[k]) * (mid - k);
      // A row that spans several bins shows the loudest, so thin lines never vanish.
      for (let b = Math.ceil(marks[2 * r]); b < marks[2 * r + 2]; b++)
        if (levels[b] > level) level = levels[b];
      out[c * rows + r] = level;
    }
  }
  return out;
};

/** 1 for bins inside the band, falling to 0 just outside it. */
const bandShape = (bins: number, perBin: number, low: number, high: number) =>
  Float64Array.from({ length: bins }, (_, k) => {
    const hz = k * perBin,
      edge = hz < low ? low : high,
      off = hz < low ? low - hz : hz - high,
      soft = Math.max(2 * perBin, edge * 0.06);
    return off <= 0 ? 1 : off >= soft ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * off) / soft);
  });

/** Blends from `from` to `to` around the part between the pads, over a moment inside the pads. */
const blend = (from: Float32Array[], to: Float32Array[], rate: number, pad: number) => {
  if (pad <= 0) return to;
  const n = from[0].length,
    soft = Math.min(pad, Math.round(rate * 0.01));
  return from.map((x, c) => {
    const out = x.slice();
    for (let i = pad - soft; i < n - pad + soft; i++) {
      const inside = Math.min(1, (i - pad + soft) / soft, (n - pad + soft - i) / soft);
      out[i] += (to[c][i] - x[i]) * inside;
    }
    return out;
  });
};

const BAND_SECONDS = 0.043;

/**
 * Changes the level of the frequencies from `low` to `high`. With `pad` samples of context on both sides
 * only the middle changes, with soft edges that reach at most 10 ms into the context.
 */
export const gainInBand = (
  channels: Float32Array[],
  rate: number,
  low: number,
  high: number,
  gainDb: number,
  pad = 0,
): Float32Array[] => {
  const size = frameSize(rate, BAND_SECONDS),
    gain = dbToGain(gainDb),
    gains = bandShape(size / 2 + 1, rate / size, low, high).map((s) => 1 + (gain - 1) * s);
  const changed = stft(channels, size, (spectra) => {
    for (const { re, im } of spectra)
      for (let k = 0; k < re.length; k++) {
        re[k] *= gains[k];
        im[k] *= gains[k];
      }
  });
  return blend(channels, changed, rate, pad);
};

/** Fills the middle with the sound before it and after it, played back and forth and blended from one to the other. */
const surroundings = (x: Float32Array, pad: number) => {
  const out = x.slice(),
    n = x.length,
    middle = n - 2 * pad;
  for (let i = 0; i < middle; i++) {
    const j = i % (2 * pad),
      m = (middle - 1 - i) % (2 * pad),
      before = x[j < pad ? pad - 1 - j : j - pad],
      after = x[m < pad ? n - pad + m : n - 1 - (m - pad)],
      t = ((i + 0.5) / middle) * (Math.PI / 2);
    out[pad + i] = before * Math.cos(t) + after * Math.sin(t);
  }
  return out;
};

/**
 * Replaces the frequencies from `low` to `high` with what surrounds them in time. The first and last `pad`
 * samples are that context and stay as they are, up to 10 ms from the middle.
 */
export const healBand = (
  channels: Float32Array[],
  rate: number,
  low: number,
  high: number,
  pad: number,
): Float32Array[] => {
  const size = frameSize(rate, BAND_SECONDS),
    hop = size / 4,
    bins = size / 2 + 1,
    n = channels[0].length,
    count = channels.length,
    shape = bandShape(bins, rate / size, low, high);
  if (pad <= 0) return gainInBand(channels, rate, low, high, -Infinity);
  // The usual level around the middle, so that one loud word there is not repeated.
  const seen: number[][][] = channels.map(() => Array.from({ length: bins }, () => [])),
    fill = channels.map((x) => surroundings(x, pad));
  stft(channels, size, (spectra, f) => {
    const start = (f + 1) * hop - size,
      end = start + size;
    if (start < 0 || end > n || (end > pad && start < n - pad)) return;
    spectra.forEach(({ re, im }, c) => {
      for (let k = 0; k < bins; k++) if (shape[k] > 0) seen[c][k].push(Math.hypot(re[k], im[k]));
    });
  });
  const limit = seen.map((list) =>
    list.map((v) => (v.length ? 2 * v.sort((a, b) => a - b)[v.length >> 1] : Infinity)),
  );
  const healed = stft([...channels, ...fill], size, (spectra) => {
    for (let c = 0; c < count; c++) {
      const { re, im } = spectra[c],
        from = spectra[count + c];
      for (let k = 0; k < bins; k++) {
        const s = shape[k];
        if (s === 0) continue;
        const level = Math.hypot(from.re[k], from.im[k]),
          g = level > limit[c][k] ? (s * limit[c][k]) / level : s;
        re[k] = re[k] * (1 - s) + from.re[k] * g;
        im[k] = im[k] * (1 - s) + from.im[k] * g;
      }
    }
  });
  return blend(channels, healed.slice(0, count), rate, pad);
};

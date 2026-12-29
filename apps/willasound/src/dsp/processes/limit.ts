import { eachPeak, truePeak } from "../loudness";

/** Averages over `half` samples on each side, in place. */
const smooth = (x: Float32Array, half: number) => {
  const width = 2 * half + 1,
    ring = new Float64Array(width).fill(x[0]),
    end = x.length - 1;
  let sum = x[0] * (half + 1);
  for (let i = 1; i <= half; i++) sum += x[Math.min(end, i)];
  for (let i = 1; i <= half; i++) ring[half + i] = x[Math.min(end, i)];
  // `ring` holds the values around the current sample, oldest first from `head`.
  for (let i = 0, head = 0; i <= end; i++) {
    x[i] = sum / width;
    const next = x[Math.min(end, i + half + 1)];
    sum += next - ring[head];
    ring[head] = next;
    head = (head + 1) % width;
  }
};

/** The lowest value within `reach` samples on each side, in place. */
const lowest = (x: Float32Array, reach: number) => {
  const size = 2 * reach + 2,
    values = new Float32Array(size),
    places = new Float64Array(size),
    n = x.length;
  // A queue of candidates, each higher than the one before it.
  let head = 0,
    tail = 0;
  for (let i = 0; i < n + reach; i++) {
    if (i < n) {
      const v = x[i];
      while (tail > head && values[(tail - 1) % size] >= v) tail--;
      values[tail % size] = v;
      places[tail % size] = i;
      tail++;
    }
    const at = i - reach;
    if (at < 0) continue;
    while (places[head % size] < at - reach) head++;
    x[at] = values[head % size];
  }
};

/** Holds peaks, also those between samples, under a ceiling. Changes `channels`, all by the same gain. */
export const limit = (channels: Float32Array[], rate: number, ceiling: number) => {
  if (truePeak(channels) <= ceiling) return;
  const n = channels[0].length,
    gain = new Float32Array(n).fill(1),
    half = Math.max(1, Math.round(rate * 0.001)),
    back = 1 - Math.exp(-1 / (rate * 0.08));
  for (const x of channels)
    eachPeak(
      x,
      () => ceiling,
      (i, peak) => {
        gain[i] = Math.min(gain[i], ceiling / peak);
        if (i + 1 < n) gain[i + 1] = Math.min(gain[i + 1], ceiling / peak);
      },
    );
  lowest(gain, 2 * half);
  for (let i = 1; i < n; i++) gain[i] = Math.min(gain[i], gain[i - 1] + (1 - gain[i - 1]) * back);
  smooth(gain, half);
  smooth(gain, half);
  for (const x of channels) for (let i = 0; i < n; i++) x[i] *= gain[i];
  // The changing gain can lift a point between samples by a hair.
  const over = truePeak(channels) / ceiling;
  if (over > 1) for (const x of channels) for (let i = 0; i < n; i++) x[i] /= over;
};

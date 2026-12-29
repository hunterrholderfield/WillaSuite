/** Changes length without changing pitch: a phase vocoder that keeps peaks whole and attacks sharp. */
import { realFFT } from "../fft";
import { frameSize, newSpectrum, overlap, windowed } from "../stft";

/** Where new sounds begin, in samples. */
const attacks = (input: Float32Array[], rate: number): number[] => {
  const size = frameSize(rate, 0.011),
    hop = size / 4,
    n = input[0].length,
    fft = realFFT(size),
    frame = new Float64Array(size),
    { re, im } = newSpectrum(fft.bins),
    last = new Float64Array(fft.bins),
    count = Math.ceil(n / hop),
    rise = new Float32Array(count),
    mono = new Float32Array(size);
  for (let f = 0; f < count; f++) {
    const start = f * hop - size / 2;
    mono.fill(0);
    for (const x of input)
      for (let i = Math.max(0, -start), to = Math.min(size, n - start); i < to; i++)
        mono[i] += x[start + i];
    windowed(mono, 0, frame);
    fft.forward(frame, re, im);
    let sum = 0;
    for (let k = 1; k < fft.bins; k++) {
      // Levels in steps of e, starting from about -60 dB.
      const level = Math.log(1 + (1000 / size) * Math.hypot(re[k], im[k]));
      if (level > last[k]) sum += level - last[k];
      last[k] = level;
    }
    rise[f] = f ? sum / fft.bins : 0;
  }
  const found: number[] = [],
    near = Math.round((0.05 * rate) / hop),
    apart = Math.round((0.03 * rate) / hop);
  let sum = 0;
  for (let f = 0; f < Math.min(near, count); f++) sum += rise[f];
  for (let f = 0; f < count; f++) {
    if (f + near < count) sum += rise[f + near];
    if (f - near - 1 >= 0) sum -= rise[f - near - 1];
    const v = rise[f];
    if (v < 0.25 + (2 * sum) / (2 * near + 1)) continue;
    let top = true;
    for (let k = Math.max(0, f - apart); top && k <= Math.min(count - 1, f + apart); k++)
      top = rise[k] < v || (rise[k] === v && k >= f);
    // The rise is steepest when the attack reaches the middle of the later half of the frame.
    if (top) found.push(Math.min(n, f * hop + size / 8));
  }
  return found;
};

/**
 * Pairs of output and input positions with straight lines between them. Every attack lands exactly where
 * the new length puts it, and the moment around it plays at its own speed.
 */
const timeMap = (points: number[], n: number, length: number, size: number) => {
  const ratio = length / n,
    share = ratio < 1 ? Math.min(0.5, ratio / 2 / (1 - ratio / 2)) : 0.5,
    to = [0],
    from = [0];
  let last = 0;
  for (const t of [...points.filter((t) => t > size / 4 && t < n - size / 4), n]) {
    const gap = t - last,
      room = Math.min(1, (gap * share) / (size * 0.84)),
      after = room * size * 0.5,
      before = room * size * 0.34;
    to.push(last * ratio + after, t * ratio - before, t * ratio);
    from.push(last + after, t - before, t);
    last = t;
  }
  return { to, from };
};

export const stretch = (
  input: Float32Array[],
  rate: number,
  length: number,
  seconds: number,
  progress?: (done: number) => void,
): Float32Array[] => {
  const n = input[0].length;
  if (length === n || !n) return input.map((x) => (n ? x.slice() : new Float32Array(length)));
  const size = frameSize(rate, seconds),
    hop = size / 8,
    fft = realFFT(size),
    bins = fft.bins,
    frame = new Float64Array(size),
    out = input.map(() => new Float32Array(length)),
    spectra = () => input.map(() => newSpectrum(bins)),
    power = new Float64Array(bins),
    points = attacks(input, rate),
    map = timeMap(points, n, length, size),
    frames = Math.ceil((length + size) / hop),
    read = (into: ReturnType<typeof spectra>, center: number) =>
      input.forEach((x, c) => {
        windowed(x, center - size / 2, frame);
        fft.forward(frame, into[c].re, into[c].im);
      });
  // `now` is the sound at this point, `back` the sound one hop earlier, `made` the last output frame.
  let now = spectra(),
    back = spectra(),
    before = spectra(),
    lastCenter = Number.NaN,
    part = 0,
    next = 0;
  const made = spectra();
  for (let f = 0; f < frames; f++) {
    const at = f * hop - size / 2;
    while (part < map.to.length - 2 && at >= map.to[part + 1]) part++;
    const a = map.to[part],
      b = map.to[part + 1],
      center = Math.round(
        at < 0
          ? at
          : at >= length
            ? n + at - length
            : map.from[part] + ((at - a) * (map.from[part + 1] - map.from[part])) / (b - a || 1),
      );
    [now, before] = [before, now];
    read(now, center);
    // At normal speed the earlier sound is the frame just done.
    const same = center - hop === lastCenter;
    if (!same) read(back, center - hop);
    const old = same ? before : back;
    lastCenter = center;

    // An attack is let in as it is once it is well inside the frame.
    let attack = false;
    while (next < points.length && points[next] <= center + size / 4) {
      attack = true;
      next++;
    }

    power.fill(0);
    for (const { re, im } of now)
      for (let k = 0; k < bins; k++) power[k] += re[k] * re[k] + im[k] * im[k];
    // Each peak and the slopes around it turn together, and by the same angle in every channel.
    // The angle is how far the output has come minus how far the input was one hop earlier.
    let lo = 0;
    while (lo < bins) {
      let peak = lo;
      while (peak + 1 < bins && power[peak + 1] > power[peak]) peak++;
      let hi = peak;
      while (hi + 1 < bins && power[hi + 1] <= power[hi]) hi++;
      let turnRe = 0,
        turnIm = 0;
      for (let c = 0; c < input.length; c++) {
        const mr = made[c].re[peak],
          mi = made[c].im[peak],
          or = old[c].re[peak],
          oi = old[c].im[peak];
        turnRe += mr * or + mi * oi;
        turnIm += mi * or - mr * oi;
      }
      const size2 = Math.hypot(turnRe, turnIm);
      let fresh = !(size2 > 1e-30);
      if (attack && !fresh) {
        let here = 0,
          earlier = 0;
        for (let k = lo; k <= hi; k++) {
          here += power[k];
          for (const { re, im } of old) earlier += re[k] * re[k] + im[k] * im[k];
        }
        fresh = here > 2 * earlier;
      }
      const cos = fresh ? 1 : turnRe / size2,
        sin = fresh ? 0 : turnIm / size2;
      for (let c = 0; c < input.length; c++) {
        const { re, im } = now[c],
          y = made[c];
        for (let k = lo; k <= hi; k++) {
          y.re[k] = re[k] * cos - im[k] * sin;
          y.im[k] = re[k] * sin + im[k] * cos;
        }
      }
      lo = hi + 1;
    }
    for (let c = 0; c < input.length; c++) {
      fft.inverse(made[c].re, made[c].im, frame);
      overlap(out[c], at - size / 2, frame, 1 / 3);
    }
    if (f % 64 === 0) progress?.(f / frames);
  }
  return out;
};

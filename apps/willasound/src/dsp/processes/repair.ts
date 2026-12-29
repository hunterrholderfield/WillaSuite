import type { ProcessDef } from "../types";
import { fillGaps, type Gap, predictor } from "./ar";
import { denoise } from "./denoise";
import { scaled } from "./levels";

const offset: ProcessDef = {
  id: "dc",
  name: "Remove DC offset",
  group: "Repair",
  summary: "Center a wave that sits too high or too low",
  params: [],
  run: (input) =>
    input.map((x) => {
      let sum = 0;
      for (let i = 0; i < x.length; i++) sum += x[i];
      const mean = sum / Math.max(1, x.length),
        out = new Float32Array(x.length);
      for (let i = 0; i < x.length; i++) out[i] = x[i] - mean;
      return out;
    }),
};

const BLOCK = 4096;
const MARGIN = 256;
const ORDER = 16;
/** How far above the usual surprise a sample next to a click must be to belong to it. */
const SKIRT = 5;

/** Finds spots that neither the sound before nor the sound after them can explain. */
const findClicks = (
  x: Float32Array,
  rate: number,
  threshold: number,
  longest: number,
  progress: (done: number) => void,
): Gap[] => {
  const gaps: Gap[] = [],
    n = x.length,
    join = Math.round(rate * 0.0004),
    odd = new Float64Array(BLOCK + 2 * MARGIN),
    sorted = new Float64Array(odd.length);
  let from = -1,
    to = -1,
    strong = false;
  const close = () => {
    // Long bursts are more likely the start of a real sound.
    if (strong && to - from < longest) {
      const at = Math.max(0, from - 2),
        last = gaps.at(-1),
        end = Math.min(n, to + 3);
      if (last && at <= last.at + last.length) last.length = end - last.at;
      else gaps.push({ at, length: end - at });
    }
    from = -1;
    strong = false;
  };
  for (let start = 0; start < n; start += BLOCK) {
    const end = Math.min(n, start + BLOCK),
      first = Math.max(0, start - MARGIN),
      part = Float64Array.from(x.subarray(first, Math.min(n, end + MARGIN))),
      count = part.length;
    let usual = 0;
    // Clicks spoil the prediction, so it is made again without what stands out until that settles.
    for (let pass = 0, found = -1; pass < 5; pass++) {
      const a = predictor(part, Math.min(ORDER, count >> 2)),
        p = a.length - 1;
      for (let i = 0, last = 0; i < count; i++) {
        let after = 0,
          before = 0;
        for (let k = 0; k <= p; k++) {
          after += a[k] * (x[first + i - k] ?? 0);
          before += a[k] * (x[first + i + k] ?? 0);
        }
        // A sudden jump surprises at the new sample from one side and at the old one from the other.
        before = Math.abs(before);
        odd[i] = Math.min(Math.abs(after), Math.max(before, last));
        last = before;
      }
      sorted.set(odd);
      usual = Math.max(2e-5, sorted.subarray(0, count).sort()[count >> 1]);
      let now = 0;
      for (let i = 0; i < count; i++) if (odd[i] >= usual * SKIRT) now++;
      if (now === found || !now) break;
      found = now;
      for (let i = 0, last = -1; i <= count; i++) {
        if (i < count && odd[i] >= usual * SKIRT) continue;
        const right = i < count ? x[first + i] : 0,
          left = last >= 0 ? x[first + last] : 0;
        for (let k = last + 1; k < i; k++)
          part[k] = left + ((right - left) * (k - last)) / (i - last);
        if (i < count) part[i] = right;
        last = i;
      }
    }
    const least = usual * threshold;
    for (let i = start; i < end; i++) {
      const v = odd[i - first];
      if (v < usual * Math.min(SKIRT, threshold)) continue;
      if (from >= 0 && i - to > join) close();
      if (from < 0) from = i;
      to = i;
      if (v >= least) strong = true;
    }
    progress(end / n);
  }
  close();
  return gaps;
};

const declick: ProcessDef = {
  id: "declick",
  name: "Remove clicks and pops",
  group: "Repair",
  summary: "Mend short clicks, pops and crackle",
  params: [
    { id: "sensitivity", label: "Sensitivity", min: 0, max: 100, default: 50, step: 1, unit: "%" },
    {
      id: "length",
      label: "Longest click",
      min: 0.2,
      max: 12,
      default: 4,
      step: 0.1,
      unit: "ms",
      scale: "log",
    },
  ],
  presets: [
    { name: "Mouth clicks", params: { sensitivity: 60, length: 2 } },
    { name: "Old record", params: { sensitivity: 70, length: 4 } },
    { name: "Loud pops", params: { sensitivity: 30, length: 10 } },
  ],
  run(input, rate, { sensitivity, length }, { progress }) {
    const threshold = 80 * 2 ** (-sensitivity / 25);
    return input.map((x, c) => {
      const step = (done: number) => progress((c + done) / input.length),
        out = x.slice(),
        gaps = findClicks(x, rate, threshold, (length * rate) / 1000, (d) => step(d * 0.7));
      fillGaps(out, gaps, { progress: (d) => step(0.7 + d * 0.3) });
      return out;
    });
  },
};

const declip: ProcessDef = {
  id: "declip",
  name: "Repair clipping",
  group: "Repair",
  summary: "Rebuild peaks that were recorded too loud",
  params: [
    {
      id: "margin",
      label: "Clipped from this far under the peak",
      min: 0.05,
      max: 6,
      default: 0.1,
      step: 0.05,
      unit: "dB",
      scale: "log",
    },
    {
      id: "fit",
      label: "Rebuilt peaks",
      min: 0,
      max: 1,
      default: 0,
      options: ["Turn all down to fit", "Keep the level"],
    },
  ],
  run(input, rate, { margin, fit }, { progress }) {
    const longest = rate * 0.03;
    const out = input.map((x, c) => {
      const y = x.slice();
      let peak = 0;
      for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
      const least = peak * 10 ** (-margin / 20),
        gaps: Gap[] = [];
      if (!peak) return y;
      for (let i = 0; i < x.length; i++) {
        if (Math.abs(x[i]) < least) continue;
        const at = i,
          side = Math.sign(x[i]);
        while (i < x.length && x[i] * side >= least) i++;
        if (i - at > 1 && i - at < longest) gaps.push({ at, length: i - at });
        // The sample that ended this run may start one on the other side.
        i--;
      }
      fillGaps(y, gaps, { least, passes: 3, progress: (d) => progress((c + d) / input.length) });
      return y;
    });
    let peak = 0;
    for (const x of out) for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
    return fit === 0 && peak > 0.99 ? scaled(out, 0.99 / peak) : out;
  },
};

export const repair = [denoise, declick, declip, offset];

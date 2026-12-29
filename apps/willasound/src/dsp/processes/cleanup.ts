import type { ProcessDef } from "../types";

const pauses: ProcessDef = {
  id: "pauses",
  name: "Shorten pauses",
  group: "Cleanup",
  summary: "Cut long silences down to a short breath",
  params: [
    {
      id: "level",
      label: "Silence is below",
      min: -80,
      max: -15,
      default: -45,
      step: 1,
      unit: "dB",
    },
    {
      id: "longest",
      label: "Pauses longer than",
      min: 0.1,
      max: 10,
      default: 0.8,
      step: 0.05,
      unit: "s",
      scale: "log",
    },
    {
      id: "keep",
      label: "Become",
      min: 0,
      max: 5,
      default: 0.4,
      step: 0.05,
      unit: "s",
    },
  ],
  presets: [
    { name: "Natural", params: { level: -45, longest: 0.8, keep: 0.4 } },
    { name: "Tight", params: { level: -40, longest: 0.4, keep: 0.2 } },
  ],
  run(input, rate, { level, longest, keep }) {
    const n = input[0].length,
      hop = Math.max(1, Math.round(rate * 0.01)),
      quiet = 10 ** (level / 10),
      held = Math.round(Math.min(keep, longest) * rate),
      // The ends of the kept parts overlap by this much, so that room noise does not jump.
      fade = Math.round(rate * 0.01),
      parts: [number, number][] = [];
    let from = 0,
      still = 0;
    const cut = (a: number, b: number) => {
      if (b - a <= longest * rate || b - a <= held + 2 * fade) return;
      // A pause at either end of the selection has sound on one side only.
      const lead = a === 0 ? 0 : b === n ? held : held >> 1,
        rest = held - lead;
      const end = Math.min(b, a + lead + (a === 0 ? 0 : fade));
      if (end > from) parts.push([from, end]);
      from = b - rest;
    };
    for (let at = 0; at < n; at += hop) {
      const end = Math.min(n, at + hop);
      let loud = false;
      for (const x of input) {
        let sum = 0;
        for (let i = at; i < end; i++) sum += x[i] * x[i];
        if (sum > quiet * (end - at)) loud = true;
      }
      if (!loud) continue;
      cut(still, at);
      still = end;
    }
    cut(still, n);
    if (from < n) parts.push([from, n]);
    const overlapOf = (i: number) => (i ? Math.min(fade, parts[i][1] - parts[i][0]) : 0),
      length = parts.reduce((sum, [a, b], i) => sum + b - a - overlapOf(i), 0);
    return input.map((x) => {
      const out = new Float32Array(length);
      let at = 0;
      parts.forEach(([a, b], i) => {
        const mix = overlapOf(i);
        at -= mix;
        for (let k = 0; k < mix; k++) {
          const t = (((k + 0.5) / mix) * Math.PI) / 2;
          out[at + k] = out[at + k] * Math.cos(t) + x[a + k] * Math.sin(t);
        }
        out.set(x.subarray(a + mix, b), at + mix);
        at += b - a;
      });
      return out;
    });
  },
};

const silence: ProcessDef = {
  id: "silence",
  name: "Fill with silence",
  group: "Cleanup",
  summary: "Mute the selection and keep its length",
  params: [],
  run: (input) => input.map((x) => new Float32Array(x.length)),
};

export const cleanup = [pauses, silence];

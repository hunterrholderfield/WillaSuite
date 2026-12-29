/** Writes the example session from scratch, so the app needs no audio files of its own. */

import { effectById } from "../dsp/effects";
import { runEffect } from "../dsp/jobs";
import { defaults } from "../dsp/types";
import { soundFrom } from "../model/audio";
import {
  type Clip,
  type Effect,
  newClip,
  newProject,
  newTrack,
  type Project,
  type Sound,
  uid,
} from "../model/types";

const RATE = 48000,
  BPM = 88,
  BEAT = (RATE * 60) / BPM,
  BAR = BEAT * 4;
/** Always the same "random" numbers, so the example sounds the same every time. */
const random = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 1073741823.5 - 1;
};
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);

/** A soft plucked string: a burst of noise in a damped loop. */
const pluck = (out: Float32Array, at: number, note: number, level: number, seconds = 2.6) => {
  const period = RATE / hz(note),
    size = Math.floor(period - 0.5),
    fraction = period - 0.5 - size,
    ring = new Float32Array(size + 1),
    noise = random(Math.round(at) + note * 31 + 7);
  let smooth = 0;
  for (let i = 0; i < ring.length; i++) {
    smooth += (noise() - smooth) * 0.45;
    ring[i] = smooth;
  }
  const start = Math.round(at),
    end = Math.min(out.length, start + seconds * RATE),
    keep = 0.996 ** (110 / hz(note));
  let i = 0;
  for (let t = start; t < end; t++) {
    const next = (i + 1) % ring.length,
      value = ring[i] * (1 - fraction) + ring[next] * fraction;
    out[t] += value * level * Math.min(1, (end - t) / 2000);
    ring[i] = keep * 0.5 * (ring[i] + ring[next]);
    i = next;
  }
};
const CHORDS = [
  [45, 57, 60, 64, 67],
  [41, 53, 57, 60, 64],
  [48, 55, 60, 64, 71],
  [43, 55, 59, 62, 69],
];
const mono = (bars: number) => new Float32Array(Math.round(BAR * bars));

const guitar = () => {
  const out = mono(8),
    order = [1, 2, 3, 4, 3, 2, 4, 3];
  for (let bar = 0; bar < 8; bar++)
    for (let k = 0; k < 8; k++)
      pluck(
        out,
        BAR * bar + (BEAT / 2) * (k + (k % 2) * 0.12),
        CHORDS[bar % 4][order[(k + (bar > 3 ? 1 : 0)) % 8]],
        k % 4 ? 0.34 : 0.46,
      );
  return out;
};
const bass = () => {
  const out = mono(8);
  for (let bar = 0; bar < 8; bar++)
    for (const [beat, length] of [
      [0, 1.4],
      [1.5, 0.45],
      [2, 1.7],
    ]) {
      const from = Math.round(BAR * bar + BEAT * beat),
        n = Math.round(BEAT * length),
        f = hz(CHORDS[bar % 4][0] - (CHORDS[bar % 4][0] > 45 ? 12 : 0));
      for (let i = 0; i < n && from + i < out.length; i++) {
        const t = i / RATE,
          env = Math.min(1, i / 300, (n - i) / 1500) * Math.exp(-t * 1.6);
        out[from + i] =
          0.5 * env * (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t));
      }
    }
  return out;
};
const drums = () => {
  const out = mono(4),
    noise = random(4242);
  const hit = (beat: number, seconds: number, wave: (t: number) => number) => {
    const from = Math.round(beat * BEAT);
    for (let i = 0; i < seconds * RATE && from + i < out.length; i++)
      out[from + i] += wave(i / RATE);
  };
  for (let beat = 0; beat < 16; beat++) {
    if (beat % 4 === 0 || beat % 8 === 6)
      hit(
        beat,
        0.3,
        (t) =>
          0.75 *
          Math.exp(-t * 14) *
          Math.sin(2 * Math.PI * (48 * t + (70 * (1 - Math.exp(-t * 32))) / 32)),
      );
    if (beat % 4 === 2) {
      let low = 0;
      hit(beat, 0.22, (t) => {
        const n = noise();
        low += (n - low) * 0.35;
        return (0.34 * low + 0.12 * Math.sin(2 * Math.PI * 190 * t)) * Math.exp(-t * 22);
      });
    }
    for (const off of [0, 0.56]) {
      let last = 0;
      hit(beat + off, 0.06, (t) => {
        const n = noise(),
          high = n - last;
        last = n;
        return (off ? 0.05 : 0.08) * high * Math.exp(-t * 85);
      });
    }
  }
  return out;
};
/** A whistled tune with a little vibrato. */
const tune = () => {
  const out = mono(8);
  const notes: [number, number, number][] = [
    [4, 76, 1.5],
    [5.5, 74, 0.5],
    [6, 72, 1.8],
    [8, 71, 1],
    [9, 72, 1],
    [10, 74, 1.8],
    [12, 71, 3],
    [16, 76, 1.5],
    [17.5, 79, 0.5],
    [18, 76, 1.8],
    [20, 72, 1],
    [21, 74, 1],
    [22, 76, 1.8],
    [24, 74, 1],
    [25, 71, 1],
    [26, 67, 1.8],
    [28, 69, 3.6],
  ];
  const noise = random(99);
  let phase = 0,
    f = hz(76),
    breath = 0;
  for (const [beat, note, length] of notes) {
    const from = Math.round(beat * BEAT),
      n = Math.round(length * BEAT);
    for (let i = 0; i < n && from + i < out.length; i++) {
      const t = i / RATE;
      f += (hz(note) - f) * 0.0015;
      phase +=
        (2 * Math.PI * f * (1 + 0.006 * Math.min(1, t * 2) * Math.sin(2 * Math.PI * 5.2 * t))) /
        RATE;
      breath += (noise() - breath) * 0.2;
      const env = Math.min(1, i / 2400, (n - i) / 3600);
      out[from + i] += env * (0.2 * Math.sin(phase) + 0.02 * Math.sin(2 * phase) + 0.012 * breath);
    }
  }
  return out;
};
/** Evening air: filtered noise that swells slowly, different on each side. */
const air = () =>
  [11, 23].map((seed) => {
    const out = mono(9),
      noise = random(seed);
    let a = 0,
      b = 0;
    for (let i = 0; i < out.length; i++) {
      a += (noise() - a) * 0.06;
      b += (a - b) * 0.004;
      out[i] = (a - b) * 0.09 * (0.7 + 0.3 * Math.sin((2 * Math.PI * i) / (BAR * 3) + seed));
    }
    return out;
  });

const effect = (type: string, params: Record<string, number> = {}): Effect => ({
  id: uid(),
  type,
  on: true,
  params: { ...defaults(effectById(type)?.params ?? []), ...params },
});

export const makeExample = async (): Promise<Project> => {
  // A little room makes the drums sound played instead of typed in.
  const [room] = await runEffect(
    [{ type: "saturation", params: defaults(effectById("saturation")?.params ?? []) }],
    [drums()],
    RATE,
  );
  const sounds: Record<string, Sound> = {
      guitar: soundFrom("Guitar", [guitar()]),
      bass: soundFrom("Bass", [bass()]),
      drums: soundFrom("Brushes", [room]),
      tune: soundFrom("Whistle", [tune()]),
      air: soundFrom("Evening air", air()),
    },
    clip = (name: string, bar: number, change: Partial<Clip> = {}): Clip => ({
      ...newClip(sounds[name], bar * BAR),
      ...change,
    }),
    bus = { ...newTrack("bus", "Room", 6), effects: [effect("reverb", { mix: 100 })] },
    send = (level: number) => [{ bus: bus.id, level }];
  return {
    ...newProject(RATE),
    tempo: { bpm: BPM, beats: 4 },
    sounds: Object.values(sounds),
    tracks: [
      {
        ...newTrack("audio", "Whistle", 0),
        clips: [clip("tune", 4)],
        volume: -3,
        sends: send(-8),
      },
      {
        ...newTrack("audio", "Guitar", 1),
        clips: [
          clip("guitar", 0, { fadeIn: { length: RATE / 2, shape: "smooth" } }),
          clip("guitar", 8, {
            length: Math.round(BAR * 4),
            fadeOut: { length: Math.round(BAR), shape: "smooth" },
          }),
        ],
        pan: -0.25,
        effects: [effect("eq")],
        sends: send(-14),
      },
      {
        ...newTrack("audio", "Bass", 2),
        clips: [
          clip("bass", 2, { length: Math.round(BAR * 6) }),
          clip("bass", 8, { length: Math.round(BAR * 3) }),
        ],
        volume: -5,
        effects: [effect("compressor")],
      },
      {
        ...newTrack("audio", "Brushes", 4),
        clips: [clip("drums", 4), clip("drums", 8, { length: Math.round(BAR * 3) })],
        volume: -4,
        pan: 0.15,
        sends: send(-18),
      },
      {
        ...newTrack("audio", "Evening air", 3),
        clips: [
          clip("air", 0, { fadeIn: { length: RATE * 3, shape: "smooth" } }),
          clip("air", 8, {
            length: Math.round(BAR * 4.5),
            fadeIn: { length: Math.round(BAR), shape: "equal" },
            fadeOut: { length: Math.round(BAR * 2), shape: "smooth" },
          }),
        ].map((c, i) =>
          i ? c : { ...c, fadeOut: { length: Math.round(BAR), shape: "equal" as const } },
        ),
        lanes: [
          {
            target: "volume",
            points: [
              { at: 0, value: 0 },
              { at: Math.round(BAR * 3.5), value: 0 },
              { at: Math.round(BAR * 4), value: -8 },
              { at: Math.round(BAR * 11), value: -8 },
              { at: Math.round(BAR * 12), value: 2 },
            ],
          },
        ],
      },
      bus,
    ],
    master: { volume: 0, effects: [effect("limiter")] },
    markers: [
      { id: uid(), at: 0, name: "Start" },
      { id: uid(), at: Math.round(BAR * 4), name: "Tune" },
      { id: uid(), at: Math.round(BAR * 8), name: "Again" },
    ],
  };
};

/**
 * `.willasound` files: a zip with session.json and one 32-bit float WAV for each buffer in use, so that the
 * sound can be rescued with any program. Reading trusts nothing: whatever does not fit is repaired or left out.
 */
import { strFromU8, strToU8, unzipSync, Zip, ZipPassThrough } from "fflate";
import { effectById } from "../dsp/effects";
import type { ParamSpec } from "../dsp/types";
import { addBuffer, bufferIds, getBuffer } from "../model/audio";
import {
  type Clip,
  clamp,
  type Effect,
  type Fade,
  type FadeShape,
  type Id,
  type Lane,
  MAX_DB,
  MIN_DB,
  type Piece,
  type Project,
  type Sound,
  TRACK_COLORS,
  type Track,
  uid,
} from "../model/types";
import { toast } from "../state/store";
import { pacer } from "./pace";
import { writeFloats } from "./pcm";
import { decodeWav, wavHead } from "./wav";

const VERSION = 1;
const MB = 2 ** 20;
const MAX_JSON = 64 * MB;

/* ---------- writing ---------- */

/** Parts of a buffer to keep. `base` is where the part begins in the file. */
interface Kept {
  from: number;
  to: number;
  base: number;
}

/** The parts of each buffer that sounds use. Short gaps are kept, because splitting there saves little. */
const usedParts = (project: Project): Map<Id, Kept[]> => {
  const pieces = new Map<Id, Piece[]>();
  for (const id of bufferIds(project)) if (getBuffer(id)) pieces.set(id, []);
  for (const s of project.sounds) for (const x of s.pieces) pieces.get(x.buffer)?.push(x);
  return new Map(
    [...pieces].map(([id, list]) => {
      const kept: Kept[] = [];
      for (const x of list.sort((a, b) => a.start - b.start)) {
        const last = kept.at(-1),
          to = x.start + x.length;
        if (last && x.start - last.to <= project.rate) last.to = Math.max(last.to, to);
        else kept.push({ from: x.start, to, base: last ? last.base + last.to - last.from : 0 });
      }
      return [id, kept];
    }),
  );
};

const FRAMES = 65536;
export const writeSession = async (project: Project): Promise<Uint8Array> => {
  const parts = usedParts(project),
    names = new Map([...parts.keys()].map((id, i) => [id, String(i + 1)])),
    move = (x: Piece): Piece => {
      const part = parts.get(x.buffer)?.find((k) => x.start >= k.from && x.start < k.to);
      return part
        ? { ...x, buffer: names.get(x.buffer) ?? "", start: x.start - part.from + part.base }
        : { ...x, buffer: "", start: 0 };
    },
    json = strToU8(
      JSON.stringify(
        {
          ...project,
          version: VERSION,
          sounds: project.sounds.map((s) => ({ ...s, pieces: s.pieces.map(move) })),
        },
        // JSON has no infinity and would store null. Silence is the only infinite level there is.
        (_, v) => (v === -Infinity ? MIN_DB : v),
      ),
    ),
    files = [...parts].flatMap(([id, kept]) => {
      const buffer = getBuffer(id),
        last = kept[kept.length - 1];
      return buffer ? [{ id, buffer, kept, frames: last.base + last.to - last.from }] : [];
    }),
    // Room for the headers of the zip and WAV files too, so that one array holds everything.
    size = files.reduce(
      (n, f) => n + f.frames * f.buffer.channels.length * 4 + 512,
      json.length + 512,
    );
  if (size > 0xffffffff)
    throw new Error(
      "This session is larger than 4 GB, the most a session file can hold. Remove sounds you do not use, or split it into two sessions.",
    );

  const out = new Uint8Array(size),
    tick = pacer();
  let at = 0;
  const zip = new Zip((error, data) => {
      if (error) throw error;
      out.set(data, at);
      at += data.length;
    }),
    add = (name: string) => {
      const file = new ZipPassThrough(name);
      zip.add(file);
      return file;
    };
  add("session.json").push(json, true);
  for (const { id, buffer, kept, frames } of files) {
    const file = add(`audio/${names.get(id)}.wav`),
      { channels } = buffer;
    file.push(wavHead(channels.length, project.rate, frames, 32));
    for (const { from, to } of kept)
      for (let i = from; i < to; i += FRAMES) {
        const end = Math.min(to, i + FRAMES),
          data = new Uint8Array((end - i) * channels.length * 4);
        writeFloats(new DataView(data.buffer), 0, channels, i, end);
        file.push(data);
        await tick(0);
      }
    file.push(new Uint8Array(), true);
  }
  zip.end();
  return out.subarray(0, at);
};

/* ---------- checking ---------- */

type Raw = Record<string, unknown>;
const record = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});
const list = (v: unknown, max: number): Raw[] =>
  Array.isArray(v) ? v.slice(0, max).map(record) : [];
const num = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === "number" && !Number.isNaN(v) ? clamp(v, lo, hi) : fallback;
const int = (v: unknown, lo: number, hi: number, fallback: number) =>
  Math.round(num(v, lo, hi, fallback));
const flag = (v: unknown) => v === true;
/** Without line breaks and the characters that make text run backwards. */
const label = (v: unknown, fallback: string) =>
  (typeof v === "string"
    ? v
        .slice(0, 400)
        .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, "")
        .trim()
        .slice(0, 200)
    : "") || fallback;

const SHAPES: FadeShape[] = ["linear", "equal", "smooth", "fast", "slow"];
const fade = (v: unknown, max: number): Fade => {
  const f = record(v);
  return {
    length: int(f.length, 0, max, 0),
    shape: SHAPES.find((s) => s === f.shape) ?? "equal",
  };
};
const byPlace = <T extends { at: number }>(a: T, b: T) => a.at - b.at;

const checkVersion = (raw: Raw) => {
  if (typeof raw.version !== "number") throw new Error("This is not a WillaSound session.");
  if (raw.version > VERSION)
    throw new Error("This session was made with a newer version of WillaSound. Update to open it.");
};

/**
 * Makes a sound session out of anything. `buffers` says which samples there are, by the ids used in `raw`,
 * and what they are called in memory. Pieces of missing buffers become silence of the same length.
 */
export const checkProject = (
  input: unknown,
  buffers: Map<string, { id: Id; length: number }>,
): Project => {
  const raw = record(input);
  checkVersion(raw);
  const rate = int(raw.rate, 8000, 192000, 48000),
    /** A day. Longer than any real session, and short enough to count in. */
    max = rate * 86400,
    taken = new Set<Id>(["main"]);
  /** Keeps an id if it is safe to use and not used yet. */
  const claim = (v: unknown): Id => {
    const id = typeof v === "string" && /^[a-z0-9-]{1,40}$/i.test(v) && !(v in {}) ? v : uid();
    if (taken.has(id)) return claim(null);
    taken.add(id);
    return id;
  };

  const sounds = new Map<unknown, Sound>();
  for (const s of list(raw.sounds, 1e5)) {
    if (typeof s.id !== "string" || sounds.has(s.id)) continue;
    const pieces: Piece[] = [];
    let length = 0;
    for (const x of list(s.pieces, 1e6)) {
      const buffer = typeof x.buffer === "string" ? buffers.get(x.buffer) : undefined,
        start = buffer ? int(x.start, 0, buffer.length, 0) : 0,
        n = int(x.length, 0, Math.min(max - length, buffer ? buffer.length - start : max), 0);
      if (!n) continue;
      pieces.push({ buffer: buffer?.id ?? "", start, length: n });
      length += n;
    }
    sounds.set(s.id, {
      id: claim(s.id),
      name: label(s.name, "Sound"),
      channels: s.channels === 2 ? 2 : 1,
      length,
      pieces,
    });
  }

  /** From effect ids in the file to those in use, for automation. */
  const ids = new Map<string, Id>();
  const effects = (v: unknown) => {
    const specs = new Map<string, ParamSpec>(),
      kept = list(v, 100).flatMap((e): Effect[] => {
        const def = typeof e.type === "string" ? effectById(e.type) : undefined;
        if (!def) return [];
        const given = record(e.params),
          id = claim(e.id);
        for (const p of def.params) specs.set(`${e.id}/${p.id}`, p);
        ids.set(String(e.id), id);
        return [
          {
            id,
            type: def.id,
            on: e.on !== false,
            params: Object.fromEntries(
              def.params.map((p) => {
                const value = num(given[p.id], p.min, p.max, p.default);
                return [p.id, p.options ? Math.round(value) : value];
              }),
            ),
          },
        ];
      });
    return { kept, specs };
  };

  const clip = (c: Raw): Clip[] => {
    const sound = sounds.get(c.sound);
    if (!sound) return [];
    const offset = int(c.offset, 0, sound.length, 0),
      length = int(c.length, 0, sound.length - offset, 0);
    if (!length) return [];
    const fadeIn = fade(c.fadeIn, length);
    return [
      {
        id: claim(c.id),
        sound: sound.id,
        name: label(c.name, sound.name),
        start: int(c.start, 0, max, 0),
        offset,
        length,
        gain: num(c.gain, MIN_DB, MAX_DB, 0),
        fadeIn,
        fadeOut: fade(c.fadeOut, length - fadeIn.length),
        muted: flag(c.muted),
      },
    ];
  };

  const lanes = (v: unknown, specs: Map<string, ParamSpec>): Lane[] => {
    const seen = new Set<unknown>();
    return list(v, 1000).flatMap((l) => {
      if (typeof l.target !== "string" || seen.has(l.target)) return [];
      seen.add(l.target);
      const spec = specs.get(l.target),
        [lo, hi] =
          l.target === "volume"
            ? [MIN_DB, MAX_DB]
            : l.target === "pan"
              ? [-1, 1]
              : [spec?.min, spec?.max];
      if (lo === undefined || hi === undefined) return [];
      const [owner, param] = l.target.split("/"),
        points = list(l.points, 1e5)
          .filter((x) => Number.isFinite(x.at) && Number.isFinite(x.value))
          .map((x) => ({ at: int(x.at, 0, max, 0), value: num(x.value, lo, hi, 0) }))
          .sort(byPlace);
      return points.length
        ? [{ target: spec ? `${ids.get(owner)}/${param}` : l.target, points }]
        : [];
    });
  };

  // Tracks refer to buses that may come later, so the ids are settled first.
  const listed = list(raw.tracks, 1000).map((t) => ({ t, id: claim(t.id), bus: t.kind === "bus" })),
    buses = new Map<unknown, Id>();
  for (const { t, id, bus } of listed) if (bus && !buses.has(t.id)) buses.set(t.id, id);

  const tracks = listed.map(({ t, id, bus }, i): Track => {
    const { kept, specs } = effects(t.effects),
      sends = new Map<Id, number>();
    for (const s of bus ? [] : list(t.sends, 1000)) {
      const to = buses.get(s.bus);
      if (to) sends.set(to, num(s.level, MIN_DB, MAX_DB, 0));
    }
    const inputs = (Array.isArray(t.input) ? t.input : [])
      .filter((c): c is number => Number.isInteger(c) && c >= 0 && c < 256)
      .slice(0, 2);
    return {
      id,
      kind: bus ? "bus" : "audio",
      name: label(t.name, bus ? "Bus" : `Track ${i + 1}`),
      color: int(t.color, 0, TRACK_COLORS - 1, i % TRACK_COLORS),
      volume: num(t.volume, MIN_DB, MAX_DB, 0),
      pan: num(t.pan, -1, 1, 0),
      mute: flag(t.mute),
      solo: flag(t.solo),
      armed: !bus && flag(t.armed),
      input: inputs.length ? inputs : [0],
      effects: kept,
      lanes: lanes(t.lanes, specs),
      output: bus ? null : (buses.get(t.output) ?? null),
      sends: [...sends].map(([to, level]) => ({ bus: to, level })),
      clips: bus ? [] : list(t.clips, 1e5).flatMap(clip),
    };
  });

  const tempo = record(raw.tempo),
    master = record(raw.master);
  return {
    version: VERSION,
    rate,
    tempo: { bpm: num(tempo.bpm, 10, 999, 120), beats: int(tempo.beats, 1, 32, 4) },
    sounds: [...sounds.values()],
    tracks: [
      ...tracks.filter((t) => t.kind === "audio"),
      ...tracks.filter((t) => t.kind === "bus"),
    ],
    master: {
      volume: num(master.volume, MIN_DB, MAX_DB, 0),
      effects: effects(master.effects).kept,
    },
    markers: list(raw.markers, 1e5)
      .filter((m) => Number.isFinite(m.at))
      .map((m) => ({ id: claim(m.id), at: int(m.at, 0, max, 0), name: label(m.name, "") }))
      .sort(byPlace),
  };
};

/* ---------- reading ---------- */

const DAMAGED = "This file is damaged, or it is not a WillaSound session.";

export const readSession = async (bytes: Uint8Array): Promise<Project> => {
  let raw: Raw;
  // A tiny zip can claim to hold far more than fits in memory. Real sessions are not compressed.
  const limit = bytes.length * 4 + MAX_JSON,
    sizes = new Map<string, number>();
  let total = 0,
    found = false;
  try {
    const { "session.json": json } = unzipSync(bytes, {
      filter: ({ name, size, originalSize }) => {
        // Either number can be a lie, and names can repeat.
        const most = Math.max(size, originalSize);
        if (name === "session.json" && !found && most <= MAX_JSON) {
          found = true;
          return true;
        }
        if (/^audio\/[a-z0-9]{1,20}\.wav$/.test(name)) {
          sizes.set(name, most);
          total += most;
        }
        return false;
      },
    });
    raw = record(JSON.parse(strFromU8(json)));
  } catch {
    throw new Error(DAMAGED);
  }
  checkVersion(raw);
  if (total > limit) throw new Error(DAMAGED);

  const wanted = new Set(
      list(raw.sounds, 1e5).flatMap((s) => list(s.pieces, 1e6).map((x) => x.buffer)),
    ),
    buffers = new Map<string, { id: Id; length: number }>(),
    tick = pacer();
  wanted.delete("");
  // Unpacked a few at a time, because each one is in memory twice while it is being read.
  let batch = new Set<string>(),
    held = 0;
  const unpack = async () => {
    let files: Record<string, Uint8Array> = {};
    try {
      files = unzipSync(bytes, { filter: ({ name }) => batch.has(name) });
    } catch {
      /* What is missing is reported below. */
    }
    batch = new Set();
    held = 0;
    for (const [name, wav] of Object.entries(files)) {
      try {
        const channels = decodeWav(wav).channels.slice(0, 2),
          { length } = channels[0];
        if (length) buffers.set(name.slice(6, -4), { id: addBuffer(channels), length });
      } catch {
        /* What is missing is reported below. */
      }
      await tick(0);
    }
  };
  for (const [name, size] of sizes) {
    if (!wanted.has(name.slice(6, -4))) continue;
    batch.add(name);
    held += size;
    if (held > 64 * MB) await unpack();
  }
  if (batch.size) await unpack();
  if (buffers.size < wanted.size)
    toast("Some sound in this session is damaged or missing. It was replaced with silence.", true);
  return checkProject(raw, buffers);
};

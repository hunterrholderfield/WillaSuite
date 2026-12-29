/** The session as a whole: files in and out, and the list of sounds. */
import { zipSync } from "fflate";
import { measureAsync, resampleAsync, runProcess } from "../dsp/jobs";
import { processById } from "../dsp/processes";
import { defaults } from "../dsp/types";
import { renderMix } from "../engine/render";
import { encodeAudio, type FileMarker, FORMATS, type FormatId, type Tags } from "../io/encode";
import {
  askDiscard,
  type Filter,
  isDesktop,
  type Opened,
  openFiles,
  pickSave,
  readPath,
  saveFile,
  stem,
} from "../io/files";
import { IMPORT_EXTENSIONS, importAudio } from "../io/import";
import { readSession, writeSession } from "../io/session";
import type { WavDepth } from "../io/wav";
import { readSound, soundFrom } from "../model/audio";
import {
  type Id,
  newClip,
  newProject,
  newTrack,
  type Project,
  projectLength,
  RATES,
  type Sound,
  soundById,
  trackById,
  uid,
} from "../model/types";
import { zoomToFit } from "../ui/time/zoom";
import { edit, get, isDirty, loadProject, mapTrack, set, toast } from "./store";
import { stop } from "./transport";
import { runBusy } from "./wave";

const SESSION: Filter = { name: "WillaSound session", extensions: ["willasound"] };
const AUDIO: Filter = { name: "Audio", extensions: IMPORT_EXTENSIONS };
const isSession = (name: string) => /\.willasound$/i.test(name);
const because = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const confirmDiscard = async () => !isDirty() || (await askDiscard(get().file.name));

export const createSession = async (rate: number) => {
  if (!(await confirmDiscard())) return;
  stop();
  loadProject(newProject(rate), "Untitled", null);
};

const load = async (f: Opened) => {
  stop();
  const project = await runBusy("Opening", () => readSession(f.bytes));
  if (!project) return;
  loadProject(project, stem(f.name), f.path);
  // The view has to be on screen before it knows how wide it is.
  requestAnimationFrame(() => projectLength(get().project) && zoomToFit("mix"));
};

export const open = async () => {
  if (!(await confirmDiscard())) return;
  const [f] = await openFiles(SESSION, true, false).catch((e) => {
    toast(because(e), true);
    return [];
  });
  if (f) await load(f);
};

/** An untouched, empty session can still take on the sample rate of the first file. */
const pristine = () => !isDirty() && !get().project.sounds.length && !get().file.path;
const wavRate = (b: Uint8Array) =>
  b.length > 28 && String.fromCharCode(...b.subarray(8, 16)) === "WAVEfmt "
    ? new DataView(b.buffer, b.byteOffset).getUint32(24, true)
    : 0;

interface Source {
  name: string;
  bytes(): Promise<Uint8Array>;
}
const fromFile = (f: File): Source => ({
  name: f.name,
  bytes: async () => new Uint8Array(await f.arrayBuffer()),
});
const fromOpened = (f: Opened): Source => ({ name: f.name, bytes: async () => f.bytes });

/**
 * Adds audio files to the session. With `place` they also go on the timeline, one track each, from the
 * given track down. Otherwise the last one opens in the wave view.
 */
const add = async (files: Source[], place: { track: Id | null; at: number } | null) => {
  if (!files.length) return;
  const made: { sound: Sound; markers: FileMarker[] }[] = [];
  await runBusy("Importing", async ({ signal, onProgress }) => {
    for (const [i, f] of files.entries()) {
      if (signal.aborted) return;
      try {
        const bytes = await f.bytes(),
          rate = wavRate(bytes);
        if (pristine() && !made.length && RATES.includes(rate) && rate !== get().project.rate) {
          const { view } = get();
          loadProject(newProject(rate), "Untitled", null);
          set({ view });
        }
        const { channels, markers } = await importAudio(f.name, bytes, get().project.rate);
        if (signal.aborted) return;
        made.push({ sound: soundFrom(stem(f.name), channels), markers });
      } catch (e) {
        toast(because(e), true);
      }
      onProgress((i + 1) / files.length);
    }
  });
  const last = made.at(-1);
  if (!last) return;
  const first = projectLength(get().project) === 0,
    many = made.length > 1 ? "Import files" : "Import file";
  edit(
    many,
    (p) => {
      const next = { ...p, sounds: [...p.sounds, ...made.map((m) => m.sound)] };
      return place ? putOnTracks(next, made, place) : next;
    },
    place
      ? {}
      : {
          open: last.sound.id,
          view: "wave",
          waveSel: { from: 0, to: 0 },
          waveCursor: 0,
          band: null,
        },
  );
  const { file } = get();
  if (first && !file.path && file.name === "Untitled")
    set({ file: { name: last.sound.name, path: null } });
  if (!place || first) requestAnimationFrame(() => zoomToFit(place ? "mix" : "wave"));
};
const putOnTracks = (
  p: Project,
  made: { sound: Sound; markers: FileMarker[] }[],
  { track, at }: { track: Id | null; at: number },
): Project => {
  const audio = p.tracks.filter((t) => t.kind === "audio"),
    buses = p.tracks.filter((t) => t.kind === "bus");
  // Without a chosen track, empty ones are used before new ones are made.
  const row = track ? audio.findIndex((t) => t.id === track) : -1,
    free = row >= 0 ? audio.slice(row) : audio.filter((t) => !t.clips.length);
  const targets = made.map(
    (m, i) => free[i] ?? newTrack("audio", m.sound.name, audio.length + i - free.length),
  );
  const filled = new Map(
    targets.map((t, i) => {
      const plain = !t.clips.length && /^Track \d+$/.test(t.name);
      return [
        t.id,
        {
          ...t,
          name: plain ? made[i].sound.name : t.name,
          clips: [...t.clips, newClip(made[i].sound, at)],
        },
      ];
    }),
  );
  return {
    ...p,
    tracks: [
      ...audio.map((t) => filled.get(t.id) ?? t),
      ...targets.filter((t) => !audio.includes(t)).map((t) => filled.get(t.id) ?? t),
      ...buses,
    ],
    markers: [
      ...p.markers,
      ...made.flatMap((m) =>
        m.markers.map((x) => ({ id: uid(), at: x.at + Math.round(at), name: x.name })),
      ),
    ].sort((a, b) => a.at - b.at),
  };
};

/** Files dropped on the window. A session opens; audio goes where it was dropped. */
export const dropFiles = async (
  files: File[],
  place: { track: Id | null; at: number } | null,
): Promise<void> => {
  const session = files.find((f) => isSession(f.name));
  if (!session) return add(files.map(fromFile), place);
  if (await confirmDiscard())
    await load({ name: session.name, path: null, bytes: await fromFile(session).bytes() });
};
export const importFiles = async () => {
  try {
    const files = await openFiles(AUDIO, false, true),
      { view, mixCursor } = get();
    await add(files.map(fromOpened), view === "wave" ? null : { track: null, at: mixCursor });
  } catch (e) {
    toast(because(e), true);
  }
};
/** Opens files that the hub or the system hands over. */
export const openPaths = async (paths: string[]) => {
  try {
    const session = paths.find(isSession);
    if (session) {
      if (await confirmDiscard()) await load(await readPath(session, true));
      return;
    }
    const files: Opened[] = [];
    for (const path of paths) files.push(await readPath(path, false));
    await add(files.map(fromOpened), null);
  } catch (e) {
    toast(because(e), true);
  }
};

export const save = async (as = false) => {
  const { project, file } = get();
  try {
    const bytes = await runBusy("Saving", () => writeSession(project));
    if (!bytes) return;
    const to = await saveFile(`${file.name}.willasound`, bytes, SESSION, as ? null : file.path);
    if (to) set({ saved: project, file: { name: stem(to.name), path: to.path } });
  } catch (e) {
    toast(because(e), true);
  }
};

/* ---------- export ---------- */

export interface ExportOptions {
  what: "mix" | "range" | "stems" | "sound" | "selection";
  format: FormatId;
  depth: WavDepth;
  bitrate: number;
  rate: number;
  /** Target loudness in LUFS, or null to leave it. */
  loudness: number | null;
  tail: boolean;
  tags: Tags;
}
/** What can be exported right now, the most likely one first. */
export const exportChoices = (): ExportOptions["what"][] => {
  const s = get(),
    out: ExportOptions["what"][] = [];
  if (soundById(s.project, s.open)?.length)
    out.push("sound", ...(s.waveSel.to > s.waveSel.from ? (["selection"] as const) : []));
  if (projectLength(s.project)) {
    const mix: ExportOptions["what"][] = [
      "mix",
      ...(s.mixSel.to > s.mixSel.from ? (["range"] as const) : []),
      "stems",
    ];
    if (s.view === "wave") out.push(...mix);
    else out.unshift(...mix);
  }
  return out;
};

type Task = { signal: AbortSignal; onProgress: (done: number) => void };

/** Sample rate, loudness and encoding, shared by every kind of export. Gives the file and its highest peak. */
const finish = async (
  input: Float32Array[],
  o: ExportOptions,
  markers: FileMarker[],
  { signal, onProgress }: Task,
) => {
  const from = get().project.rate;
  let channels = input;
  if (o.loudness !== null)
    channels = await runProcess(
      "loudness",
      channels,
      from,
      { ...defaults(processById("loudness")?.params ?? []), target: o.loudness },
      { signal, onProgress: (x) => onProgress(x * 0.4) },
    );
  if (o.rate !== from) channels = await resampleAsync(channels, from, o.rate, { signal });
  const { samplePeak } = await measureAsync(channels, o.rate, { signal }),
    bytes = await encodeAudio(
      channels,
      o.rate,
      {
        format: o.format,
        depth: o.depth,
        bitrate: o.bitrate,
        dither: o.depth === 16,
        tags: o.tags,
        markers: markers.map((m) => ({ ...m, at: (m.at * o.rate) / from })),
      },
      (x) => {
        signal.throwIfAborted();
        onProgress(0.4 + x * 0.6);
      },
    );
  return { bytes, over: samplePeak > 0 && o.depth !== 32 ? samplePeak : 0 };
};
const safeName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, "-").trim() || "Sound";

export const exportAudio = async (o: ExportOptions) => {
  const { project: p, open: id, waveSel, mixSel, file } = get(),
    format = FORMATS.find((f) => f.id === o.format),
    sound = soundById(p, id);
  if (!format) return;
  const wave = o.what === "sound" || o.what === "selection",
    stems = o.what === "stems",
    [from, to] =
      o.what === "range"
        ? [mixSel.from, mixSel.to]
        : o.what === "selection"
          ? [waveSel.from, waveSel.to]
          : [0, wave ? (sound?.length ?? 0) : projectLength(p)],
    ext = stems ? "zip" : format.ext,
    filter: Filter = { name: stems ? "Zip archive" : format.name, extensions: [ext] },
    name = `${safeName(wave ? (sound?.name ?? file.name) : file.name)}${stems ? " tracks" : ""}.${ext}`;
  try {
    // Asked first, so nobody waits for a long export only to find a question at the end.
    const path = isDesktop ? await pickSave(name, filter) : null;
    if (isDesktop && !path) return;
    const markers = p.markers
      .filter((m) => m.at >= from && m.at <= to)
      .map((m) => ({ at: m.at - from, name: m.name }));
    let peak = 0;
    const bytes = await runBusy("Exporting", async ({ signal, onProgress }) => {
      const part = (index: number, count: number, a: number, b: number): Task => ({
        signal,
        onProgress: (x) => onProgress((index + a + (b - a) * x) / count),
      });
      if (wave) {
        const done = await finish(sound ? readSound(sound, from, to) : [], o, [], part(0, 1, 0, 1));
        peak = done.over;
        return done.bytes;
      }
      if (!stems) {
        const mix = await renderMix(p, { from, to, tail: o.tail, ...part(0, 1, 0, 0.5) }),
          done = await finish(mix, o, markers, part(0, 1, 0.5, 1));
        peak = done.over;
        return done.bytes;
      }
      // Tracks that feed a bus are in the bus's own file, so nothing is in there twice.
      const buses = new Set(p.tracks.filter((t) => t.kind === "bus").map((t) => t.id)),
        list = p.tracks.filter(
          (t) => (t.kind === "bus" || t.clips.length > 0) && !(t.output && buses.has(t.output)),
        ),
        parts: Record<string, Uint8Array> = {};
      for (const [i, t] of list.entries()) {
        const audio = await renderMix(p, {
          from,
          to,
          tail: o.tail,
          only: t.id,
          ...part(i, list.length, 0, 0.5),
        });
        const done = await finish(
          audio,
          { ...o, loudness: null },
          [],
          part(i, list.length, 0.5, 1),
        );
        peak = Math.max(peak, done.over);
        parts[`${String(i + 1).padStart(2, "0")} ${safeName(t.name)}.${format.ext}`] = done.bytes;
      }
      return zipSync(parts, { level: 0 });
    });
    if (!bytes) return;
    const saved = await saveFile(name, bytes, filter, path);
    if (saved) toast(`Exported ${saved.name}.`);
    if (peak)
      toast(
        `The loudest peaks went ${peak.toFixed(1)} dB over the limit and were cut off. Lower the main volume or add a limiter, then export again.`,
        true,
      );
  } catch (e) {
    toast(because(e), true);
  }
};

/** Renders the selected track with its effects into a new sound on a new track, and mutes the old one. */
export const bounceTrack = async () => {
  const { project: p, track: id } = get(),
    track = trackById(p, id),
    to = projectLength(p);
  if (!track || !to) return;
  const flat = { ...p, master: { volume: 0, effects: [] } },
    out = await runBusy("Making a mixed copy", (o) =>
      renderMix(flat, { from: 0, to, tail: true, only: track.id, ...o }),
    );
  if (!out || trackById(get().project, track.id) !== track) return;
  const sound = soundFrom(`${track.name} mixed`, out),
    copy = {
      ...newTrack("audio", sound.name, track.color),
      clips: [newClip(sound, 0)],
      output: track.output,
    };
  edit(
    "Mixed copy of track",
    (now) => {
      const muted = mapTrack(now, track.id, (t) => ({ ...t, mute: true })),
        audio = muted.tracks.filter((t) => t.kind === "audio"),
        row = audio.findIndex((t) => t.id === track.id);
      return {
        ...muted,
        sounds: [...muted.sounds, sound],
        tracks: [
          ...audio.toSpliced(row < 0 ? audio.length : row + 1, 0, copy),
          ...muted.tracks.filter((t) => t.kind === "bus"),
        ],
      };
    },
    { track: copy.id },
  );
};

/* ---------- the list of sounds ---------- */

export const openSound = (id: Id) => {
  if (get().open !== id) set({ waveSel: { from: 0, to: 0 }, waveCursor: 0, band: null });
  const fit = get().open !== id;
  set({ open: id, view: "wave" });
  if (fit) requestAnimationFrame(() => zoomToFit("wave"));
};
export const renameSound = (id: Id, name: string) => {
  const to = name.trim();
  if (to)
    edit("Rename sound", (p) => ({
      ...p,
      sounds: p.sounds.map((s) => (s.id === id && s.name !== to ? { ...s, name: to } : s)),
    }));
};
export const removeSound = (id: Id) =>
  edit("Remove sound", (p) => ({
    ...p,
    sounds: p.sounds.filter((s) => s.id !== id),
    tracks: p.tracks.map((t) =>
      t.clips.some((c) => c.sound === id)
        ? { ...t, clips: t.clips.filter((c) => c.sound !== id) }
        : t,
    ),
  }));
export const placeOpenSound = () => {
  const { project, open: id, mixCursor } = get(),
    sound = soundById(project, id);
  if (!sound) return;
  edit(
    "Add to timeline",
    (p) => putOnTracks(p, [{ sound, markers: [] }], { track: null, at: mixCursor }),
    { view: "timeline" },
  );
};

/** A short made-up piece that shows what the app does. */
export const loadExample = async () => {
  if (!(await confirmDiscard())) return;
  const project = await runBusy("Making the example", async () =>
    (await import("./example")).makeExample(),
  );
  if (!project) return;
  stop();
  loadProject(project, "Evening walk", null);
  requestAnimationFrame(() => zoomToFit("mix"));
};

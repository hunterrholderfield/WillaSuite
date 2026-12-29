/** Every edit of the session: tracks, clips, markers, effects and automation. Each call is one undo step. */
import { effectById } from "../dsp/effects";
import { defaults, type ParamSpec } from "../dsp/types";
import { readSound, slicePieces, soundFrom } from "../model/audio";
import {
  type Clip,
  clamp,
  dbToGain,
  type Effect,
  type Fade,
  fadeGain,
  type Id,
  laneValue,
  MAX_DB,
  type Marker,
  MIN_DB,
  newClip,
  newTrack,
  type Params,
  type Point,
  type Project,
  type Sound,
  soundById,
  type Track,
  trackById,
  uid,
} from "../model/types";
import { edit, get, mapClips, mapEffects, mapTrack, type Range, set, toast } from "./store";

type Owner = Id | "main";
const endOf = (c: Clip) => c.start + c.length;
const audioCount = (p: Project) => p.tracks.filter((t) => t.kind === "audio").length;
const insert = <T>(list: T[], index: number, item: T) => [
  ...list.slice(0, index),
  item,
  ...list.slice(index),
];
const shift = <T>(list: T[], from: number, to: number) =>
  insert(
    list.filter((_, i) => i !== from),
    to,
    list[from],
  );

/** Shortens fades that no longer fit. The fade-in goes first. */
const fitFades = (c: Clip): Clip => {
  const a = clamp(c.fadeIn.length, 0, c.length),
    b = clamp(c.fadeOut.length, 0, c.length - a);
  return a === c.fadeIn.length && b === c.fadeOut.length
    ? c
    : { ...c, fadeIn: { ...c.fadeIn, length: a }, fadeOut: { ...c.fadeOut, length: b } };
};
/** The part of a clip between two timeline positions. A fade stays only at an end that was not cut. */
const part = (c: Clip, from: number, to: number): Clip | null => {
  const a = Math.max(c.start, Math.round(from)),
    b = Math.min(endOf(c), Math.round(to));
  if (b <= a) return null;
  if (a === c.start && b === endOf(c)) return c;
  const none = (f: Fade): Fade => ({ ...f, length: 0 });
  return fitFades({
    ...c,
    id: a === c.start ? c.id : uid(),
    start: a,
    offset: c.offset + a - c.start,
    length: b - a,
    fadeIn: a === c.start ? c.fadeIn : none(c.fadeIn),
    fadeOut: b === endOf(c) ? c.fadeOut : none(c.fadeOut),
  });
};

/* ---------- tracks ---------- */

/** Goes below the selected audio track, or below all of them, and becomes the selected track. */
export const addTrack = (name?: string): Id => {
  const { project, track } = get(),
    count = audioCount(project),
    at = project.tracks.findIndex((t) => t.id === track && t.kind === "audio"),
    made = newTrack("audio", name ?? freeName(project, "Track"), project.tracks.length);
  edit("Add track", (p) => ({ ...p, tracks: insert(p.tracks, at < 0 ? count : at + 1, made) }), {
    track: made.id,
  });
  return made.id;
};
export const addBus = (): Id => {
  const { project } = get(),
    made = newTrack("bus", freeName(project, "Bus"), project.tracks.length);
  edit("Add bus", (p) => ({ ...p, tracks: [...p.tracks, made] }), { track: made.id });
  return made.id;
};
const freeName = (p: Project, word: string) => {
  const used = new Set(p.tracks.map((t) => t.name));
  let n = 1;
  while (used.has(`${word} ${n}`)) n++;
  return `${word} ${n}`;
};

/** What was routed to a removed bus goes to the main output. */
export const removeTrack = (id: Id) =>
  edit("Remove track", (p) => {
    if (!trackById(p, id)) return p;
    return {
      ...p,
      tracks: p.tracks
        .filter((t) => t.id !== id)
        .map((t) =>
          t.output === id || t.sends.some((s) => s.bus === id)
            ? {
                ...t,
                output: t.output === id ? null : t.output,
                sends: t.sends.filter((s) => s.bus !== id),
              }
            : t,
        ),
    };
  });

/** Copies of effects need their own ids, and lanes that follow them. */
const freshEffects = (effects: Effect[]) => {
  const ids = new Map(effects.map((e) => [e.id, uid()]));
  return { ids, effects: effects.map((e) => ({ ...e, id: ids.get(e.id) as Id })) };
};
export const duplicateTrack = (id: Id): Id | null => {
  const from = trackById(get().project, id);
  if (!from) return null;
  const { ids, effects } = freshEffects(from.effects),
    copy: Track = {
      ...from,
      id: uid(),
      name: `${from.name} copy`,
      armed: false,
      effects,
      lanes: from.lanes.map((l) => {
        const [head, param] = l.target.split("/");
        return param ? { ...l, target: `${ids.get(head)}/${param}` } : l;
      }),
      clips: from.clips.map((c) => ({ ...c, id: uid() })),
    };
  edit(
    "Duplicate track",
    (p) => ({
      ...p,
      tracks: insert(p.tracks, p.tracks.findIndex((t) => t.id === id) + 1, copy),
    }),
    { track: copy.id },
  );
  return copy.id;
};

/** `index` is the place in the list afterwards. Audio tracks stay above buses. */
export const moveTrack = (id: Id, index: number) =>
  edit("Move track", (p) => {
    const from = p.tracks.findIndex((t) => t.id === id);
    if (from < 0) return p;
    const audio = audioCount(p),
      to =
        p.tracks[from].kind === "audio"
          ? clamp(index, 0, audio - 1)
          : clamp(index, audio, p.tracks.length - 1);
    return to === from ? p : { ...p, tracks: shift(p.tracks, from, to) };
  });

const TRACK_LABELS: Partial<Record<keyof Track, string>> = {
  name: "Rename track",
  color: "Change track color",
  volume: "Change volume",
  pan: "Change pan",
  mute: "Mute",
  solo: "Solo",
  armed: "Arm track",
  input: "Change input",
  output: "Change output",
};
const same = <T extends object>(a: T, patch: Partial<T>) =>
  (Object.keys(patch) as (keyof T)[]).every((k) => a[k] === patch[k]);
export const setTrack = (id: Id, patch: Partial<Omit<Track, "id" | "kind">>) =>
  edit(TRACK_LABELS[Object.keys(patch)[0] as keyof Track] ?? "Change track", (p) => {
    const t = trackById(p, id);
    return !t || same(t, patch) ? p : mapTrack(p, id, (x) => ({ ...x, ...patch }));
  });
export const setMasterVolume = (volume: number) =>
  edit("Change volume", (p) =>
    p.master.volume === volume ? p : { ...p, master: { ...p.master, volume } },
  );
/** Adds a send or changes its level. Null removes it. */
export const setSend = (id: Id, bus: Id, level: number | null) =>
  edit(level === null ? "Remove send" : "Change send", (p) =>
    mapTrack(p, id, (t) => {
      const rest = t.sends.filter((s) => s.bus !== bus);
      if (level === null) return { ...t, sends: rest };
      return t.sends.length === rest.length
        ? { ...t, sends: [...rest, { bus, level }] }
        : { ...t, sends: t.sends.map((s) => (s.bus === bus ? { bus, level } : s)) };
    }),
  );
export const setTempo = (tempo: Partial<Project["tempo"]>) =>
  edit("Change tempo", (p) =>
    same(p.tempo, tempo) ? p : { ...p, tempo: { ...p.tempo, ...tempo } },
  );

/* ---------- clips ---------- */

/** Puts a sound on an audio track, or on a new one. Returns the clip's id. */
export const placeSound = (soundId: Id, trackId: Id | null, at: number): Id | null => {
  const { project } = get(),
    sound = soundById(project, soundId);
  if (!sound?.length) return null;
  const clip = newClip(sound, at),
    known = trackById(project, trackId),
    made =
      known?.kind === "audio"
        ? null
        : { ...newTrack("audio", sound.name, project.tracks.length), clips: [clip] };
  edit(
    "Add clip",
    (p) =>
      made
        ? { ...p, tracks: insert(p.tracks, audioCount(p), made) }
        : mapTrack(p, trackId as Id, (t) => ({ ...t, clips: [...t.clips, clip] })),
    { clips: [clip.id], track: made?.id ?? trackId },
  );
  return clip.id;
};

/** Moves clips together. They stop as a group at zero and at the first and last audio track. */
const moved = (p: Project, ids: Id[], samples: number, rows: number): Project => {
  const picked = new Set(ids),
    hits = p.tracks.flatMap((t, row) =>
      t.clips.filter((c) => picked.has(c.id)).map((clip) => ({ clip, row })),
    );
  if (!hits.length) return p;
  const by = Math.max(Math.round(samples), -Math.min(...hits.map((h) => h.clip.start))),
    lowest = Math.min(...hits.map((h) => h.row)),
    highest = Math.max(...hits.map((h) => h.row)),
    down = clamp(rows, -lowest, audioCount(p) - 1 - highest);
  if (!by && !down) return p;
  if (!down) return mapClips(p, ids, (c) => ({ ...c, start: c.start + by }));
  return {
    ...p,
    tracks: p.tracks.map((t, row) => {
      const stay = t.clips.filter((c) => !picked.has(c.id)),
        come = hits.filter((h) => h.row + down === row);
      return come.length || stay.length < t.clips.length
        ? {
            ...t,
            clips: [...stay, ...come.map((h) => ({ ...h.clip, start: h.clip.start + by }))],
          }
        : t;
    }),
  };
};
export const moveClips = (ids: Id[], samples: number, rows = 0) =>
  edit("Move clips", (p) => moved(p, ids, samples, rows));
export const nudge = (samples: number) =>
  edit("Nudge clips", (p) => moved(p, get().clips, samples, 0));

/** Copies clips onto the same spot, for a drag that leaves the originals behind. Returns the new ids. */
export const copyInPlace = (ids: Id[]): Id[] => {
  const made: Id[] = [];
  edit("Copy clips", (p) => ({
    ...p,
    tracks: p.tracks.map((t) => {
      const copies = t.clips.filter((c) => ids.includes(c.id)).map((c) => ({ ...c, id: uid() }));
      made.push(...copies.map((c) => c.id));
      return copies.length ? { ...t, clips: [...t.clips, ...copies] } : t;
    }),
  }));
  set({ clips: made });
  return made;
};

const soundLength = (p: Project, c: Clip) => soundById(p, c.sound)?.length ?? c.offset + c.length;
/** Moves one end of a clip, as far as its sound reaches. */
export const trimClip = (id: Id, side: "start" | "end", at: number) =>
  edit("Trim clip", (p) =>
    mapClips(p, [id], (c) => {
      if (side === "end") {
        const end = clamp(Math.round(at), c.start + 1, c.start + soundLength(p, c) - c.offset);
        return fitFades({ ...c, length: end - c.start });
      }
      const start = clamp(Math.round(at), Math.max(0, c.start - c.offset), endOf(c) - 1),
        by = start - c.start;
      return fitFades({ ...c, start, offset: c.offset + by, length: c.length - by });
    }),
  );
/** Moves the sound inside a clip and leaves the clip where it is. */
export const slipClip = (id: Id, samples: number) =>
  edit("Slip clip", (p) =>
    mapClips(p, [id], (c) => ({
      ...c,
      offset: clamp(c.offset - Math.round(samples), 0, soundLength(p, c) - c.length),
    })),
  );

/** Splits the selected clips at a position, or everything there on the selected track. */
export const splitClips = (at: number = get().mixCursor) => {
  const { project, clips, track } = get(),
    x = Math.round(at),
    under = (t: Track) => t.clips.filter((c) => c.start < x && endOf(c) > x).map((c) => c.id),
    chosen = project.tracks.flatMap(under).filter((id) => clips.includes(id)),
    ids = chosen.length ? chosen : under(trackById(project, track) ?? newTrack("audio", "", 0));
  if (!ids.length) return toast("Put the cursor inside a clip to split it.");
  const right: Id[] = [];
  edit("Split clips", (p) => ({
    ...p,
    tracks: p.tracks.map((t) =>
      t.clips.some((c) => ids.includes(c.id))
        ? {
            ...t,
            clips: t.clips.flatMap((c) => {
              if (!ids.includes(c.id)) return [c];
              const both = [part(c, c.start, x), part(c, x, endOf(c))] as [Clip, Clip];
              right.push(both[1].id);
              return both;
            }),
          }
        : t,
    ),
  }));
  if (chosen.length) set({ clips: [...clips, ...right] });
};

/** With `ripple`, later clips on the same tracks move up to fill the space. */
export const deleteClips = (ripple = false) => {
  const ids = new Set(get().clips);
  if (!ids.size) return;
  edit(ripple ? "Delete clips and close gaps" : "Delete clips", (p) => ({
    ...p,
    tracks: p.tracks.map((t) => {
      const gone = t.clips.filter((c) => ids.has(c.id)).sort((a, b) => a.start - b.start);
      if (!gone.length) return t;
      const left = t.clips.filter((c) => !ids.has(c.id));
      if (!ripple) return { ...t, clips: left };
      /** How much of the timeline before `at` was covered by deleted clips. */
      const freed = (at: number) => {
        let sum = 0,
          done = 0;
        for (const c of gone) {
          const from = Math.max(done, c.start),
            to = Math.min(at, endOf(c));
          if (to > from) sum += to - from;
          done = Math.max(done, endOf(c));
        }
        return sum;
      };
      return { ...t, clips: left.map((c) => ({ ...c, start: c.start - freed(c.start) })) };
    }),
  }));
};

/** Copies the selected clips, or without any the parts of all clips inside the selected time. */
export const copyClips = (): boolean => {
  const { project, clips, mixSel } = get(),
    rows = project.tracks.flatMap((t, row) =>
      t.clips.flatMap((c) => {
        const clip = clips.length
          ? clips.includes(c.id)
            ? c
            : null
          : part(c, mixSel.from, mixSel.to);
        return clip ? [{ row, clip }] : [];
      }),
    );
  if (!rows.length) {
    toast("Select clips to copy first.");
    return false;
  }
  const first = Math.min(...rows.map((r) => r.row)),
    start = Math.min(...rows.map((r) => r.clip.start));
  set({
    clipboard: {
      kind: "clips",
      clips: rows.map((r) => ({
        row: r.row - first,
        clip: { ...r.clip, start: r.clip.start - start },
      })),
    },
  });
  return true;
};
export const cutClips = () => {
  const picked = get().clips.length > 0;
  if (!copyClips()) return;
  if (picked) deleteClips();
  else deleteRange();
};

/** Pastes from the selected track down, on new tracks where there are none. The cursor goes to the end. */
export const pasteClips = (at: number = get().mixCursor) => {
  const { clipboard: held, project, track } = get();
  if (!held) return toast("Copy or cut something first.");
  let sound: Sound | null = null,
    items: { row: number; clip: Clip }[];
  if (held.kind === "audio") {
    const length = held.pieces.reduce((n, x) => n + x.length, 0);
    sound = {
      id: uid(),
      name: "Pasted sound",
      channels: held.channels,
      length,
      pieces: slicePieces(held.pieces, 0, length),
    };
    items = length ? [{ row: 0, clip: newClip(sound, 0) }] : [];
  } else items = held.clips.filter((x) => soundById(project, x.clip.sound));
  if (!items.length) return;
  const audio = audioCount(project),
    chosen = project.tracks.findIndex((t) => t.id === track && t.kind === "audio"),
    first = Math.max(0, chosen),
    to = Math.max(0, Math.round(at)),
    fresh = items.map((x) => ({
      row: x.row + first,
      clip: { ...x.clip, id: uid(), start: x.clip.start + to },
    })),
    extra = Math.max(0, Math.max(...fresh.map((x) => x.row)) + 1 - audio);
  edit(
    "Paste",
    (p) => {
      let tracks = p.tracks;
      for (let i = 0; i < extra; i++)
        tracks = insert(
          tracks,
          audio + i,
          newTrack("audio", freeName({ ...p, tracks }, "Track"), tracks.length),
        );
      return {
        ...p,
        sounds: sound ? [...p.sounds, sound] : p.sounds,
        tracks: tracks.map((t, row) => {
          const come = fresh.filter((x) => x.row === row).map((x) => x.clip);
          return come.length ? { ...t, clips: [...t.clips, ...come] } : t;
        }),
      };
    },
    {
      clips: fresh.map((x) => x.clip.id),
      mixCursor: Math.max(...fresh.map((x) => endOf(x.clip))),
    },
  );
};
/** Repeats the selected clips right after themselves. */
export const duplicateClips = () => {
  const { project, clips: ids } = get(),
    all = project.tracks.flatMap((t) => t.clips.filter((c) => ids.includes(c.id)));
  if (!all.length) return toast("Select clips to duplicate first.");
  const by = Math.max(...all.map(endOf)) - Math.min(...all.map((c) => c.start)),
    made: Id[] = [];
  edit("Duplicate clips", (p) => ({
    ...p,
    tracks: p.tracks.map((t) => {
      const copies = t.clips
        .filter((c) => ids.includes(c.id))
        .map((c) => ({ ...c, id: uid(), start: c.start + by }));
      made.push(...copies.map((c) => c.id));
      return copies.length ? { ...t, clips: [...t.clips, ...copies] } : t;
    }),
  }));
  set({ clips: made });
};

/** Changes the selected clips. Lengths stay inside the sound and fades inside the clip. */
export const setClip = (patch: Partial<Omit<Clip, "id" | "sound">>, ids: Id[] = get().clips) =>
  edit("Change clip", (p) =>
    p.tracks.some((t) => t.clips.some((c) => ids.includes(c.id) && !same(c, patch)))
      ? mapClips(p, ids, (c) => {
          const next = { ...c, ...patch },
            total = soundLength(p, c),
            offset = clamp(Math.round(next.offset), 0, total - 1),
            whole: Clip = {
              ...next,
              offset,
              start: Math.max(0, Math.round(next.start)),
              length: clamp(Math.round(next.length), 1, total - offset),
            };
          // The fade being changed gives way, not the other one.
          if (patch.fadeIn)
            whole.fadeIn = {
              ...patch.fadeIn,
              length: clamp(
                Math.round(patch.fadeIn.length),
                0,
                Math.max(0, whole.length - whole.fadeOut.length),
              ),
            };
          return fitFades(whole);
        })
      : p,
  );

/** Pairs of neighbours that overlap without one hiding inside the other. */
const overlaps = (t: Track) => {
  const row = [...t.clips].sort((a, b) => a.start - b.start),
    out: { a: Clip; b: Clip; length: number }[] = [];
  for (let i = 1; i < row.length; i++) {
    const a = row[i - 1],
      b = row[i];
    if (endOf(a) > b.start && endOf(b) > endOf(a) && b.start > a.start)
      out.push({ a, b, length: endOf(a) - b.start });
  }
  return out;
};
const crossfaded = (p: Project, ids: Id[]): Project => {
  let changed = false;
  const tracks = p.tracks.map((t) => {
    const fades = new Map<Id, Partial<Clip>>();
    for (const { a, b, length } of overlaps(t)) {
      if (!ids.includes(a.id) && !ids.includes(b.id)) continue;
      fades.set(a.id, { ...fades.get(a.id), fadeOut: { length, shape: "equal" } });
      fades.set(b.id, { fadeIn: { length, shape: "equal" } });
    }
    if (!fades.size) return t;
    changed = true;
    return {
      ...t,
      clips: t.clips.map((c) => {
        const f = fades.get(c.id);
        if (!f) return c;
        // An older fade at the other end makes room.
        const inside =
          f.fadeIn?.length ?? Math.min(c.fadeIn.length, c.length - (f.fadeOut?.length ?? 0));
        return fitFades({ ...c, ...f, fadeIn: { ...(f.fadeIn ?? c.fadeIn), length: inside } });
      }),
    };
  });
  return changed ? { ...p, tracks } : p;
};
/** Gives overlapping neighbours matching fades. */
export const crossfade = (ids: Id[] = get().clips) => {
  const before = get().project;
  edit("Crossfade", (p) => crossfaded(p, ids));
  if (get().project === before) toast("Move two clips so that they overlap, then select them.");
};
/** Ends a drag of clips: new overlaps get crossfades, and fades of overlaps that are gone go too. */
export const settleClips = (ids: Id[]) => {
  const before = get().gesture;
  edit("Move clips", (p) => {
    const now = new Set(p.tracks.flatMap((t) => overlaps(t).map(({ a, b }) => `${a.id} ${b.id}`))),
      out = new Set<Id>(),
      into = new Set<Id>();
    for (const t of before?.tracks ?? [])
      for (const { a, b, length } of overlaps(t))
        if (
          (ids.includes(a.id) || ids.includes(b.id)) &&
          a.fadeOut.length === length &&
          b.fadeIn.length === length &&
          !now.has(`${a.id} ${b.id}`)
        ) {
          out.add(a.id);
          into.add(b.id);
        }
    const cleared =
      out.size > 0
        ? mapClips(p, [...out, ...into], (c) => ({
            ...c,
            fadeIn: into.has(c.id) ? { ...c.fadeIn, length: 0 } : c.fadeIn,
            fadeOut: out.has(c.id) ? { ...c.fadeOut, length: 0 } : c.fadeOut,
          }))
        : p;
    return crossfaded(cleared, ids);
  });
};

/** What a row of clips sounds like by itself, with gains and fades. */
const render = (p: Project, clips: Clip[], from: number, to: number): Float32Array[] => {
  const stereo = clips.some((c) => soundById(p, c.sound)?.channels === 2),
    out = Array.from({ length: stereo ? 2 : 1 }, () => new Float32Array(to - from)),
    block = 1 << 18;
  for (const c of clips) {
    const sound = soundById(p, c.sound);
    if (!sound || c.muted) continue;
    const gain = dbToGain(c.gain);
    for (let done = 0; done < c.length; done += block) {
      const n = Math.min(block, c.length - done),
        data = readSound(sound, c.offset + done, c.offset + done + n);
      for (let i = 0; i < n; i++) {
        const t = done + i,
          left = c.length - t;
        let g = gain;
        if (t < c.fadeIn.length) g *= fadeGain(c.fadeIn.shape, t / c.fadeIn.length);
        if (left < c.fadeOut.length) g *= fadeGain(c.fadeOut.shape, left / c.fadeOut.length);
        const at = c.start - from + t;
        for (let ch = 0; ch < out.length; ch++) out[ch][at] += (data[ch] ?? data[0])[i] * g;
      }
    }
  }
  return out;
};
/** Turns the selected clips of each track into one clip with a new sound. */
export const joinClips = () => {
  const { clips: ids, project } = get(),
    groups = project.tracks
      .map((t) => ({ track: t.id, clips: t.clips.filter((c) => ids.includes(c.id)) }))
      .filter((g) => g.clips.length > 1);
  if (!groups.length) return toast("Select two or more clips on one track to join them.");
  const made = new Map(
    groups.map((g) => {
      const first = g.clips.reduce((a, b) => (b.start < a.start ? b : a)),
        to = Math.max(...g.clips.map(endOf)),
        sound = soundFrom(`${first.name} joined`, render(project, g.clips, first.start, to));
      return [g.track, { sound, clip: newClip(sound, first.start), gone: g.clips }];
    }),
  );
  edit("Join clips", (p) => ({
    ...p,
    sounds: [...p.sounds, ...[...made.values()].map((m) => m.sound)],
    tracks: p.tracks.map((t) => {
      const m = made.get(t.id);
      return m ? { ...t, clips: [...t.clips.filter((c) => !m.gone.includes(c)), m.clip] } : t;
    }),
  }));
  set({ clips: [...made.values()].map((m) => m.clip.id) });
};

/** Removes a stretch of time from every track. With `ripple`, everything after it moves up. */
export const deleteRange = (ripple = false, range: Range = get().mixSel) => {
  const from = Math.round(range.from),
    to = Math.round(range.to),
    gap = to - from;
  if (gap <= 0) return toast("Drag over the timeline to select some time first.");
  const move = (at: number) => (at <= from ? at : at < to ? from : at - gap);
  edit(
    ripple ? "Delete time" : "Clear time",
    (p) => ({
      ...p,
      tracks: p.tracks.map((t) => ({
        ...t,
        clips: t.clips.flatMap((c) =>
          [part(c, 0, from), part(c, to, Infinity)]
            .filter((x) => x !== null)
            .map((x) => (ripple && x.start >= to ? { ...x, start: x.start - gap } : x)),
        ),
        lanes: ripple
          ? t.lanes.map((l) => ({ ...l, points: cutPoints(l.points, from, to) }))
          : t.lanes,
      })),
      markers: ripple
        ? p.markers.filter((m) => m.at < from || m.at >= to).map((m) => ({ ...m, at: move(m.at) }))
        : p.markers,
    }),
    ripple ? { mixSel: { from, to: from }, mixCursor: from } : {},
  );
};
/** Closes a gap in a lane, so that both sides keep the values they had. */
const cutPoints = (points: Point[], from: number, to: number): Point[] => {
  if (!points.some((x) => x.at >= from)) return points;
  const a = laneValue(points, from),
    b = laneValue(points, to);
  return [
    ...points.filter((x) => x.at < from),
    { at: from, value: a },
    ...(a === b ? [] : [{ at: from + 1, value: b }]),
    ...points.filter((x) => x.at > to + 1).map((x) => ({ ...x, at: x.at - to + from })),
  ];
};

/* ---------- markers ---------- */

const sorted = (markers: Marker[]) => [...markers].sort((a, b) => a.at - b.at);
export const addMarker = (at: number = get().mixCursor, name?: string): Id => {
  const id = uid();
  edit("Add marker", (p) => ({
    ...p,
    markers: sorted([
      ...p.markers,
      { id, at: Math.max(0, Math.round(at)), name: name ?? `Marker ${p.markers.length + 1}` },
    ]),
  }));
  return id;
};
const setMarker = (label: string, id: Id, patch: Partial<Marker>) =>
  edit(label, (p) => ({
    ...p,
    markers: sorted(p.markers.map((m) => (m.id === id ? { ...m, ...patch } : m))),
  }));
export const moveMarker = (id: Id, at: number) =>
  setMarker("Move marker", id, { at: Math.max(0, Math.round(at)) });
export const renameMarker = (id: Id, name: string) => setMarker("Rename marker", id, { name });
export const removeMarker = (id: Id) =>
  edit("Remove marker", (p) => ({ ...p, markers: p.markers.filter((m) => m.id !== id) }));

/* ---------- effects ---------- */

const effectsOf = (p: Project, owner: Owner) =>
  owner === "main" ? p.master.effects : (trackById(p, owner)?.effects ?? []);
export const addEffect = (owner: Owner, type: string): Id | null => {
  const def = effectById(type);
  if (!def) return null;
  const id = uid();
  edit(`Add ${def.name}`, (p) =>
    mapEffects(p, owner, (list) => [...list, { id, type, on: true, params: defaults(def.params) }]),
  );
  return id;
};
export const removeEffect = (owner: Owner, id: Id) =>
  edit("Remove effect", (p) => mapEffects(p, owner, (list) => list.filter((e) => e.id !== id)));
/** `index` is the place in the list afterwards. */
export const moveEffect = (owner: Owner, id: Id, index: number) =>
  edit("Move effect", (p) => {
    const list = effectsOf(p, owner),
      from = list.findIndex((e) => e.id === id),
      to = clamp(index, 0, list.length - 1);
    return from < 0 || from === to ? p : mapEffects(p, owner, () => shift(list, from, to));
  });
export const setEffectParams = (owner: Owner, id: Id, params: Params) =>
  edit("Change effect", (p) =>
    mapEffects(p, owner, (list) =>
      list.map((e) => (e.id === id ? { ...e, params: { ...e.params, ...params } } : e)),
    ),
  );
export const setEffectParam = (owner: Owner, id: Id, param: string, value: number) =>
  setEffectParams(owner, id, { [param]: value });
export const toggleEffect = (owner: Owner, id: Id) =>
  edit("Turn effect on or off", (p) =>
    mapEffects(p, owner, (list) => list.map((e) => (e.id === id ? { ...e, on: !e.on } : e))),
  );
/** Adds copies of all effects of one track after those of another. */
export const copyChain = (from: Owner, to: Owner) => {
  const { effects } = freshEffects(effectsOf(get().project, from));
  if (effects.length)
    edit("Copy effects", (p) => mapEffects(p, to, (list) => [...list, ...effects]));
};

/* ---------- automation ---------- */

export interface LaneTarget {
  target: string;
  /** "Volume", or for an effect "Equalizer: Low cut". */
  label: string;
  spec: ParamSpec;
  /** The fixed value, used while the lane has no points. */
  value: number;
}
const VOLUME: ParamSpec = {
  id: "volume",
  label: "Volume",
  min: MIN_DB,
  max: MAX_DB,
  default: 0,
  step: 0.1,
  unit: "dB",
};
const PAN: ParamSpec = { id: "pan", label: "Pan", min: -1, max: 1, default: 0, step: 0.01 };
/** Everything on a track that can be automated. */
export const laneTargets = (track: Track): LaneTarget[] => [
  { target: "volume", label: "Volume", spec: VOLUME, value: track.volume },
  { target: "pan", label: "Pan", spec: PAN, value: track.pan },
  ...track.effects.flatMap((e, i) => {
    const def = effectById(e.type),
      twin = track.effects.findIndex((x) => x.type === e.type) !== i;
    return (def?.params ?? []).map((spec) => ({
      target: `${e.id}/${spec.id}`,
      label: `${def?.name}${twin ? ` (${i + 1})` : ""}: ${spec.label}`,
      spec,
      value: e.params[spec.id] ?? spec.default,
    }));
  }),
];
export const lanePoints = (track: Track, target: string): Point[] =>
  track.lanes.find((l) => l.target === target)?.points ?? [];

const setPoints = (label: string, id: Id, target: string, fn: (points: Point[]) => Point[]) =>
  edit(label, (p) =>
    mapTrack(p, id, (t) => {
      const points = fn(lanePoints(t, target)),
        rest = t.lanes.filter((l) => l.target !== target);
      return { ...t, lanes: points.length ? [...rest, { target, points }] : rest };
    }),
  );
/** Adds a point, or moves the one that is at `was`. Only one point can be at a position. */
export const setPoint = (id: Id, target: string, point: Point, was?: number) => {
  const at = Math.max(0, Math.round(point.at));
  setPoints(was === undefined ? "Add automation point" : "Move automation point", id, target, (l) =>
    [...l.filter((x) => x.at !== was && x.at !== at), { at, value: point.value }].sort(
      (a, b) => a.at - b.at,
    ),
  );
};
export const removePoint = (id: Id, target: string, at: number) =>
  setPoints("Remove automation point", id, target, (l) => l.filter((x) => x.at !== at));
export const clearLane = (id: Id, target: string) =>
  setPoints("Clear automation", id, target, () => []);

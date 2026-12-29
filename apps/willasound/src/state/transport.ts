/** Playing, stopping and recording, in whichever view is showing. */
import { createPlayer } from "../engine/player";
import { startRecording } from "../engine/record";
import type { Player, Recording } from "../engine/types";
import { soundFrom } from "../model/audio";
import {
  type Effect,
  type Id,
  newClip,
  newTrack,
  type Project,
  projectLength,
  soundById,
} from "../model/types";
import { edit, get, type Range, set, toast, useStore } from "./store";

let player: Player | null = null;
/** Made on first use, because browsers only allow sound after a click. */
export const getPlayer = (): Player => {
  if (!player) {
    player = createPlayer();
    player.onEnd = () => set({ transport: "stopped" });
  }
  return player;
};

/** Which view started playback, so the other one does not show a moving line. */
let source: "wave" | "mix" = "mix";
/** Effects being tried out on the open sound, before they are applied. */
let trial: Effect[] = [];
export const setTrial = (effects: Effect[]) => {
  trial = effects;
  reload();
};

/** A session that plays one sound by itself. */
export const soloSound = (p: Project, sound: Id, effects: Effect[] = []): Project => {
  const s = soundById(p, sound);
  return {
    ...p,
    tracks: s
      ? [{ ...newTrack("audio", "", 0), id: "preview", effects, clips: [newClip(s, 0)] }]
      : [],
    master: { volume: 0, effects: [] },
    markers: [],
  };
};

const isWave = () => get().view === "wave" && !!get().open;
const current = (): Project => {
  const { project, open } = get();
  return source === "wave" && open ? soloSound(project, open, trial) : project;
};
const reload = () => {
  if (player && get().transport !== "stopped") player.load(current());
};
useStore.subscribe((s, old) => {
  if (s.project !== old.project) reload();
  if (s.transport === "playing" && (s.loop !== old.loop || selOf(s) !== selOf(old)))
    player?.setLoop(loopRange());
  // Changing to another view or sound ends playback of the one that was showing.
  if (
    s.transport === "playing" &&
    source === "wave" &&
    (s.open !== old.open || (s.view !== "wave" && old.view === "wave"))
  )
    stop();
});
const selOf = (s: { waveSel: Range; mixSel: Range }) => (source === "wave" ? s.waveSel : s.mixSel);

export const endOf = (): number => {
  const { project, open } = get();
  return isWave() ? (soundById(project, open)?.length ?? 0) : projectLength(project);
};
const loopRange = (): [number, number] | null => {
  const s = get(),
    sel = selOf(s);
  if (!s.loop) return null;
  if (sel.to > sel.from) return [sel.from, sel.to];
  const end = endOf();
  return end > 0 ? [0, end] : null;
};

/** The playback position, or the cursor while stopped. `where` is the view asking. */
export const position = (where: "wave" | "mix"): number => {
  const s = get();
  if (s.transport !== "stopped" && source === where && player?.playing) return player.position();
  if (s.transport === "recording" && source === where && recording)
    return recordStart + recording.length();
  return where === "wave" ? s.waveCursor : s.mixCursor;
};
/** Whether the line in this view is moving. */
export const isMoving = (where: "wave" | "mix") =>
  get().transport !== "stopped" && source === where;

/** Moves the cursor of the showing view, and playback with it. */
export const seek = (at: number) => {
  const s = get(),
    wave = isWave(),
    to = Math.max(0, Math.round(wave ? Math.min(at, endOf()) : at));
  set(wave ? { waveCursor: to } : { mixCursor: to });
  if (s.transport === "playing" && source === (wave ? "wave" : "mix"))
    void getPlayer().play(to, { loop: loopRange(), end: endOf() });
};

export const play = async () => {
  const s = get();
  if (s.transport !== "stopped") return;
  source = isWave() ? "wave" : "mix";
  const sel = selOf(s),
    end = endOf(),
    loop = loopRange(),
    chosen = sel.to > sel.from;
  let from = source === "wave" ? s.waveCursor : s.mixCursor;
  if (chosen && (from < sel.from || from >= sel.to)) from = sel.from;
  if (!chosen && from >= end) from = 0;
  if (end <= 0) return toast("There is nothing to play yet. Import a file or record something.");
  try {
    getPlayer().load(current());
    set({ transport: "playing" });
    await getPlayer().play(from, { loop, end: chosen && source === "wave" ? sel.to : end });
  } catch (e) {
    set({ transport: "stopped" });
    toast(`Playback could not start: ${e instanceof Error ? e.message : e}`, true);
  }
};

let recording: Recording | null = null;
let recordStart = 0;
/** How many samples were recorded before playback was first heard. They are cut off, so takes line up. */
let lead = 0;
let leadTimer = 0;
/**
 * Compares what has arrived with what is being heard. Samples arrive in lumps, so a single look can be
 * short by a whole lump; the highest of many is right.
 */
const watchLead = () => {
  let looks = 0;
  leadTimer = window.setInterval(() => {
    if (!recording || ++looks > 150) return clearInterval(leadTimer);
    if (!player?.playing) return;
    const heard = player.position() - recordStart;
    if (heard > 0) lead = Math.max(lead, Math.round(recording.length() - heard));
  }, 10);
};
/** The track that was armed only for this recording. */
let lent: Id | null = null;
export const getRecording = () => recording;
/** Where the current recording began. */
export const getRecordStart = () => recordStart - lead;

export const stop = () => {
  const s = get();
  if (s.transport === "recording") return void finishRecording();
  player?.stop();
  if (s.transport !== "stopped") set({ transport: "stopped" });
};
/** Stops and leaves the cursor where playback was. */
export const pause = () => {
  const s = get();
  if (s.transport === "playing") {
    const at = Math.round(getPlayer().position());
    stop();
    set(source === "wave" ? { waveCursor: at } : { mixCursor: at });
  } else stop();
};
export const togglePlay = () => (get().transport === "stopped" ? void play() : stop());

/** Records onto every armed track at the cursor while the rest plays. Without one, a new track is made. */
export const record = async () => {
  if (get().transport === "recording") return stop();
  if (get().transport === "playing") stop();
  if (get().view === "wave") set({ view: "timeline" });
  source = "mix";
  recordStart = get().mixCursor;
  lead = 0;
  try {
    recording = await startRecording({ device: get().device, rate: get().project.rate });
  } catch (e) {
    recording = null;
    return toast(`Recording could not start: ${e instanceof Error ? e.message : e}`, true);
  }
  lent = null;
  if (!get().project.tracks.some((t) => t.armed)) {
    const chosen = get().project.tracks.find((t) => t.id === get().track && t.kind === "audio");
    const target =
      chosen ??
      get().project.tracks.find((t) => t.kind === "audio" && !t.clips.length) ??
      newTrack("audio", `Track ${get().project.tracks.length + 1}`, get().project.tracks.length);
    lent = target.id;
    edit("Arm track", (p) => ({
      ...p,
      tracks: p.tracks.includes(target)
        ? p.tracks.map((t) => (t === target ? { ...t, armed: true } : t))
        : [{ ...target, armed: true }, ...p.tracks],
    }));
  }
  recording.onError = (message) => {
    toast(message, true);
    void finishRecording();
  };
  set({ transport: "recording" });
  try {
    // Without an end, playback goes on past the last clip for as long as the recording does.
    getPlayer().load(get().project);
    await getPlayer().play(recordStart);
    watchLead();
  } catch {
    /* Recording still works on a computer without sound output. */
  }
};

const finishRecording = async () => {
  const take = recording;
  if (!take) return;
  recording = null;
  clearInterval(leadTimer);
  const end = recordStart + Math.max(0, take.length() - lead);
  player?.stop();
  set({ transport: "stopped" });
  const input = await take.stop(),
    s = get(),
    skip = Math.min(
      lead + Math.max(0, Math.round((s.recordOffset / 1000) * s.project.rate)),
      input[0]?.length ?? 0,
    );
  if (!input[0] || input[0].length - skip < 1)
    return toast("Nothing was recorded. Check the input device in Settings.", true);
  const ids: Id[] = [];
  edit(
    "Record",
    (p) => {
      const sounds = [...p.sounds];
      const tracks = p.tracks.map((t) => {
        if (!t.armed || t.kind !== "audio") return t;
        const takes = sounds.filter((x) => x.name.startsWith(`${t.name} take`)).length,
          channels = t.input.map((c) => (input[c] ?? input[0]).slice(skip)),
          sound = soundFrom(`${t.name} take ${takes + 1}`, channels),
          clip = newClip(sound, recordStart);
        sounds.push(sound);
        ids.push(clip.id);
        return { ...t, armed: t.id !== lent, clips: [...t.clips, clip] };
      });
      return { ...p, sounds, tracks };
    },
    { mixCursor: end },
  );
  lent = null;
  set({ clips: ids });
};

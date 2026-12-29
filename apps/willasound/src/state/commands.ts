/** Every command, with its menu, its key and when it can be used. */
import { processes } from "../dsp/processes";
import type { ProcessGroup } from "../dsp/types";
import { projectLength, soundById } from "../model/types";
import { lengthOf, zoomAt, zoomToFit, zoomToRange } from "../ui/time/zoom";
import * as mix from "./mix";
import * as session from "./session";
import { get, redo, type State, set, undo } from "./store";
import { endOf, record, seek, togglePlay } from "./transport";
import * as wave from "./wave";

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

export interface Command {
  id: string;
  label: string | ((s: State) => string);
  /** Such as "mod+shift+s", where mod is Ctrl, or Command on a Mac. */
  key?: string;
  run(): void;
  enabled?(s: State): boolean;
  checked?(s: State): boolean;
}

const inWave = (s: State) => s.view === "wave" && !!s.open,
  inMix = (s: State) => !inWave(s),
  where = () => (inWave(get()) ? "wave" : "mix"),
  waveSel = (s: State) => inWave(s) && s.waveSel.to > s.waveSel.from,
  timeSel = (s: State) => s.mixSel.to > s.mixSel.from,
  clips = (s: State) => inMix(s) && s.clips.length > 0,
  hasSound = (s: State) => inWave(s) && !!soundById(s.project, s.open)?.length,
  onTrack = (s: State) => inMix(s) && !!s.track && s.track !== "main",
  idle = (s: State) => !s.busy && s.transport !== "recording";

const c = (
  id: string,
  label: Command["label"],
  key: string | undefined,
  run: () => void,
  enabled?: Command["enabled"],
  checked?: Command["checked"],
): Command => ({ id, label, key, run, enabled, checked });
const flag = (
  id: string,
  label: string,
  key: string | undefined,
  name: "loop" | "snap" | "follow" | "metronome" | "spectrum",
): Command =>
  c(
    id,
    label,
    key,
    () => set({ [name]: !get()[name] }),
    undefined,
    (s) => s[name],
  );

/** The next marker, or clip edge without markers, in a direction. */
const jump = (by: 1 | -1) => {
  const { project, mixCursor } = get(),
    ends = projectLength(project),
    spots = [0, ends, ...project.markers.map((m) => m.at)].sort((a, b) => a - b),
    to = by > 0 ? spots.find((x) => x > mixCursor) : spots.findLast((x) => x < mixCursor);
  if (to !== undefined) seek(to);
};

const processItems = (group: ProcessGroup): Command[] =>
  processes
    .filter((p) => p.group === group)
    .map((p) =>
      c(
        `process.${p.id}`,
        p.params.length || p.generates ? `${p.name}…` : p.name,
        undefined,
        () =>
          p.params.length || p.generates
            ? set({ dialog: { kind: "process", id: p.id } })
            : void wave.applyProcess(p.id, {}),
        (s) => (p.generates ? inWave(s) : hasSound(s)) && idle(s),
      ),
    );

/** The menus. "-" draws a line between groups. */
export const MENUS: { title: string; items: (Command | "-")[] }[] = [
  {
    title: "File",
    items: [
      c("new", "New session…", "mod+n", () => set({ dialog: "new" }), idle),
      c("open", "Open session…", "mod+o", () => void session.open(), idle),
      c("import", "Import audio…", "mod+i", () => void session.importFiles(), idle),
      "-",
      c("save", "Save", "mod+s", () => void session.save(), idle),
      c("saveAs", "Save as…", "mod+shift+s", () => void session.save(true), idle),
      c(
        "export",
        "Export…",
        "mod+e",
        () => set({ dialog: "export" }),
        (s) => idle(s) && (!!projectLength(s.project) || !!soundById(s.project, s.open)?.length),
      ),
      "-",
      c("example", "Open the example", undefined, () => void session.loadExample(), idle),
      c("settings", "Settings…", "mod+,", () => set({ dialog: "settings" })),
    ],
  },
  {
    title: "Edit",
    items: [
      c(
        "undo",
        (s) => (s.past.length ? `Undo ${lower(s.past.at(-1)?.label)}` : "Undo"),
        "mod+z",
        undo,
        (s) => s.past.length > 0 && idle(s),
      ),
      c(
        "redo",
        (s) => (s.future.length ? `Redo ${lower(s.future[0]?.label)}` : "Redo"),
        "mod+shift+z",
        redo,
        (s) => s.future.length > 0 && idle(s),
      ),
      "-",
      c(
        "cut",
        "Cut",
        "mod+x",
        () => (inWave(get()) ? wave.cutAudio() : mix.cutClips()),
        (s) => (waveSel(s) || clips(s)) && idle(s),
      ),
      c(
        "copy",
        "Copy",
        "mod+c",
        () => (inWave(get()) ? wave.copyAudio() : mix.copyClips()),
        (s) => waveSel(s) || clips(s),
      ),
      c(
        "paste",
        "Paste",
        "mod+v",
        () => (inWave(get()) ? wave.pasteAudio() : mix.pasteClips()),
        (s) => (inWave(s) ? s.clipboard?.kind === "audio" : !!s.clipboard) && idle(s),
      ),
      c(
        "pasteMix",
        "Paste on top",
        "mod+shift+v",
        wave.pasteMix,
        (s) => inWave(s) && s.clipboard?.kind === "audio" && idle(s),
      ),
      c("duplicate", "Repeat clips", "mod+d", mix.duplicateClips, (s) => clips(s) && idle(s)),
      c(
        "delete",
        "Delete",
        "delete",
        () => {
          const s = get();
          if (inWave(s)) wave.deleteAudio();
          else if (s.clips.length) mix.deleteClips();
          else mix.deleteRange();
        },
        (s) => (waveSel(s) || clips(s) || (inMix(s) && timeSel(s))) && idle(s),
      ),
      c(
        "ripple",
        "Delete and close the gap",
        "shift+delete",
        () => (get().clips.length ? mix.deleteClips(true) : mix.deleteRange(true)),
        (s) => (clips(s) || (inMix(s) && timeSel(s))) && idle(s),
      ),
      "-",
      c("crop", "Keep only the selection", "mod+t", wave.cropAudio, (s) => waveSel(s) && idle(s)),
      c("silence", "Silence", "mod+shift+x", wave.silenceAudio, (s) => waveSel(s) && idle(s)),
      "-",
      c("selectAll", "Select all", "mod+a", () => {
        const s = get();
        if (inWave(s)) wave.selectAll();
        else set({ clips: s.project.tracks.flatMap((t) => t.clips.map((x) => x.id)) });
      }),
      c("selectNone", "Select nothing", "mod+shift+a", () => {
        const { waveCursor: w, mixCursor: m } = get();
        set(
          inWave(get())
            ? { waveSel: { from: w, to: w }, band: null, waveChannels: [true, true] }
            : { clips: [], mixSel: { from: m, to: m } },
        );
      }),
    ],
  },
  {
    title: "Sound",
    items: [
      c("fadeIn", "Fade in", "shift+i", () => wave.fadeAudio("in", "smooth"), waveSel),
      c("fadeOut", "Fade out", "shift+o", () => wave.fadeAudio("out", "smooth"), waveSel),
      c(
        "learn",
        "Learn noise from the selection",
        "mod+shift+n",
        () => void wave.learnNoise(),
        (s) => waveSel(s) && idle(s),
      ),
      c(
        "heal",
        "Heal the selection",
        "mod+u",
        () => void wave.healBand(),
        (s) => waveSel(s) && idle(s),
      ),
      c(
        "insertSilence",
        "Insert a second of silence",
        undefined,
        () => wave.insertSilence(1),
        inWave,
      ),
      "-",
      c(
        "toMono",
        "Convert to mono",
        undefined,
        wave.toMono,
        (s) => hasSound(s) && soundById(s.project, s.open)?.channels === 2,
      ),
      c(
        "toStereo",
        "Convert to stereo",
        undefined,
        wave.toStereo,
        (s) => hasSound(s) && soundById(s.project, s.open)?.channels === 1,
      ),
      "-",
      c("extract", "Copy selection to a new sound", "mod+shift+c", wave.copyToNewSound, waveSel),
      c("place", "Add to the timeline", "mod+enter", session.placeOpenSound, hasSound),
    ],
  },
  {
    title: "Process",
    items: [
      ...processItems("Levels"),
      "-",
      ...processItems("Repair"),
      ...processItems("Cleanup"),
      "-",
      ...processItems("Time and pitch"),
      "-",
      ...processItems("Generate"),
    ],
  },
  {
    title: "Track",
    items: [
      c("addTrack", "Add track", "mod+shift+t", () => mix.addTrack()),
      c("addBus", "Add bus", "mod+shift+b", () => mix.addBus()),
      c(
        "copyTrack",
        "Duplicate track",
        undefined,
        () => mix.duplicateTrack(get().track ?? ""),
        onTrack,
      ),
      c("dropTrack", "Remove track", undefined, () => mix.removeTrack(get().track ?? ""), onTrack),
      c(
        "bounce",
        "Make a mixed copy",
        undefined,
        () => void session.bounceTrack(),
        (s) => onTrack(s) && idle(s) && projectLength(s.project) > 0,
      ),
      "-",
      c("split", "Split at the cursor", "s", () => mix.splitClips(), inMix),
      c(
        "joinClips",
        "Join clips",
        "mod+j",
        () => mix.joinClips(),
        (s) => inMix(s) && s.clips.length > 1,
      ),
      c("crossfade", "Crossfade overlapping clips", "x", () => mix.crossfade(), clips),
      c(
        "muteClips",
        "Mute clips",
        "shift+m",
        () => {
          const s = get(),
            on = s.project.tracks.some((t) =>
              t.clips.some((k) => s.clips.includes(k.id) && !k.muted),
            );
          mix.setClip({ muted: on });
        },
        clips,
      ),
      c(
        "editClip",
        "Edit the clip's sound",
        "enter",
        () => {
          const s = get(),
            clip = s.project.tracks.flatMap((t) => t.clips).find((k) => k.id === s.clips[0]);
          if (clip) session.openSound(clip.sound);
        },
        clips,
      ),
    ],
  },
  {
    title: "Play",
    items: [
      c("play", (s) => (s.transport === "stopped" ? "Play" : "Stop"), "space", togglePlay),
      c(
        "record",
        (s) => (s.transport === "recording" ? "Stop recording" : "Record"),
        "r",
        () => void record(),
        (s) => !s.busy,
      ),
      flag("loop", "Loop", "l", "loop"),
      flag("metronome", "Metronome", "k", "metronome"),
      flag("follow", "Follow the playhead", undefined, "follow"),
      "-",
      c("start", "Go to the start", "home", () => seek(0)),
      c("end", "Go to the end", "end", () => seek(endOf())),
      c("nextMarker", "Next marker", "mod+arrowright", () => jump(1), inMix),
      c("lastMarker", "Previous marker", "mod+arrowleft", () => jump(-1), inMix),
      c("marker", "Add marker", "m", () => mix.addMarker(), inMix),
    ],
  },
  {
    title: "View",
    items: [
      c(
        "timeline",
        "Timeline",
        "1",
        () => set({ view: "timeline" }),
        undefined,
        (s) => s.view === "timeline",
      ),
      c(
        "mixer",
        "Mixer",
        "2",
        () => set({ view: "mixer" }),
        undefined,
        (s) => s.view === "mixer",
      ),
      c(
        "wave",
        "Sound",
        "3",
        () => {
          const s = get(),
            id = s.open ?? s.project.sounds[0]?.id;
          if (id) session.openSound(id);
        },
        (s) => s.project.sounds.length > 0,
        (s) => s.view === "wave",
      ),
      "-",
      c(
        "spectrum",
        "Show frequencies",
        "f",
        () => set({ spectrum: !get().spectrum }),
        inWave,
        (s) => s.spectrum,
      ),
      flag("snap", "Snap to clips, markers and grid", "n", "snap"),
      "-",
      c("zoomIn", "Zoom in", "mod+=", () => zoomAt(where(), 1.6)),
      c("zoomOut", "Zoom out", "mod+-", () => zoomAt(where(), 1 / 1.6)),
      c(
        "zoomFit",
        "Show everything",
        "mod+0",
        () => zoomToFit(where()),
        () => lengthOf(where()) > 0,
      ),
      c(
        "zoomSel",
        "Zoom to the selection",
        "mod+2",
        () => {
          const { from, to } = where() === "wave" ? get().waveSel : get().mixSel;
          zoomToRange(where(), from, to);
        },
        (s) => (inWave(s) ? waveSel(s) : timeSel(s)),
      ),
      "-",
      c(
        "asTime",
        "Minutes and seconds",
        undefined,
        () => set({ timeFormat: "time" }),
        undefined,
        (s) => s.timeFormat === "time",
      ),
      c(
        "asBeats",
        "Bars and beats",
        undefined,
        () => set({ timeFormat: "beats" }),
        undefined,
        (s) => s.timeFormat === "beats",
      ),
      c(
        "asSamples",
        "Samples",
        undefined,
        () => set({ timeFormat: "samples" }),
        undefined,
        (s) => s.timeFormat === "samples",
      ),
    ],
  },
  {
    title: "Help",
    items: [
      c("shortcuts", "Keyboard shortcuts", "shift+?", () => set({ dialog: "shortcuts" })),
      c("about", "About WillaSound", undefined, () => set({ dialog: "about" })),
    ],
  },
];
/** Keys that act on the selected track. */
const EXTRA: Command[] = [
  c("muteTrack", "Mute the selected track", "mod+m", () => flip("mute"), onTrack),
  c("soloTrack", "Solo the selected track", "mod+shift+m", () => flip("solo"), onTrack),
  c("armTrack", "Arm the selected track", "mod+r", () => flip("armed"), onTrack),
];
const flip = (name: "mute" | "solo" | "armed") => {
  const t = get().project.tracks.find((x) => x.id === get().track);
  if (t && (name !== "armed" || t.kind === "audio")) mix.setTrack(t.id, { [name]: !t[name] });
};
const lower = (text = "") => text.charAt(0).toLowerCase() + text.slice(1);

export const COMMANDS: Command[] = [
  ...MENUS.flatMap((m) => m.items.filter((i): i is Command => i !== "-")),
  ...EXTRA,
];
export const canRun = (x: Command, s = get()) => !x.enabled || x.enabled(s);
export const run = (id: string) => {
  const x = COMMANDS.find((k) => k.id === id);
  if (x && canRun(x)) x.run();
};
export const labelOf = (x: Command, s = get()) =>
  typeof x.label === "string" ? x.label : x.label(s);

const CODES: Record<string, string> = { Minus: "-", Equal: "=", Comma: "," };
export const matchKey = (e: KeyboardEvent): Command | undefined => {
  if (isMac ? e.ctrlKey : e.metaKey) return;
  const mod = isMac ? e.metaKey : e.ctrlKey,
    prefix = `${mod ? "mod+" : ""}${e.altKey ? "alt+" : ""}${e.shiftKey ? "shift+" : ""}`,
    pressed = e.key.toLowerCase(),
    name = pressed === " " ? "space" : pressed === "backspace" ? "delete" : pressed,
    digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1],
    keys = [name, digit, CODES[e.code]].filter(Boolean).map((k) => prefix + k),
    habits: Record<string, string> = {
      "mod+shift+=": "mod+=",
      "mod++": "mod+=",
      "mod+shift++": "mod+=",
      "mod+y": "mod+shift+z",
    };
  return COMMANDS.find((x) => x.key && keys.some((k) => k === x.key || habits[k] === x.key));
};
const NAMES: Record<string, [string, string]> = {
  mod: ["Ctrl", "⌘"],
  shift: ["Shift", "⇧"],
  alt: ["Alt", "⌥"],
  delete: ["Del", "⌫"],
  enter: ["Enter", "↩"],
  space: ["Space", "Space"],
  home: ["Home", "Home"],
  end: ["End", "End"],
  arrowright: ["→", "→"],
  arrowleft: ["←", "←"],
};
export const keyLabel = (key: string) =>
  key
    .split("+")
    .filter(Boolean)
    .map((k) => NAMES[k]?.[isMac ? 1 : 0] ?? k.toUpperCase())
    .join(isMac ? "" : "+");

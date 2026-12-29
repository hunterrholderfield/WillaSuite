import { nearestRate, toFrames } from "./time";
import type {
  Animated,
  Clip,
  ClipProps,
  MediaRef,
  Project,
  Sequence,
  TitleSpec,
  Track,
  TrackKind,
} from "./types";

export const uid = () => crypto.randomUUID().slice(0, 13);

export const still = (value: number): Animated => ({ value, keys: [] });

export const makeProps = (): ClipProps => ({
  x: still(0),
  y: still(0),
  scale: still(100),
  rotation: still(0),
  opacity: still(100),
  cropL: still(0),
  cropT: still(0),
  cropR: still(0),
  cropB: still(0),
  volume: still(0),
  pan: still(0),
});

export function makeClip(init: Partial<Clip> & Pick<Clip, "name" | "kind">): Clip {
  return {
    id: uid(),
    mediaId: null,
    start: 0,
    length: 1,
    srcIn: 0,
    speed: 1,
    reverse: false,
    linkId: null,
    enabled: true,
    fadeIn: 0,
    fadeOut: 0,
    props: makeProps(),
    blend: "normal",
    effects: [],
    title: null,
    color: "#C2478A",
    ...init,
  };
}

/** How long images, titles, solids and adjustment clips are when they are added. */
export const DEFAULT_STILL_SECONDS = 5;

/**
 * The clips a file becomes: a picture, a sound, or both, linked. `from` and `to` are seconds in
 * the file and default to its marked part.
 */
export function clipsFromMedia(
  seq: Sequence,
  m: MediaRef,
  from = m.mark.in ?? 0,
  to = m.mark.out ?? m.duration,
): { video: Clip | null; audio: Clip | null } {
  const seconds = m.kind === "image" ? DEFAULT_STILL_SECONDS : Math.max(0, to - from);
  // The small allowance keeps rounding in file headers from dropping a last whole frame.
  const length = Math.max(1, Math.floor(toFrames(seq.rate, seconds) + 0.01));
  const linkId = m.kind === "video" && m.hasAudio ? uid() : null;
  const base = {
    name: m.name,
    kind: "media" as const,
    mediaId: m.id,
    length,
    srcIn: m.kind === "image" ? 0 : from,
    linkId,
  };
  return {
    video: m.kind === "audio" ? null : makeClip(base),
    audio: m.kind === "audio" || (m.kind === "video" && m.hasAudio) ? makeClip(base) : null,
  };
}

export const makeTitle = (init: Partial<TitleSpec> = {}): TitleSpec => ({
  text: "Title",
  font: "Bricolage Grotesque Variable",
  weight: 750,
  italic: false,
  size: 120,
  lineHeight: 1.1,
  letterSpacing: 0,
  align: "center",
  color: "#FFFFFF",
  strokeColor: "#000000",
  strokeWidth: 0,
  shadow: false,
  box: false,
  boxColor: "#C2478A",
  boxPadding: 24,
  boxRadius: 12,
  motion: "none",
  ...init,
});

export function makeTrack(kind: TrackKind, number: number): Track {
  return {
    id: uid(),
    name: `${kind === "video" ? "Video" : "Audio"} ${number}`,
    kind,
    muted: false,
    solo: false,
    locked: false,
    height: kind === "video" ? 60 : 52,
    volume: 0,
    pan: 0,
    clips: [],
    transitions: [],
  };
}

export function makeSequence(init: Partial<Sequence> = {}): Sequence {
  return {
    id: uid(),
    name: "Sequence 1",
    width: 1920,
    height: 1080,
    rate: [30, 1],
    video: [makeTrack("video", 1), makeTrack("video", 2)],
    audio: [makeTrack("audio", 1), makeTrack("audio", 2)],
    markers: [],
    captions: [],
    captionStyle: {
      show: true,
      font: "Atkinson Hyperlegible Next Variable",
      size: 54,
      color: "#FFFFFF",
      background: "#000000B3",
      bottom: 7,
    },
    range: { in: null, out: null },
    masterVolume: 0,
    ...init,
  };
}

/** A sequence with the size and frame rate of a video. */
export function sequenceFor(m: MediaRef, name = "Sequence 1"): Sequence {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return makeSequence(
    m.kind === "video"
      ? { name, width: even(m.width), height: even(m.height), rate: nearestRate(m.fps) }
      : { name },
  );
}

export function makeProject(): Project {
  const seq = makeSequence();
  return {
    format: 1,
    name: "Untitled",
    media: [],
    bins: [],
    luts: [],
    sequences: [seq],
    activeSequenceId: seq.id,
  };
}

/** Fonts that come with the app, so that titles look the same on every computer. */
export const FONTS = [
  { family: "Bricolage Grotesque Variable", label: "Bricolage Grotesque" },
  { family: "Instrument Sans Variable", label: "Instrument Sans" },
  { family: "Atkinson Hyperlegible Next Variable", label: "Atkinson Hyperlegible" },
  { family: "Gabarito Variable", label: "Gabarito" },
  { family: "Playfair Display Variable", label: "Playfair Display" },
  { family: "Bebas Neue", label: "Bebas Neue" },
  { family: "Permanent Marker", label: "Permanent Marker" },
];

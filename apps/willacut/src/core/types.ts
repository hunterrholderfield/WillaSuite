/**
 * The project format. Everything here is plain JSON.
 *
 * Time on a sequence is counted in whole frames of that sequence. Time inside a media file is
 * counted in seconds, because files have their own frame rates.
 */

/** Frames per second as a fraction, so that 29.97 is exactly [30000, 1001]. */
export type Rate = [num: number, den: number];

export interface Project {
  format: 1;
  name: string;
  media: MediaRef[];
  bins: Bin[];
  luts: Lut[];
  sequences: Sequence[];
  activeSequenceId: string;
}

export interface Bin {
  id: string;
  name: string;
}

export type MediaKind = "video" | "audio" | "image";

/** A file on disk. WillaCut never copies or changes it. */
export interface MediaRef {
  id: string;
  name: string;
  kind: MediaKind;
  /** Absolute path. Null in a browser tab, where files have no path. */
  path: string | null;
  /** In bytes. Used to recognise a file when it has moved. */
  size: number;
  binId: string | null;
  /** Seconds. 0 for images, which can be any length. */
  duration: number;
  /** As displayed, after rotation. 0 for audio. */
  width: number;
  height: number;
  /** Average frames per second. 0 when it has no video. */
  fps: number;
  hasAudio: boolean;
  /** Marked part of the file in the clip viewer, in seconds. */
  mark: { in: number | null; out: number | null };
}

/** A color look-up table loaded from a .cube file. */
export interface Lut {
  id: string;
  name: string;
  /** Points along each side of the cube. */
  size: number;
  /** Bytes of RGB, red changing fastest, as base64. */
  data: string;
}

export interface Sequence {
  id: string;
  name: string;
  width: number;
  height: number;
  rate: Rate;
  /** What an empty sequence takes from its first video. The rest was chosen by the person. */
  match: "all" | "rate" | "nothing";
  /** Bottom to top. The last track is drawn on top. */
  video: Track[];
  /** Top to bottom, as shown. */
  audio: Track[];
  markers: Marker[];
  captions: Caption[];
  captionStyle: CaptionStyle;
  /** The part to loop and export, in frames. `out` is one past the last frame. */
  range: { in: number | null; out: number | null };
  /** Decibels, applied to the whole mix. */
  masterVolume: number;
}

export type TrackKind = "video" | "audio";

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  /** Video: hidden. Audio: silent. */
  muted: boolean;
  /** Audio only. When any track is soloed, only soloed tracks are heard. */
  solo: boolean;
  locked: boolean;
  /** Height in the timeline, in px. */
  height: number;
  /** Audio only: decibels, and -100 (left) to 100 (right). */
  volume: number;
  pan: number;
  /** Sorted by `start`. Clips on one track never overlap. */
  clips: Clip[];
  transitions: Transition[];
}

/**
 * `media`: a video, image or sound file. `title`: text. `solid`: a flat color.
 * `adjust`: draws nothing, but its effects apply to everything on the tracks below.
 */
export type ClipKind = "media" | "title" | "solid" | "adjust";

export interface Clip {
  id: string;
  name: string;
  kind: ClipKind;
  mediaId: string | null;
  start: number;
  /** In frames. At least 1. */
  length: number;
  /** Seconds into the file at the clip's first frame. With `reverse`, playback runs down from here. */
  srcIn: number;
  /** 1 is normal, 2 is twice as fast. Always above 0. */
  speed: number;
  reverse: boolean;
  /** Clips that share a link are selected, moved and trimmed together, such as a shot and its sound. */
  linkId: string | null;
  enabled: boolean;
  /** Fade length in frames. Video fades its opacity, audio its volume. */
  fadeIn: number;
  fadeOut: number;
  props: ClipProps;
  blend: BlendMode;
  effects: Effect[];
  title: TitleSpec | null;
  /** For `solid` clips. */
  color: string;
}

/** A number that can change over time. */
export interface Animated {
  /** Used when there are no keyframes. */
  value: number;
  /** Sorted by `t`. */
  keys: Keyframe[];
}

export interface Keyframe {
  id: string;
  /** Frames from the clip's start. Can fall outside the clip after a trim, which keeps the motion in place. */
  t: number;
  v: number;
  /** How the value travels to the next keyframe. */
  ease: Ease;
}
export type Ease = "linear" | "smooth" | "in" | "out" | "hold";

export interface ClipProps {
  /** Pixels from the center of the picture. Positive is right and down. */
  x: Animated;
  y: Animated;
  /** Percent. At 100, media is fitted inside the picture. */
  scale: Animated;
  /** Degrees, clockwise. */
  rotation: Animated;
  /** Percent. */
  opacity: Animated;
  /** Percent of the clip's own size cut from each side. */
  cropL: Animated;
  cropT: Animated;
  cropR: Animated;
  cropB: Animated;
  /** Decibels. -60 and below is silent. */
  volume: Animated;
  /** -100 (left) to 100 (right). */
  pan: Animated;
}
export type PropKey = keyof ClipProps;

export const BLEND_MODES = [
  "normal",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "add",
  "softlight",
  "difference",
] as const;
export type BlendMode = (typeof BLEND_MODES)[number];

export interface Effect {
  id: string;
  /** An id in VIDEO_EFFECTS or AUDIO_EFFECTS. */
  type: string;
  enabled: boolean;
  /** Numbers are animated. Colors, choices and LUT ids are strings. */
  params: Record<string, Animated | string>;
}

export interface Transition {
  id: string;
  /** An id in TRANSITIONS, or "crossfade" on audio tracks. */
  type: string;
  /**
   * The clips on either side. Between two touching clips the transition is centered on the cut.
   * With only `right` it opens that clip from nothing. With only `left` it closes it.
   */
  left: string | null;
  right: string | null;
  /** In frames. At least 2. */
  length: number;
}

export interface TitleSpec {
  text: string;
  font: string;
  weight: number;
  italic: boolean;
  /** Pixels in the sequence. */
  size: number;
  /** Multiple of the size. */
  lineHeight: number;
  letterSpacing: number;
  align: "left" | "center" | "right";
  color: string;
  strokeColor: string;
  strokeWidth: number;
  shadow: boolean;
  /** Box behind the text. */
  box: boolean;
  boxColor: string;
  boxPadding: number;
  boxRadius: number;
  /** How the text arrives and leaves. */
  motion: "none" | "fade" | "rise" | "slide" | "type" | "pop";
}

export interface Marker {
  id: string;
  frame: number;
  name: string;
  color: string;
}

export interface Caption {
  id: string;
  start: number;
  /** One past the last frame. */
  end: number;
  text: string;
}

export interface CaptionStyle {
  /** Drawn on the picture in the preview and in exports. */
  show: boolean;
  font: string;
  size: number;
  color: string;
  background: string;
  /** Percent of the picture's height, measured from the bottom. */
  bottom: number;
}

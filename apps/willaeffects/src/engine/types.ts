/** The project document. Everything here is plain JSON: media bytes live in the media store. */

export type PropType = "number" | "vec2" | "color" | "text" | "path" | "choice" | "bool";
export type PropValue = number | number[] | string | boolean;

/** A keyframe. `t` is in frames, measured from the layer's own zero (`layer.start`). */
export interface Key {
  id: string;
  t: number;
  v: PropValue;
  /** Bezier handle leaving this key, normalised to the segment that follows it. */
  out: [number, number];
  /** Bezier handle arriving at this key, normalised to the segment that precedes it. */
  in: [number, number];
  /** Keep this value until the next key instead of blending. */
  hold?: boolean;
  /** Spatial tangents for position keys, relative to the key's value. */
  tin?: [number, number];
  tout?: [number, number];
}

export interface Prop {
  type: PropType;
  value: PropValue;
  keys: Key[];
  expr?: string;
}

export type Props = Record<string, Prop>;

export interface Effect {
  id: string;
  type: string;
  enabled: boolean;
  props: Props;
}

export type MaskMode = "add" | "subtract" | "intersect";

export interface Mask {
  id: string;
  name: string;
  mode: MaskMode;
  inverted: boolean;
  props: Props;
}

export type LayerKind =
  "shape" | "text" | "solid" | "image" | "video" | "audio" | "scene" | "rig" | "filter";

export type MatteMode = "none" | "alpha" | "alpha-inverted" | "luma" | "luma-inverted";

export interface Layer {
  id: string;
  name: string;
  kind: LayerKind;
  /** Scene frame where the layer's local time is zero. */
  start: number;
  /** First visible scene frame. */
  in: number;
  /** First scene frame after the layer ends. */
  out: number;
  visible: boolean;
  muted: boolean;
  locked: boolean;
  solo: boolean;
  motionBlur: boolean;
  parentId: string | null;
  blend: string;
  matte: { mode: MatteMode; layerId: string | null };
  /** Playback rate for video, audio and nested scenes. */
  speed: number;
  assetId?: string;
  sceneId?: string;
  /** Settings that do not animate, such as the shape type or the font. */
  opts: Record<string, string | number | boolean>;
  props: Props;
  effects: Effect[];
  masks: Mask[];
}

export interface Scene {
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  /** Length in frames. */
  duration: number;
  background: string;
  /** Loop range in frames: [first, one past the last]. */
  range: [number, number];
  /** Shutter angle in degrees, used by layers with motion blur on. */
  shutter: number;
  /** Index 0 is the front layer. */
  layers: Layer[];
}

export interface Asset {
  id: string;
  name: string;
  type: "image" | "video" | "audio";
  mime: string;
  width: number;
  height: number;
  /** Seconds. Zero for stills. */
  duration: number;
}

export interface Project {
  app: "willaeffects";
  version: 1;
  name: string;
  scenes: Scene[];
  assets: Asset[];
  activeSceneId: string;
}

export interface PropDef {
  key: string;
  label: string;
  type: PropType;
  default: PropValue;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  choices?: [string, string][];
}

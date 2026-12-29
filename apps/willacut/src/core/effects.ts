import { AUDIO_EFFECTS } from "../engine/audio-effects";
import { TRANSITIONS } from "../engine/transitions";
import { VIDEO_EFFECTS } from "../engine/video-effects";
import { still, uid } from "./factory";
import type { Effect } from "./types";

export interface ParamDef {
  key: string;
  label: string;
  type: "number" | "color" | "choice" | "lut";
  default: number | string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** For `choice`: [value, label]. */
  options?: [string, string][];
}

export interface EffectDef {
  id: string;
  label: string;
  group: string;
  /** One short sentence saying what it does. */
  hint: string;
  params: ParamDef[];
}

export interface TransitionDef {
  id: string;
  label: string;
  hint: string;
}

export { AUDIO_EFFECTS, TRANSITIONS, VIDEO_EFFECTS };

const all = new Map<string, EffectDef>(
  [...VIDEO_EFFECTS, ...AUDIO_EFFECTS].map((d) => [d.id, d] as const),
);
export const effectDef = (type: string) => all.get(type);
export const isAudioEffect = (type: string) => AUDIO_EFFECTS.some((d) => d.id === type);

export function makeEffect(type: string): Effect {
  const def = all.get(type);
  if (!def) throw new Error(`Unknown effect ${type}`);
  return {
    id: uid(),
    type,
    enabled: true,
    params: Object.fromEntries(
      def.params.map((p) => [p.key, typeof p.default === "number" ? still(p.default) : p.default]),
    ),
  };
}

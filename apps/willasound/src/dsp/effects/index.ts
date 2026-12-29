/** Every effect that runs while the sound plays, in the order menus show them. */
import type { EffectDef } from "../types";
import { colorEffects } from "./color";
import { dynamicsEffects } from "./dynamics";
import { motionEffects } from "./motion";
import { spaceEffects } from "./space";
import { humEffect, toneEffects, widthEffect } from "./tone";
import { utilityEffects } from "./utility";

export const effects: EffectDef[] = [
  ...toneEffects,
  ...dynamicsEffects,
  ...spaceEffects,
  widthEffect,
  ...colorEffects,
  ...motionEffects,
  humEffect,
  ...utilityEffects,
];

const byId = new Map(effects.map((e) => [e.id, e]));
export const effectById = (id: string): EffectDef | undefined => byId.get(id);

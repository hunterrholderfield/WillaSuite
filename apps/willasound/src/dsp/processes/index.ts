/** Every change that works on a whole selection at once. */
import type { ProcessDef } from "../types";
import { cleanup } from "./cleanup";
import { generate } from "./generate";
import { levels } from "./levels";
import { repair } from "./repair";
import { time } from "./time";

export { learnNoise } from "./denoise";

export const processes: ProcessDef[] = [...levels, ...repair, ...time, ...cleanup, ...generate];
export const processById = (id: string): ProcessDef | undefined =>
  processes.find((p) => p.id === id);

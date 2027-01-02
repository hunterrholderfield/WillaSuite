import type { Engine } from "../../engine/engine";

/** The engine of the big picture, for tools that need to look at the photo. */
let current: Engine | null = null;
export const stageEngine = () => current;
export const setStageEngine = (e: Engine | null) => {
  current = e;
};

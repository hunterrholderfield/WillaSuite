import { create } from "zustand";
import type { Id } from "../../model/types";
import { set } from "../../state/store";

/** The effect whose settings are unfolded in the rack. */
export const useOpenEffect = create<{ id: Id | null }>()(() => ({ id: null }));
/** Shows an effect's settings in the inspector. */
export const openEffect = (owner: Id | "main", id: Id | null) => {
  set({ track: owner });
  useOpenEffect.setState({ id });
};

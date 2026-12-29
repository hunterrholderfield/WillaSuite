/** The volume change being tried out with the knob, seen in the waveform and heard while playing. */
import { create } from "zustand";
import { get } from "../../state/store";
import { setTrial } from "../../state/transport";

export const usePreview = create<{ db: number | null }>()(() => ({ db: null }));

export const setPreview = (db: number | null) => {
  // Leaves the effects that a dialog is trying out alone.
  if (db === usePreview.getState().db) return;
  usePreview.setState({ db });
  // Only the selection plays while there is one, so the effect can work on everything that is heard.
  // A change of some frequencies has no live counterpart and is heard once it is applied.
  if (!get().band)
    setTrial(db === null ? [] : [{ id: "preview", type: "gain", on: true, params: { gain: db } }]);
};

/** Signatures and initials that the person keeps on this computer. */
import { create } from "zustand";
import { addAsset } from "../view/sources";
import { type Placing, set } from "./store";

export type Ink = Extract<Placing, { kind: "drawing" }>;
export type Kept =
  | { id: string; kind: "drawing"; d: string; vw: number; vh: number; stroke: number }
  /** A photographed signature, as a data address with a see-through background. */
  | { id: string; kind: "picture"; url: string; w: number; h: number };
export type Which = "signature" | "initials";
type All = Record<Which, Kept[]>;

const KEY = "willapdf.signatures";
const read = (): All => {
  try {
    return { signature: [], initials: [], ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { signature: [], initials: [] };
  }
};
export const useSignatures = create<All>(read);
const write = (all: All) => {
  useSignatures.setState(all);
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Without storage they last until the window closes.
  }
};
export const keepSignature = (which: Which, s: Kept) => {
  const all = useSignatures.getState();
  write({ ...all, [which]: [s, ...all[which]].slice(0, 5) });
};
export const forgetSignature = (which: Which, id: string) => {
  const all = useSignatures.getState();
  write({ ...all, [which]: all[which].filter((s) => s.id !== id) });
};
const LABEL: Record<Which, string> = { signature: "Signature", initials: "Initials" };
export const SIGN_COLOR = "#1b2a6b";
/** The next click on the page puts it there. */
export const placeSignature = async (which: Which, s: Kept) => {
  const label = LABEL[which];
  if (s.kind === "drawing")
    return set({
      dialog: null,
      sel: null,
      tool: "place",
      placing: {
        ...s,
        color: SIGN_COLOR,
        label,
        height: which === "signature" ? 38 : 24,
        stay: which === "initials",
      },
    });
  const data = Uint8Array.from(atob(s.url.slice(s.url.indexOf(",") + 1)), (c) => c.charCodeAt(0));
  const k = (which === "signature" ? 90 : 50) / s.h;
  const asset = addAsset({ bytes: data, type: "png" });
  set({
    dialog: null,
    sel: null,
    tool: "place",
    placing: { kind: "picture", asset, w: s.w * k, h: s.h * k, label },
  });
};
const TICKS = {
  tick: { d: "M2 11L8 17L18 3", vw: 20, vh: 20, stroke: 2.4, label: "Tick" },
  cross: { d: "M3 3L17 17M17 3L3 17", vw: 20, vh: 20, stroke: 2.4, label: "Cross" },
  dot: {
    d: "M10 5C12.76 5 15 7.24 15 10C15 12.76 12.76 15 10 15C7.24 15 5 12.76 5 10C5 7.24 7.24 5 10 5Z",
    vw: 20,
    vh: 20,
    stroke: 0,
    label: "Dot",
  },
};
export type TickKind = keyof typeof TICKS;
export const placeTick = (kind: TickKind) =>
  set({
    sel: null,
    tool: "place",
    placing: { kind: "drawing", ...TICKS[kind], color: "#1d1c22", height: 13, stay: true },
  });
export const placeDate = () => set({ sel: null, tool: "place", placing: { kind: "date" } });

import { defaultSetup, MM } from "../model/doc";
import type { Setup, Unit } from "../model/types";
import { sizeLabel } from "./units";

export interface Preset {
  id: string;
  name: string;
  use: "print" | "screen";
  w: number;
  h: number;
  unit: Unit;
  /** What people know the size as, when that is not its measure on paper. */
  size?: string;
}
const mm = (id: string, name: string, w: number, h: number): Preset => ({
  id,
  name,
  use: "print",
  w: w * MM,
  h: h * MM,
  unit: "mm",
});
const inch = (id: string, name: string, w: number, h: number): Preset => ({
  id,
  name,
  use: "print",
  w: w * 72,
  h: h * 72,
  unit: "in",
});
/** Screens show two pixels for each point, so that text sizes mean the same as on paper. */
const px = (id: string, name: string, w: number, h: number): Preset => ({
  id,
  name,
  use: "screen",
  w: w / 2,
  h: h / 2,
  unit: "pt",
  size: `${w} × ${h} px`,
});
export const PRESETS: Preset[] = [
  mm("A4", "A4", 210, 297),
  mm("A5", "A5", 148, 210),
  mm("A3", "A3", 297, 420),
  inch("Letter", "Letter", 8.5, 11),
  inch("Legal", "Legal", 8.5, 14),
  inch("Tabloid", "Tabloid", 11, 17),
  mm("card", "Business card", 85, 55),
  mm("postcard", "Postcard", 148, 105),
  px("square", "Square post", 1080, 1080),
  px("slide", "Wide slide", 1920, 1080),
  px("tablet", "Tablet", 1536, 2048),
  px("story", "Tall story", 1080, 1920),
];
export const presetSize = (p: Preset) => p.size ?? sizeLabel(p.w, p.h, p.unit);

/** A whole setup for a page size, with margins that suit it. */
export const setupFor = (p: Preset): Setup => {
  const base = defaultSetup();
  const step = p.unit === "mm" ? MM : p.unit === "in" ? 4.5 : 4;
  const m = Math.max(3, Math.round(Math.min(48, Math.min(p.w, p.h) * 0.08) / step)) * step;
  return {
    ...base,
    w: p.w,
    h: p.h,
    unit: p.unit,
    margins: { top: m, bottom: m, inside: m, outside: m },
    profile: p.use === "screen" ? null : p.unit === "in" ? "coated-us" : "coated-eu",
    bleed: p.use === "screen" ? 0 : p.unit === "in" ? 9 : base.bleed,
    baseline: { ...base.baseline, start: m },
  };
};
/** What is wrong with a setup, in words, or null. */
export const setupProblem = (s: Setup): string | null => {
  const { margins: m } = s;
  if (m.inside + m.outside >= s.w || m.top + m.bottom >= s.h)
    return "The margins leave no room on the page. Make them smaller.";
  if (s.gutter * (s.columns - 1) >= s.w - m.inside - m.outside)
    return "The columns do not fit between the margins. Use fewer columns or a smaller gutter.";
  return null;
};

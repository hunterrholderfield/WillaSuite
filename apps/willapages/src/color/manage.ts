/** What a color of a document looks like on screen, and which inks print it. */
import { toCmyk, toRgb } from "../model/style";
import type { Color, Doc, Swatch } from "../model/types";
import { type Inks, inksToRgb, type Profile, type Rgb, rgbToInks } from "./icc";
import { profileOf } from "./profiles";

const lighter = (rgb: Rgb, tint: number) =>
  rgb.map((v) => Math.round(255 - (255 - v) * (tint / 100))) as Rgb;

/** Without a profile, or before it has loaded, this is the plain formula. */
export const inksOf = (
  doc: Doc,
  color: Color,
  tint = 100,
  profile: Profile | null = profileOf(doc),
): Inks => {
  if (color.space === "cmyk") return toCmyk(color).map((v) => (v * tint) / 100) as Inks;
  const [r, g, b] = lighter(toRgb(color), tint);
  // Black text in four inks would get colored edges when the plates are a little off.
  if (!r && !g && !b) return [0, 0, 0, 100];
  return profile ? rgbToInks(profile, [r, g, b]) : toCmyk({ space: "rgb", r, g, b });
};

/** With `proof`, RGB colors are shown as printed too, and everything on the tint of the paper. */
export const screenRgb = (
  doc: Doc,
  color: Color,
  tint = 100,
  { proof = false }: { proof?: boolean } = {},
): Rgb => {
  const profile = profileOf(doc);
  if (!profile || (color.space === "rgb" && !proof)) return lighter(toRgb(color), tint);
  return inksToRgb(profile, inksOf(doc, color, tint, profile), { paper: proof });
};

export const hex = (rgb: Rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

const drawn = new WeakMap<Swatch[], Map<string, Swatch>>();
/**
 * The CMYK swatches by their plain RGB color, "#rrggbb". A flat color in a drawing that is in here
 * stands for that swatch, so drawings made with the colors of a document match it exactly.
 */
export const drawingSwatches = (doc: Doc): Map<string, Swatch> => {
  let map = drawn.get(doc.swatches);
  if (!map) {
    map = new Map();
    for (const s of doc.swatches) {
      const key = hex(toRgb(s.color));
      if (s.color.space === "cmyk" && !map.has(key)) map.set(key, s);
    }
    drawn.set(doc.swatches, map);
  }
  return map;
};

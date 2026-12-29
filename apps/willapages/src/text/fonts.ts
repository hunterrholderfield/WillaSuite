/**
 * Font files: the families that come with the app, and on the desktop the ones on the computer.
 * Files load when something asks for them. Until then their text is shown in another face, and
 * `fontsRev` in the store goes up when it can be laid out properly.
 */
import { invoke, isTauri } from "@tauri-apps/api/core";
import { create } from "fontkit";
import { charProps } from "../model/style";
import type { Doc } from "../model/types";
import { set } from "../state/store";
import { languageReady, loadLanguage } from "./hyphenate";
import type { Face, FontkitFont } from "./types";

export const FALLBACK = "Source Serif 4";
/** Tried in this order for characters that a face does not have. */
const HELPERS = [FALLBACK, "Inter", "JetBrains Mono"];

interface Entry {
  id: string;
  family: string;
  weight: number;
  italic: boolean;
  bundled: boolean;
  read: () => Promise<Uint8Array>;
  postscript?: string;
  face: Face | null;
  job: Promise<void> | null;
  failed: boolean;
}

/** How bundled files are read. Tests replace this to read from disk. */
export const fontSource = {
  read: async (file: string): Promise<Uint8Array> => {
    const answer = await fetch(`${import.meta.env.BASE_URL}fonts/${file}`);
    if (!answer.ok) throw new Error(`The font file ${file} could not be read.`);
    return new Uint8Array(await answer.arrayBuffer());
  },
};

const CUTS: [family: string, cuts: string][] = [
  ["Source Serif 4", "400 400i 600 600i 700 700i"],
  ["Fraunces", "400 400i 600 700 700i"],
  ["Inter", "400 400i 600 700 700i"],
  ["Jost", "400 400i 600 700 700i"],
  ["Oswald", "400 600 700"],
  ["Zilla Slab", "400 400i 600 700 700i"],
  ["JetBrains Mono", "400 400i 700 700i"],
  ["Caveat", "400 700"],
];
const CUT_NAMES: Record<string, string> = { 400: "Regular", 600: "SemiBold", 700: "Bold" };

const table = new Map<string, Entry[]>();
const add = (e: Entry) => {
  const list = table.get(e.family);
  if (!list) table.set(e.family, [e]);
  else if (!list.some((x) => x.weight === e.weight && x.italic === e.italic)) list.push(e);
};
for (const [family, cuts] of CUTS)
  for (const cut of cuts.split(" ")) {
    const italic = cut.endsWith("i"),
      weight = Number.parseInt(cut, 10);
    const name = italic ? `${CUT_NAMES[weight]}Italic`.replace("Regular", "") : CUT_NAMES[weight];
    const id = `${family.replaceAll(" ", "")}-${name}`;
    add({
      id,
      family,
      weight,
      italic,
      bundled: true,
      read: () => fontSource.read(`${id}.ttf`),
      face: null,
      job: null,
      failed: false,
    });
  }

/* ---------- telling others ---------- */

let rev = 0;
let telling = false;
/** Goes up whenever text may have to be laid out again because of fonts or hyphenation. */
export const textRev = () => rev;
const changed = () => {
  rev++;
  if (telling) return;
  telling = true;
  // Files that arrive together cause one new layout.
  setTimeout(() => {
    telling = false;
    set((s) => ({ fontsRev: s.fontsRev + 1 }));
  });
};

const asked = new Set<string>();
/** Starts loading the hyphenation of a language. Text is laid out again when it is there. */
export const wantLanguage = (id: string) => {
  if (asked.has(id) || languageReady(id)) return;
  asked.add(id);
  void loadLanguage(id).then(changed);
};

/* ---------- loading ---------- */

const load = (e: Entry): Promise<void> => {
  e.job ??= (async () => {
    try {
      const bytes = await e.read();
      // Only a collection needs the name. In a single font, fontkit takes it for a variation.
      const many = new TextDecoder().decode(bytes.subarray(0, 4)) === "ttcf";
      const font = create(
        bytes as never,
        many ? e.postscript : undefined,
      ) as unknown as FontkitFont | null;
      if (!font?.unitsPerEm) throw new Error("The font file has no such font.");
      e.face = {
        id: e.id,
        family: e.family,
        weight: e.weight,
        italic: e.italic,
        font,
        unitsPerEm: font.unitsPerEm,
      };
    } catch (error) {
      e.failed = true;
      console.warn(`${e.family} could not be loaded.`, error);
    }
    changed();
  })();
  return e.job;
};

interface SystemFont {
  id: number;
  family: string;
  weight: number;
  italic: boolean;
  postscript: string;
}
let listing: Promise<void> | null = null;
const listSystem = () => {
  listing ??= (async () => {
    if (!isTauri()) return;
    try {
      const all = await invoke<SystemFont[]>("list_fonts");
      const own = new Set(CUTS.map((c) => c[0]));
      for (const f of all) {
        if (own.has(f.family) || !f.family) continue;
        add({
          id: `system/${f.id}`,
          family: f.family,
          weight: f.weight,
          italic: f.italic,
          postscript: f.postscript,
          bundled: false,
          read: async () => new Uint8Array(await invoke<ArrayBuffer>("read_font", { id: f.id })),
          face: null,
          job: null,
          failed: false,
        });
      }
      changed();
    } catch (error) {
      console.warn("The fonts on this computer could not be listed.", error);
    }
  })();
  return listing;
};

/** Gets the fallback family ready. Text can be laid out after this. */
export const loadBundled = async (): Promise<void> => {
  void listSystem();
  const first = (table.get(FALLBACK) ?? []).filter((e) => e.weight !== 600);
  await Promise.all([...first.map(load), loadLanguage("en-us")]);
  if (!first.some((e) => e.face)) throw new Error("The fonts of the app could not be loaded.");
};

/* ---------- finding ---------- */

export const families = (): {
  family: string;
  weights: { weight: number; italic: boolean }[];
  bundled: boolean;
}[] =>
  [...table]
    .map(([family, list]) => ({
      family,
      bundled: list[0].bundled,
      weights: list
        .map(({ weight, italic }) => ({ weight, italic }))
        .sort((a, b) => a.weight - b.weight || Number(a.italic) - Number(b.italic)),
    }))
    .sort((a, b) => Number(b.bundled) - Number(a.bundled) || a.family.localeCompare(b.family));

/** Whether text in this family can be shown as asked. */
export const hasFamily = (family: string) => !!table.get(family)?.some((e) => !e.failed);

/** The closest cut: the right slant first, then the nearest weight, away from the middle on a tie. */
const nearest = (list: Entry[], weight: number, italic: boolean): Entry | null => {
  let best: Entry | null = null,
    low = Number.POSITIVE_INFINITY;
  for (const e of list) {
    if (e.failed) continue;
    const off = Math.abs(e.weight - weight);
    const other = weight > 450 ? e.weight < weight : e.weight > weight;
    const score = off + (other ? 1 : 0) + (e.italic === italic ? 0 : 2000);
    if (score < low) {
      low = score;
      best = e;
    }
  }
  return best;
};
const loadedOf = (family: string, weight: number, italic: boolean) =>
  nearest(
    (table.get(family) ?? []).filter((e) => e.face),
    weight,
    italic,
  )?.face ?? null;

export const faceFor = (family: string, weight: number, italic: boolean): Face | null => {
  const want = nearest(table.get(family) ?? [], weight, italic);
  if (want?.face) return want.face;
  if (want) void load(want);
  return loadedOf(family, weight, italic) ?? loadedOf(FALLBACK, weight, italic);
};

/** Another face for a character that `face` does not have, or null when none has it. */
export const faceWith = (code: number, face: Face): Face | null => {
  for (const family of HELPERS) {
    const e = nearest(table.get(family) ?? [], face.weight, face.italic);
    if (!e) continue;
    if (!e.face) void load(e);
    const have = e.face ?? loadedOf(family, face.weight, face.italic);
    if (have?.font.hasGlyphForCodePoint(code)) return have;
  }
  return null;
};

/** Waits for all fonts and hyphenation that a document uses. Gives back the families it lacks. */
export const ensureFonts = async (doc: Doc): Promise<string[]> => {
  await Promise.all([loadBundled(), listSystem(), loadLanguage(doc.setup.language)]);
  const jobs = new Set<Promise<void>>(),
    used = new Set<string>();
  const want = (family: string, weight: number, italic: boolean) => {
    const e = nearest(table.get(family) ?? [], weight, italic);
    if (e) jobs.add(load(e));
  };
  for (const s of Object.values(doc.stories))
    for (const p of s.paras)
      for (const r of p.runs) {
        const { family, weight, italic } = charProps(doc, p, r);
        used.add(family);
        want(family, weight, italic);
        // Characters the family does not have come from these.
        for (const helper of HELPERS) want(helper, weight, italic);
      }
  await Promise.all(jobs);
  return [...used].filter((family) => !hasFamily(family)).sort();
};

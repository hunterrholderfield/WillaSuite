/** The print profiles a document can use: the ones that come with the app, and its own. */
import type { CustomProfile, Doc, ProfileId } from "../model/types";
import { get, set } from "../state/store";
import { type Profile, parseProfile } from "./icc";

export const PROFILES: { id: Exclude<ProfileId, "custom">; name: string; hint: string }[] = [
  { id: "coated-eu", name: "Coated paper, Europe", hint: "FOGRA39" },
  { id: "uncoated-eu", name: "Uncoated paper, Europe", hint: "FOGRA47" },
  { id: "coated-us", name: "Coated paper, US", hint: "GRACoL, CGATS TR 006" },
  { id: "magazine-us", name: "Magazine paper, US", hint: "SWOP 3, CGATS TR 003" },
  { id: "news", name: "Newsprint", hint: "IFRA26" },
];

/** What a PDF says about the printing it is made for. */
export interface Condition {
  /** The name in the registry, or the profile's own name. */
  identifier: string;
  info: string;
  /** Where the identifier is registered. Empty for a custom profile. */
  registry: string;
}
const REGISTERED: Record<Exclude<ProfileId, "custom">, [identifier: string, info: string]> = {
  "coated-eu": ["FOGRA39", "Offset printing on coated paper, ISO 12647-2 (FOGRA39)"],
  "uncoated-eu": ["FOGRA47", "Offset printing on uncoated white paper, ISO 12647-2 (FOGRA47)"],
  "coated-us": ["CGATS TR 006", "GRACoL printing on coated paper (CGATS TR 006)"],
  "magazine-us": ["CGATS TR 003", "SWOP printing on grade 3 coated paper (CGATS TR 003)"],
  news: ["IFRA26", "Coldset printing on newsprint, ISO 12647-3 (IFRA26)"],
};
/** `id` stands in for the document's own choice, for example when a screen document is printed. */
export const conditionOf = (doc: Doc, id = doc.setup.profile ?? "coated-eu"): Condition => {
  if (id === "custom") {
    const name = doc.customProfile?.name || "Custom";
    return { identifier: name, info: name, registry: "" };
  }
  const [identifier, info] = REGISTERED[id];
  return { identifier, info, registry: "http://www.color.org" };
};

/** How the files that come with the app are read. Tests replace this to read from disk. */
export const profileSource = {
  read: async (file: string): Promise<Uint8Array> => {
    const answer = await fetch(`${import.meta.env.BASE_URL}profiles/${file}`);
    if (!answer.ok) throw new Error("The color profile could not be loaded.");
    return new Uint8Array(await answer.arrayBuffer());
  },
};

interface Entry {
  profile: Profile | null;
  job: Promise<Profile> | null;
  failed: boolean;
}
const bundled = new Map<ProfileId, Entry>();
const custom = new WeakMap<CustomProfile, Entry>();
const entryOf = (doc: Doc, id: ProfileId): Entry | null => {
  const fresh = (): Entry => ({ profile: null, job: null, failed: false });
  if (id === "custom") {
    const own = doc.customProfile;
    if (!own) return null;
    const e = custom.get(own) ?? fresh();
    custom.set(own, e);
    return e;
  }
  const e = bundled.get(id) ?? fresh();
  bundled.set(id, e);
  return e;
};
const fromBase64 = (data: string) => {
  try {
    return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  } catch {
    throw new Error("The color profile in this document is damaged.");
  }
};
const load = (doc: Doc, id: ProfileId, e: Entry): Promise<Profile> => {
  const own = doc.customProfile;
  e.job ??= (async () => {
    try {
      const bytes =
        id === "custom" ? fromBase64(own?.data ?? "") : await profileSource.read(`${id}.icc`);
      e.profile = parseProfile(bytes);
      e.failed = false;
      set({ colorRev: get().colorRev + 1 });
      return e.profile;
    } catch (error) {
      e.failed = true;
      e.job = null;
      throw error;
    }
  })();
  return e.job;
};

/** The profile of a document, or null for a screen document. Fails with a message for the user. */
export const loadProfile = async (doc: Doc, id = doc.setup.profile): Promise<Profile | null> => {
  const e = id && entryOf(doc, id);
  return e ? (e.profile ?? load(doc, id, e)) : null;
};
/** Null while it loads. `colorRev` in the store goes up when it is ready. */
export const profileOf = (doc: Doc): Profile | null => {
  const id = doc.setup.profile,
    e = id && entryOf(doc, id);
  if (!e) return null;
  // Drawing asks all the time. After a failure only an export, which can say so, tries again.
  if (!e.profile && !e.job && !e.failed) load(doc, id, e).catch(() => {});
  return e.profile;
};

const LARGEST = 20e6;
/** Checks a file from a print shop. Throws an error with a message for the user. */
export const importProfile = (file: string, bytes: Uint8Array): CustomProfile => {
  if (bytes.length > LARGEST) throw new Error("This file is too large for a color profile.");
  const { name } = parseProfile(bytes);
  let data = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    data += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { name: name || file.replace(/\.ic[cm]$/i, ""), data: btoa(data) };
};

/** Where words may be divided, for the languages that come with the app. */
type Divider = (text: string, options?: { minWordLength?: number }) => string;
type Module = { default: { hyphenateSync: Divider } };

export const LANGUAGES: { id: string; name: string }[] = [
  { id: "en-us", name: "English (US)" },
  { id: "en-gb", name: "English (UK)" },
  { id: "da", name: "Danish" },
  { id: "nl", name: "Dutch" },
  { id: "fi", name: "Finnish" },
  { id: "fr", name: "French" },
  { id: "de", name: "German" },
  { id: "it", name: "Italian" },
  { id: "pl", name: "Polish" },
  { id: "pt", name: "Portuguese" },
  { id: "ru", name: "Russian" },
  { id: "es", name: "Spanish" },
  { id: "sv", name: "Swedish" },
  { id: "uk", name: "Ukrainian" },
];
/** Written out one by one, so that each language becomes a file that loads when it is needed. */
const load: Record<string, () => Promise<Module>> = {
  "en-us": () => import("hyphen/en-us"),
  "en-gb": () => import("hyphen/en-gb"),
  da: () => import("hyphen/da"),
  nl: () => import("hyphen/nl"),
  fi: () => import("hyphen/fi"),
  fr: () => import("hyphen/fr"),
  de: () => import("hyphen/de"),
  it: () => import("hyphen/it"),
  pl: () => import("hyphen/pl"),
  pt: () => import("hyphen/pt"),
  ru: () => import("hyphen/ru"),
  es: () => import("hyphen/es"),
  sv: () => import("hyphen/sv"),
  uk: () => import("hyphen/uk"),
};

const ready = new Map<string, Divider>();
const loading = new Map<string, Promise<void>>();
const words = new Map<string, Map<string, number[]>>();

export const loadLanguage = (id: string): Promise<void> => {
  let job = loading.get(id);
  if (!job) {
    job = load[id]
      ? load[id]().then(
          (m) => void ready.set(id, m.default.hyphenateSync),
          () => {},
        )
      : Promise.resolve();
    loading.set(id, job);
  }
  return job;
};
export const languageReady = (id: string) => ready.has(id) || !load[id];

const NONE: number[] = [];
/** Places inside a word where it may be divided, leaving at least 2 letters before and 3 after. */
export const divide = (word: string, language: string): number[] => {
  const fn = ready.get(language);
  if (!fn || word.length < 5) return NONE;
  let cache = words.get(language);
  if (!cache) {
    cache = new Map();
    words.set(language, cache);
  }
  let hit = cache.get(word);
  if (!hit) {
    hit = [];
    let at = 0;
    for (const part of fn(word, { minWordLength: 5 }).split("\u00AD")) {
      at += part.length;
      if (at >= 2 && at <= word.length - 3) hit.push(at);
    }
    if (cache.size > 50000) cache.clear();
    cache.set(word, hit);
  }
  return hit;
};

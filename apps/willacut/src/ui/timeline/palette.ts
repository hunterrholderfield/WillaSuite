const NAMES = {
  page: "--w-page",
  surface: "--w-surface",
  sunken: "--w-sunken",
  line: "--w-line",
  ink: "--w-ink",
  soft: "--w-ink-soft",
  accent: "--w-accent",
  onAccent: "--w-on-accent",
  danger: "--w-danger",
  cut: "--cut",
  video: "--c-video",
  audio: "--c-audio",
  title: "--c-title",
  solid: "--c-solid",
  adjust: "--c-adjust",
} as const;
export type Palette = Record<keyof typeof NAMES, string>;

let cached: Palette | null = null;
const listeners = new Set<() => void>();

/** The theme's colors as canvas can use them. `light-dark()` only resolves on a real element. */
export function palette(): Palette {
  if (cached) return cached;
  const probe = document.createElement("i");
  document.body.append(probe);
  const read = (name: string) => {
    probe.style.color = `var(${name})`;
    return getComputedStyle(probe).color;
  };
  cached = Object.fromEntries(Object.entries(NAMES).map(([k, v]) => [k, read(v)])) as Palette;
  probe.remove();
  return cached;
}

/** Runs when the theme changes. Returns unsubscribe. */
export function onPalette(run: () => void): () => void {
  listeners.add(run);
  return () => listeners.delete(run);
}
const refresh = () => {
  cached = null;
  for (const run of listeners) run();
};
if (typeof window !== "undefined" && window.matchMedia) {
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", refresh);
  new MutationObserver(refresh).observe(document.documentElement, {
    attributeFilter: ["data-theme", "class", "style"],
  });
}

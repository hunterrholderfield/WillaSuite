/** Theme colors for drawing on a canvas, which cannot use CSS variables itself. */
const VARS = {
  accent: "--w-accent",
  surface: "--w-surface",
  ink: "--w-ink",
  inkSoft: "--w-ink-soft",
  danger: "--w-danger",
  halo: "--cv-halo",
  pageShadow: "--cv-page-shadow",
  margin: "--cv-margin",
  guide: "--cv-guide",
  bleed: "--cv-bleed",
  grid: "--cv-grid",
  snap: "--cv-snap",
} as const;
export type Colors = Record<keyof typeof VARS, string>;

let colors: Colors | null = null;
export const readColors = (host: HTMLElement): Colors => {
  if (colors) return colors;
  const probe = document.createElement("i");
  host.append(probe);
  const out = {} as Colors;
  for (const [k, v] of Object.entries(VARS)) {
    probe.style.color = `var(${v})`;
    out[k as keyof Colors] = getComputedStyle(probe).color;
  }
  probe.remove();
  if (host.isConnected) colors = out;
  return out;
};
/** Calls back when light and dark have changed over. */
export const onThemeChange = (fn: () => void) => {
  const changed = () => {
    colors = null;
    fn();
  };
  const seen = new MutationObserver(changed);
  seen.observe(document.documentElement, { attributes: true });
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", changed);
  return () => {
    seen.disconnect();
    media.removeEventListener("change", changed);
  };
};

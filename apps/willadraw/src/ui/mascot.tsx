import type { ComponentType } from "react";

interface WillaProps {
  variant: string;
  size: number;
  animated?: boolean | "hover";
  crop?: "head";
  badge?: boolean;
}

// The mascot is its own package. A glob, unlike an import, still builds without it.
const mascot = Object.values(
  import.meta.glob<{ Willa?: ComponentType<WillaProps> }>(
    "../../../../packages/mascot/src/index.ts",
    { eager: true },
  ),
)[0];

/** Willa with her pen, or a plain pen nib while the artwork package is missing. */
export function Mascot({
  size,
  animated,
  head,
}: {
  size: number;
  animated?: boolean | "hover";
  head?: boolean;
}) {
  const Willa = mascot?.Willa;
  if (Willa)
    return (
      <Willa
        variant="willadraw"
        size={size}
        animated={animated}
        crop={head ? "head" : undefined}
        badge
      />
    );
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <rect width="40" height="40" rx="12" fill="#2F9468" />
      <path
        d="M20 8l8 14-5 9h-6l-5-9zM20 8v14"
        fill="none"
        stroke="#fff"
        strokeWidth="2.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx="20" cy="23" r="2.4" fill="#fff" />
    </svg>
  );
}

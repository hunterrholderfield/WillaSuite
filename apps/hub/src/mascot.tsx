import type { ComponentType } from "react";

interface WillaProps {
  variant: string;
  size: number;
  animated?: boolean | "hover";
  crop?: "head";
}

// The mascot is its own package. A glob, unlike an import, still builds without it.
const mascot = Object.values(
  import.meta.glob<{ Willa?: ComponentType<WillaProps>; willaVariants?: object }>(
    "../../../packages/mascot/src/index.ts",
    { eager: true },
  ),
)[0];

/** Willa dressed for an app, or a paw print for apps that have no artwork yet. */
export function Mascot(props: WillaProps) {
  const Willa = mascot?.Willa;
  if (Willa && props.variant in (mascot.willaVariants ?? {})) return <Willa {...props} />;
  return (
    <svg
      className="paw"
      width={props.size}
      height={props.size}
      viewBox="0 0 100 100"
      aria-hidden="true"
    >
      <ellipse cx="50" cy="64" rx="20" ry="16" />
      <ellipse cx="24" cy="47" rx="7.5" ry="10.5" transform="rotate(-24 24 47)" />
      <ellipse cx="40" cy="31" rx="8" ry="11.5" transform="rotate(-8 40 31)" />
      <ellipse cx="60" cy="31" rx="8" ry="11.5" transform="rotate(8 60 31)" />
      <ellipse cx="76" cy="47" rx="7.5" ry="10.5" transform="rotate(24 76 47)" />
    </svg>
  );
}

import type { ComponentType } from "react";
import icon from "../../src-tauri/icons/128x128.png";

interface WillaProps {
  variant: string;
  size: number;
  animated?: boolean | "hover";
  crop?: "head";
}

// The mascot is its own package. A glob, unlike an import, still builds without it.
const mascot = Object.values(
  import.meta.glob<{ Willa?: ComponentType<WillaProps> }>(
    "../../../../packages/mascot/src/index.ts",
    { eager: true },
  ),
)[0];

/** Willa with her clapperboard, or the app icon while the mascot package is not there. */
export function AppWilla({ size, animated }: { size: number; animated?: boolean }) {
  const Willa = mascot?.Willa;
  if (Willa)
    return (
      <Willa
        variant="willaeffects"
        size={size}
        animated={animated}
        {...(size < 64 ? { crop: "head" as const } : {})}
      />
    );
  return <img src={icon} width={size} height={size} alt="" />;
}

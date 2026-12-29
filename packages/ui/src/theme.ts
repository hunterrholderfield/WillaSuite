import { useEffect } from "react";

export type Theme = "system" | "light" | "dark";

/** Applies a theme to the whole window. `system` follows the computer's setting. */
export function useTheme(theme: Theme): void {
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") delete root.dataset.theme;
    else root.dataset.theme = theme;
  }, [theme]);
}

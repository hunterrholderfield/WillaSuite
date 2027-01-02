import { browser } from "./browser";
import { desktop } from "./desktop";
import type { Host } from "./host";

export const host: Host = "__TAURI_INTERNALS__" in window ? desktop : browser;
export const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

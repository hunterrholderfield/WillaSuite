/** Lets tests use the bundled fonts, which the app fetches, from disk. */
import { readFile } from "node:fs/promises";
import { fontSource, loadBundled } from "../src/text/fonts";

export const useDiskFonts = async () => {
  fontSource.read = async (file) => new Uint8Array(await readFile(`public/fonts/${file}`));
  await loadBundled();
};

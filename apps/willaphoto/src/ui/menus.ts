import { host } from "../host";
import { addToAlbum, ask, attempt, reset, takeFromAlbum } from "../state/actions";
import { openInShop } from "../state/darkroom";
import { get, targets } from "../state/store";
import { keysFor, run } from "./commands";
import type { Item } from "./controls";

const command = (label: string, name = label, off = false): Item => ({
  label,
  keys: keysFor(name),
  run: () => run(name),
  off,
});

/** What can be done with the picked photos. */
export const photoMenu = (): (Item | null)[] => {
  const s = get(),
    ids = targets(s),
    one = ids.length === 1,
    { place } = s,
    album = place.kind === "album" ? s.albums.find((a) => a.id === place.id) : undefined,
    byHand = s.albums.filter((a) => !a.rule && a.id !== album?.id).slice(0, 8),
    id = ids[0];
  return [
    ...(s.screen === "edit" ? [] : [command("Edit"), command("Compare")]),
    command("Export…", "Export"),
    {
      label: "Open a copy in WillaShop",
      off: !one || !host.desktop,
      run: () => void openInShop(id),
    },
    null,
    command("Copy edits"),
    command("Paste edits", "Paste edits", !s.copied),
    {
      label: "Reset edits",
      off: !ids.some((i) => s.photos.get(i)?.edited),
      run: () => reset(ids),
    },
    command("Another version", "Another version", !one),
    null,
    command("Rotate left"),
    command("Rotate right"),
    null,
    ...byHand.map(
      (a): Item => ({
        label: `Add to ${a.name}`,
        run: () => addToAlbum(a.id, ids),
      }),
    ),
    {
      label: "New album with these…",
      run: () =>
        ask({ kind: "album", album: { id: 0, name: "", rule: null, photos: [] }, add: ids }),
    },
    ...(album && !album.rule
      ? [{ label: `Take out of ${album.name}`, run: () => takeFromAlbum(album.id, ids) }]
      : []),
    null,
    {
      label: "Show the file",
      off: !one || !host.desktop,
      run: () => void attempt(() => host.showInFolder(id)),
    },
    { ...command("Remove…", "Remove from the library"), danger: true },
  ];
};

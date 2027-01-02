import { Willa } from "@willasuite/mascot";
import { Button, IconButton } from "@willasuite/ui";
import {
  Columns2,
  Ellipsis,
  Grid2x2,
  Image,
  Redo2,
  SlidersHorizontal,
  Undo2,
  Upload,
} from "lucide-react";
import { host } from "../host";
import { ask, attempt, show } from "../state/actions";
import { get, type Screen, targets, useApp } from "../state/store";
import { keysFor, run } from "./commands";
import { useMenu } from "./controls";

const screens: { id: Screen; name: string; keys: string; icon: typeof Image }[] = [
  { id: "grid", name: "Grid", keys: "G", icon: Grid2x2 },
  { id: "one", name: "Photo", keys: "Enter", icon: Image },
  { id: "compare", name: "Compare", keys: "C", icon: Columns2 },
  { id: "edit", name: "Edit", keys: "E", icon: SlidersHorizontal },
];

export function TopBar() {
  const screen = useApp((s) => s.screen),
    any = useApp((s) => s.photos.size > 0),
    undo = useApp((s) => s.undo.at(-1)?.label),
    redo = useApp((s) => s.redo.at(-1)?.label),
    ready = useApp((s) => targets(s).length > 0),
    { menu, openMenu } = useMenu();
  return (
    <header className="topbar">
      <Willa variant="willaphoto" size={34} crop="head" badge />
      <h1>WillaPhoto</h1>
      <div className="screens" role="tablist" aria-label="View">
        {screens.map(({ id, name, keys, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={screen === id}
            disabled={!any && id !== "grid"}
            title={`${name} (${keys})`}
            onClick={() => show(id)}
          >
            <Icon aria-hidden="true" />
            {name}
          </button>
        ))}
      </div>
      <IconButton
        label={undo ? `Undo ${undo.toLowerCase()} (${keysFor("Undo")})` : "Undo"}
        disabled={!undo}
        onClick={() => run("Undo")}
      >
        <Undo2 />
      </IconButton>
      <IconButton
        label={redo ? `Redo ${redo.toLowerCase()} (${keysFor("Redo")})` : "Redo"}
        disabled={!redo}
        onClick={() => run("Redo")}
      >
        <Redo2 />
      </IconButton>
      <Button variant="primary" disabled={!ready} onClick={() => run("Export")}>
        <Upload className="inline" aria-hidden="true" /> Export
      </Button>
      <IconButton
        label="More"
        onClick={(e) =>
          openMenu(e, [
            { label: "Add a folder…", run: () => void attempt(host.addFolder) },
            {
              label: "Copy photos from a camera or card…",
              off: !host.desktop,
              run: () => ask({ kind: "copyIn" }),
            },
            {
              label: "Look for new photos",
              off: !get().roots.length,
              run: () => void attempt(host.refresh),
            },
            null,
            { label: "Settings…", keys: keysFor("Settings"), run: () => ask({ kind: "settings" }) },
            {
              label: "Keyboard shortcuts",
              keys: keysFor("All shortcuts"),
              run: () => ask({ kind: "keys" }),
            },
          ])
        }
      >
        <Ellipsis />
      </IconButton>
      {menu}
    </header>
  );
}

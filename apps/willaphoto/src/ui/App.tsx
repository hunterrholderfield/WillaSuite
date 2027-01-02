import { Button, useTheme, useToast } from "@willasuite/ui";
import { Component, type ReactNode, useEffect } from "react";
import { host } from "../host";
import { nameOf } from "../model/library";
import { clearFilter, start } from "../state/actions";
import { watchThumbs } from "../state/darkroom";
import { currentPhoto, set, useApp, visible } from "../state/store";
import { onKey } from "./commands";
import { Dialogs } from "./dialogs/Dialogs";
import { EditView } from "./edit/EditView";
import { FilterBar } from "./library/FilterBar";
import { Grid } from "./library/Grid";
import { InfoPanel } from "./library/Info";
import { Compare, One } from "./library/Look";
import { Sidebar } from "./library/Sidebar";
import { StatusBar } from "./StatusBar";
import { TopBar } from "./TopBar";
import { Welcome } from "./Welcome";

let started = false;

/** Everything is saved at once, so starting the window again loses nothing. */
export class Safe extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main className="welcome">
        <h2>Something went wrong</h2>
        <p>Your photos and edits are safe.</p>
        <Button variant="primary" onClick={() => location.reload()}>
          Start again
        </Button>
      </main>
    );
  }
}

function Empty() {
  const filtered = useApp((s) => s.filter.text !== "" || visible(s).length === 0);
  return (
    <div className="grid empty">
      <p>No photos match.</p>
      {filtered && <Button onClick={clearFilter}>Clear the filter</Button>}
    </div>
  );
}

function Library() {
  const screen = useApp((s) => s.screen),
    none = useApp((s) => visible(s).length === 0);
  return (
    <div className="library">
      <Sidebar />
      <div className="middle">
        {screen === "grid" && <FilterBar />}
        {screen === "grid" && (none ? <Empty /> : <Grid />)}
        {screen === "one" && <One />}
        {screen === "compare" && <Compare />}
      </div>
      <InfoPanel />
    </div>
  );
}

export function App() {
  const toast = useToast(),
    ready = useApp((s) => s.ready),
    theme = useApp((s) => s.settings.theme),
    none = useApp((s) => s.photos.size === 0),
    editing = useApp((s) => s.screen === "edit"),
    notes = useApp((s) => s.notes),
    dropping = useApp((s) => s.dropping),
    name = useApp((s) => currentPhoto(s)?.path);
  useTheme(theme);

  useEffect(() => {
    if (!started) {
      started = true;
      void start();
      watchThumbs();
    }
    window.addEventListener("keydown", onKey);
    // The browser's own menu has nothing to offer here, except in text fields.
    const quiet = (e: Event) => {
      if (!(e.target as Element).closest("input, textarea")) e.preventDefault();
    };
    window.addEventListener("contextmenu", quiet);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("contextmenu", quiet);
    };
  }, []);

  useEffect(() => {
    if (!notes.length) return;
    for (const n of notes) toast(n.text, n.bad ? "error" : "info");
    set({ notes: [] });
  }, [notes, toast]);

  useEffect(() => {
    host.setTitle(editing && name ? `${nameOf(name)} - WillaPhoto` : "WillaPhoto");
  }, [editing, name]);

  return (
    <div className="app">
      <TopBar />
      {ready && (none ? <Welcome /> : editing ? <EditView /> : <Library />)}
      <StatusBar />
      <Dialogs />
      {dropping && (
        <div className="dropping">
          <p>Drop photos or folders to add them</p>
        </div>
      )}
    </div>
  );
}

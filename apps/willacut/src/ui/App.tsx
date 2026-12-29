import "./app.css";
import "./panels.css";
import "./timeline.css";
import "./viewer.css";
import { Dialogs } from "./Dialogs";
import { Inspector } from "./Inspector";
import { Library } from "./Library";
import { Timeline } from "./Timeline";
import { Viewer } from "./Viewer";

export function App() {
  return (
    <div className="app">
      <header className="top" />
      <main>
        <Library />
        <Viewer />
        <Inspector />
      </main>
      <Timeline />
      <Dialogs />
    </div>
  );
}

import type { WillaApp } from "@willasuite/catalog";
import { AppTag } from "@willasuite/ui";
import type { CSSProperties } from "react";
import { Mascot } from "./mascot";
import type { HubState } from "./useHub";

/** How far apart the tags hang, as a fraction of the window. More apps hang closer. */
const pitch = (count: number) => Math.min(0.29, 0.94 / count);

/**
 * Where a tag hangs on the collar. The collar is an ellipse 130% as wide as the window,
 * so a tag's height on it depends only on its horizontal fraction.
 */
function hang(index: number, count: number): CSSProperties {
  const offset = (index - (count - 1) / 2) * pitch(count);
  return {
    left: `${50 + offset * 100}%`,
    "--rise": Math.sqrt(1 - (offset / 0.65) ** 2).toFixed(4),
  } as CSSProperties;
}

interface CollarProps {
  apps: WillaApp[];
  hub: HubState;
  /** The user picked an app that is not on this computer. */
  onMissing: (app: WillaApp) => void;
}

/** Willa's collar. Every app that can be opened hangs from it as a tag. */
export function Collar({ apps, hub, onMissing }: CollarProps) {
  return (
    <section
      className="rug"
      aria-label="Apps"
      style={{ "--pitch": `${pitch(apps.length) * 100}vw` } as CSSProperties}
    >
      <div className="collar" aria-hidden="true" />
      <ul className="tags">
        {apps.map((app, index) => {
          const status = hub.apps.find((s) => s.id === app.id);
          const starting = hub.starting.has(app.id);
          const missing = hub.ready && !status?.path;
          const note = starting
            ? "Opening…"
            : missing
              ? "Not installed"
              : status?.running
                ? "Running"
                : app.summary;
          return (
            <li key={app.id} style={hang(index, apps.length)} className={missing ? "missing" : ""}>
              <AppTag
                color={app.color}
                swinging={starting}
                aria-label={missing ? `${app.name}, not installed` : `Open ${app.name}`}
                disabled={!hub.ready}
                onClick={() => (missing ? onMissing(app) : void hub.launch(app.id))}
              >
                <Mascot variant={app.id} size={150} animated="hover" />
              </AppTag>
              <h2>{app.name}</h2>
              <p className={status?.running && !starting ? "running" : ""}>{note}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

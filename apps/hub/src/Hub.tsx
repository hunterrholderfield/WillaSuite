import { appById, apps, type WillaApp } from "@willasuite/catalog";
import { Button, Dialog, IconButton, Panel, useTheme } from "@willasuite/ui";
import { type CSSProperties, useState } from "react";
import { Collar } from "./Collar";
import { splitPath, timeAgo } from "./format";
import { Mascot } from "./mascot";
import { SettingsDialog } from "./SettingsDialog";
import { type HubState, useHub } from "./useHub";

export function Hub() {
  const hub = useHub();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [missing, setMissing] = useState<WillaApp | null>(null);
  useTheme(hub.settings.theme);

  // A planned app that is already on this computer can be opened like the others.
  const here = (app: WillaApp) =>
    app.stage === "building" || hub.apps.some((s) => s.id === app.id && s.path);
  const onCollar = apps.filter(here);
  const later = apps.filter((app) => !here(app));

  return (
    <>
      <header className="bar">
        <Mascot variant="willasuite" size={38} crop="head" />
        <h1>WillaSuite</h1>
        <Button onClick={() => void hub.openFiles()}>Open files…</Button>
        <IconButton label="Settings" onClick={() => setSettingsOpen(true)}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M3 6h7M15 6h2M3 14h2M10 14h7" />
            <circle cx="12.5" cy="6" r="2.2" />
            <circle cx="7.5" cy="14" r="2.2" />
          </svg>
        </IconButton>
      </header>

      <main>
        <Collar apps={onCollar} hub={hub} onMissing={setMissing} />
        <div className="below">
          <RecentFiles hub={hub} />
          {later.length > 0 && (
            <Panel title="Coming later">
              <ul className="later">
                {later.map((app) => (
                  <li key={app.id} style={{ "--app": app.color } as CSSProperties}>
                    <strong>{app.name}</strong>
                    <span>{app.summary}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </main>

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        apps={onCollar}
        hub={hub}
      />
      <Dialog
        open={missing !== null}
        title={`${missing?.name} is not installed`}
        onClose={() => setMissing(null)}
        footer={
          <>
            <Button
              onClick={async () => {
                if (missing && (await hub.chooseLocation(missing.id))) setMissing(null);
              }}
            >
              Choose its location…
            </Button>
            <Button variant="primary" onClick={() => void hub.openDownloads()}>
              Get the installer
            </Button>
          </>
        }
      >
        <p>
          Run the WillaSuite installer again and tick {missing?.name}. If you no longer have the
          installer, get it from the WillaSuite page. If you already have {missing?.name} on this
          computer, choose where it is.
        </p>
      </Dialog>

      {hub.dropping && (
        <div className="drop">
          <Mascot variant="willasuite" size={180} animated />
          <p>Drop it, and Willa fetches the right app</p>
        </div>
      )}
    </>
  );
}

function RecentFiles({ hub }: { hub: HubState }) {
  return (
    <Panel
      title="Recent files"
      actions={
        hub.recents.length > 0 && (
          <Button variant="plain" onClick={() => void hub.clearRecents()}>
            Clear list
          </Button>
        )
      }
    >
      {hub.recents.length === 0 ? (
        <p className="empty">
          Files you open in any Willa app show up here. You can also drop a file anywhere on this
          window to open it.
        </p>
      ) : (
        <ul className="recents">
          {hub.recents.map((file) => {
            const { name, folder } = splitPath(file.path);
            const app = appById(file.appId);
            return (
              <li key={`${file.appId}:${file.path}`}>
                <button
                  type="button"
                  title={file.path}
                  style={{ "--app": app?.color } as CSSProperties}
                  onClick={() => void hub.launch(file.appId, [file.path])}
                >
                  <strong>{name}</strong>
                  <span className="folder">{folder}</span>
                  <span>{app?.name}</span>
                  <time dateTime={new Date(file.openedAt).toISOString()}>
                    {timeAgo(file.openedAt)}
                  </time>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

import type { WillaApp } from "@willasuite/catalog";
import { Button, Dialog, Segmented, Switch } from "@willasuite/ui";
import type { HubState } from "./useHub";

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  apps: WillaApp[];
  hub: HubState;
}

export function SettingsDialog({ open, onClose, apps, hub }: SettingsDialogProps) {
  const { settings } = hub;
  return (
    <Dialog open={open} title="Settings" onClose={onClose}>
      <Segmented
        label="Appearance"
        value={settings.theme}
        options={[
          { value: "system", label: "Match system" },
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
        ]}
        onChange={(theme) => void hub.savePreferences({ theme })}
      />
      <Switch
        label="Minimize WillaSuite when an app opens"
        checked={settings.minimizeAfterLaunch}
        onChange={(minimizeAfterLaunch) => void hub.savePreferences({ minimizeAfterLaunch })}
      />
      <section className="locations">
        <h3>App locations</h3>
        <ul>
          {apps.map((app) => {
            const path = hub.apps.find((s) => s.id === app.id)?.path;
            return (
              <li key={app.id}>
                <div>
                  <strong>{app.name}</strong>
                  <span title={path ?? undefined}>{path ?? "Not found on this computer"}</span>
                </div>
                {settings.locations[app.id] && (
                  <Button
                    variant="plain"
                    aria-label={`Find ${app.name} automatically`}
                    onClick={() => void hub.forgetLocation(app.id)}
                  >
                    Find automatically
                  </Button>
                )}
                <Button
                  aria-label={`Choose where ${app.name} is`}
                  onClick={() => void hub.chooseLocation(app.id)}
                >
                  Choose…
                </Button>
              </li>
            );
          })}
        </ul>
      </section>
      <p className="about">
        WillaSuite is open source under the MIT License, made by{" "}
        <button type="button" className="link" onClick={() => void hub.openWebsite()}>
          ANOMALIZING
        </button>
        .
      </p>
    </Dialog>
  );
}

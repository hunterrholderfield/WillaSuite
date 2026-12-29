import { appById } from "@willasuite/catalog";
import { useToast } from "@willasuite/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import * as desktop from "./desktop";

const EMPTY: desktop.Snapshot = {
  apps: [],
  recents: [],
  settings: { theme: "system", minimizeAfterLaunch: false, locations: {} },
};

/** How long a tag swings after a launch. Apps do not report when their window is up. */
const SWING_MS = 2500;

export const nameOf = (id: string) => appById(id)?.name ?? id;

/** The hub's state and everything the user can do with it. */
export function useHub() {
  const toast = useToast();
  const [state, setState] = useState(EMPTY);
  const [ready, setReady] = useState(false);
  const [starting, setStarting] = useState<ReadonlySet<string>>(new Set());
  const [dropping, setDropping] = useState(false);
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    if (!desktop.onDesktop()) return setReady(true);
    const request = ++latest.current;
    try {
      const next = await desktop.snapshot();
      if (request === latest.current) setState(next);
    } catch (error) {
      toast(String(error), "error");
    }
    setReady(true);
  }, [toast]);

  /** Runs an action, shows its error if it fails, and reloads. */
  const run = useCallback(
    async <T>(action: () => Promise<T>): Promise<T | undefined> => {
      if (!desktop.onDesktop()) {
        toast("This works in the WillaSuite desktop app, not in a browser.");
        return undefined;
      }
      try {
        return await action();
      } catch (error) {
        toast(String(error), "error");
        return undefined;
      } finally {
        await refresh();
      }
    },
    [refresh, toast],
  );

  const settle = useCallback((ids: string[]) => {
    setStarting((now) => new Set([...now].filter((id) => !ids.includes(id))));
  }, []);
  const swing = useCallback(
    (ids: string[]) => {
      setStarting((now) => new Set([...now, ...ids]));
      setTimeout(() => settle(ids), SWING_MS);
    },
    [settle],
  );

  const launch = useCallback(
    (id: string, files?: string[]) =>
      run(async () => {
        // Before the launch, because an app that fails can report it before this returns.
        swing([id]);
        try {
          await desktop.launchApp(id, files);
        } catch (error) {
          settle([id]);
          throw error;
        }
      }),
    [run, settle, swing],
  );

  const report = useCallback(
    (opened: desktop.Opened | null) => {
      if (!opened) return;
      swing(opened.launched);
      const [first, ...others] = opened.skipped;
      if (!first) return;
      const more = others.length > 0 ? ` ${others.length} more could not be opened either.` : "";
      toast(`${first.name} was not opened: ${first.reason}.${more}`, "error");
    },
    [swing, toast],
  );

  useEffect(() => {
    void refresh();
    if (!desktop.onDesktop()) return;
    // Apps can be installed, and files opened, while the hub is in the background.
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    const listeners = [
      desktop.onAppExited(({ id, failed }) => {
        settle([id]);
        if (failed) toast(`${nameOf(id)} closed right after it started.`, "error");
        void refresh();
      }),
      desktop.onFileDrop({
        hovering: setDropping,
        dropped: (paths) => void run(async () => report(await desktop.openFiles(paths))),
      }),
    ];
    return () => {
      window.removeEventListener("focus", onFocus);
      for (const listener of listeners) void listener.then((stop) => stop());
    };
  }, [refresh, run, report, settle, toast]);

  return {
    ...state,
    ready,
    starting,
    dropping,
    launch,
    openFiles: () => run(async () => report(await desktop.chooseFiles())),
    chooseLocation: (id: string) =>
      run(async () => {
        const chosen = await desktop.chooseAppLocation(id);
        if (chosen) toast(`${nameOf(id)} is ready to open.`);
        return chosen;
      }),
    forgetLocation: (id: string) => run(() => desktop.forgetAppLocation(id)),
    savePreferences: (change: Partial<desktop.Settings>) => {
      const next = { ...state.settings, ...change };
      setState((now) => ({ ...now, settings: next }));
      return run(() => desktop.savePreferences(next.theme, next.minimizeAfterLaunch));
    },
    clearRecents: () => run(desktop.clearRecents),
    openWebsite: () => run(desktop.openWebsite),
    openDownloads: () => run(desktop.openDownloads),
  };
}

export type HubState = ReturnType<typeof useHub>;

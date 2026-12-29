import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@willasuite/ui";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Snapshot } from "./desktop";
import { splitPath, timeAgo } from "./format";
import { Hub } from "./Hub";

let state: Snapshot;
let replies: Record<string, (args: unknown) => unknown>;
const calls = vi.fn();

beforeEach(() => {
  state = {
    apps: [
      { id: "willashop", path: "/usr/bin/willashop", running: false },
      { id: "willadraw", path: null, running: false },
      { id: "willaeffects", path: "/usr/bin/willaeffects", running: true },
    ],
    recents: [{ appId: "willashop", path: "/home/w/beach.png", openedAt: Date.now() }],
    settings: { theme: "system", minimizeAfterLaunch: false, locations: {} },
  };
  replies = { snapshot: () => state };
  mockWindows("main");
  Object.assign(globalThis, { isTauri: true });
  mockIPC(
    (command, args) => {
      if (command !== "snapshot") calls(command, args);
      return replies[command]?.(args);
    },
    { shouldMockEvents: true },
  );
  // jsdom has no layout, so it may not implement modal dialogs.
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
  };
});

afterEach(() => {
  cleanup();
  calls.mockClear();
});

const show = () =>
  render(
    <ToastProvider>
      <Hub />
    </ToastProvider>,
  );

test("opens an installed app and shows which one is running", async () => {
  show();
  await userEvent.click(await screen.findByRole("button", { name: "Open WillaShop" }));
  expect(calls).toHaveBeenCalledWith("launch_app", { id: "willashop", files: [] });
  expect(await screen.findByText("Opening…")).toBeTruthy();
  expect(screen.getByText("Running")).toBeTruthy();
});

test("offers to locate an app that is not installed instead of launching it", async () => {
  replies.choose_app_location = () => {
    state = {
      ...state,
      apps: state.apps.map((a) => ({ ...a, path: a.path ?? "/opt/willadraw" })),
    };
    return true;
  };
  show();
  await userEvent.click(await screen.findByRole("button", { name: "WillaDraw, not installed" }));
  await userEvent.click(screen.getByText("Choose its location…"));
  expect(calls).toHaveBeenCalledExactlyOnceWith("choose_app_location", { id: "willadraw" });
  expect(await screen.findByRole("button", { name: "Open WillaDraw" })).toBeTruthy();
  expect(screen.queryByText("WillaDraw is not installed")).toBeNull();
});

test("opens the download page for an app that is not installed", async () => {
  show();
  await userEvent.click(await screen.findByRole("button", { name: "WillaDraw, not installed" }));
  await userEvent.click(screen.getByText("Get the installer"));
  expect(calls).toHaveBeenCalledExactlyOnceWith("open_downloads", {});
});

test("opens a recent file in its app", async () => {
  show();
  await userEvent.click(await screen.findByRole("button", { name: /beach\.png/ }));
  expect(calls).toHaveBeenCalledWith("launch_app", {
    id: "willashop",
    files: ["/home/w/beach.png"],
  });
});

test("shows why a launch failed", async () => {
  replies.launch_app = () => Promise.reject("WillaShop did not start: no permission");
  show();
  await userEvent.click(await screen.findByRole("button", { name: "Open WillaShop" }));
  expect(await screen.findByText("WillaShop did not start: no permission")).toBeTruthy();
  expect(screen.queryByText("Opening…")).toBeNull();
});

test("says which files no app could open", async () => {
  replies.choose_files = () => ({
    launched: [],
    skipped: [
      { name: "a.txt", reason: "no Willa app opens this kind of file yet" },
      { name: "b.txt", reason: "no Willa app opens this kind of file yet" },
    ],
  });
  show();
  await userEvent.click(await screen.findByText("Open files…"));
  expect(await screen.findByText(/a\.txt was not opened.*1 more/)).toBeTruthy();
});

test("saves and applies the theme", async () => {
  replies.save_preferences = (args) => {
    state = { ...state, settings: { ...state.settings, ...(args as object) } };
  };
  show();
  await userEvent.click(await screen.findByRole("button", { name: "Settings" }));
  await userEvent.click(screen.getByRole("radio", { name: "Dark", hidden: true }));
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe("dark"));
  expect(calls).toHaveBeenCalledWith("save_preferences", {
    theme: "dark",
    minimizeAfterLaunch: false,
  });
});

test("formats paths and times", () => {
  expect(splitPath("C:\\Users\\w\\a.png")).toEqual({ name: "a.png", folder: "C:\\Users\\w" });
  expect(splitPath("/a.png")).toEqual({ name: "a.png", folder: "/" });
  const now = Date.UTC(2026, 11, 29, 12);
  expect(timeAgo(now - 20_000, now)).toBe("just now");
  expect(timeAgo(now - 5 * 60_000, now)).toBe("5 minutes ago");
  expect(timeAgo(now - 24 * 3_600_000, now)).toBe("yesterday");
  expect(timeAgo(now - 30 * 24 * 3_600_000, now)).toBe("Nov 29, 2026");
});

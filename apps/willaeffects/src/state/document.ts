import { lowerThird, makeProject, titleCard } from "../engine/factory";
import {
  confirmBox,
  desktop,
  type PickedFile,
  pickFiles,
  pickSavePath,
  readPath,
  recordRecent,
  writeOut,
} from "../engine/files";
import { MEDIA_EXTENSIONS, media } from "../engine/media";
import {
  clearRecovery,
  loadRecovery,
  PROJECT_EXTENSION,
  packProject,
  saveRecovery,
  unpackProject,
} from "../engine/project";
import type { Project } from "../engine/types";
import { importFiles } from "./actions";
import { stop } from "./playback";
import { get, loadProject, notify, set, useStore } from "./store";

const FILTER = { name: "WillaEffects project", extensions: [PROJECT_EXTENSION] };
const isDirty = () => get().project !== get().saved;

/** Asks before throwing away unsaved work. */
export const okToLeave = async () =>
  !isDirty() || confirmBox("You have unsaved changes. Discard them?");

async function open(
  project: Project,
  blobs: Map<string, Blob>,
  path: string | null,
  unsaved = false,
) {
  stop();
  media.clear();
  const missing: string[] = [];
  for (const a of project.assets) {
    const blob = blobs.get(a.id);
    try {
      if (blob) await media.put(a, blob);
      else missing.push(a.name);
    } catch {
      missing.push(a.name);
    }
  }
  loadProject(project, path, unsaved);
  if (missing.length)
    notify(`These files are missing or could not be read: ${missing.join(", ")}`, true);
}

export async function newProject(kind: "blank" | "title" | "lower-third") {
  if (!(await okToLeave())) return;
  await open(
    kind === "title" ? titleCard() : kind === "lower-third" ? lowerThird() : makeProject(),
    new Map(),
    null,
  );
  if (kind === "blank") set({ dialog: "scene" });
}

async function openFile(file: PickedFile) {
  const { project, blobs } = await unpackProject(new Uint8Array(await file.blob.arrayBuffer()));
  project.name = file.name.replace(/\.willaeffects$/i, "");
  await open(project, blobs, file.path);
  if (file.path) remember(file.path);
}

/** The recent files list is a convenience, so a problem with it never gets in the way. */
const remember = (path: string) => {
  recordRecent(path).catch((e) => console.warn("Recent files:", e));
};

export async function openProject() {
  if (!(await okToLeave())) return;
  try {
    const [file] = await pickFiles([FILTER], false);
    if (file) await openFile(file);
  } catch (e) {
    notify(message(e), true);
  }
}

/** Opens a project, or places media in the current one, for files handed over by the system or the hub. */
export async function openPaths(paths: string[]) {
  try {
    const project = paths.find((p) => p.toLowerCase().endsWith(`.${PROJECT_EXTENSION}`));
    if (project) {
      if (await okToLeave()) await openFile(await readPath(project));
    } else {
      await importFiles(await Promise.all(paths.map(readPath)), true);
      set({ dialog: null });
    }
  } catch (e) {
    notify(message(e), true);
  }
}

export async function saveProject(as = false) {
  try {
    const before = get().project;
    const path =
      (!as && get().filePath) ||
      (await pickSavePath(`${before.name}.${PROJECT_EXTENSION}`, FILTER));
    if (!path) return;
    const project = get().project;
    await writeOut(path, await packProject(project, media), "application/zip");
    set({ saved: project, filePath: desktop ? path : null });
    if (desktop) {
      const name = path
        .split(/[\\/]/)
        .pop()!
        .replace(/\.willaeffects$/i, "");
      const same = get().project === project;
      const renamed = { ...get().project, name };
      set(same ? { project: renamed, saved: renamed } : { project: renamed });
      remember(path);
    }
    notify("Project saved.");
  } catch (e) {
    notify(`The project was not saved. ${message(e)}`, true);
  }
}

export async function importMedia(place = false) {
  try {
    await importFiles(
      await pickFiles([{ name: "Images, video and sound", extensions: MEDIA_EXTENSIONS }], true),
      place,
    );
  } catch (e) {
    notify(message(e), true);
  }
}

/** Tauri rejects with plain strings, browsers with errors. */
export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Offers the last unsaved project after a crash and keeps a fresh copy from then on. */
export async function startRecovery(): Promise<{
  name: string;
  restore: () => Promise<void>;
} | null> {
  const found = await loadRecovery().catch(() => null);
  let timer: ReturnType<typeof setTimeout>;
  let failed = false;
  useStore.subscribe((s, old) => {
    if (s.project === old.project && s.saved === old.saved) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (get().playing) return;
      const job = isDirty() ? saveRecovery(get().project, media) : clearRecovery();
      job.catch(() => {
        if (!failed) notify("Automatic backup is not working. Save your project often.", true);
        failed = true;
      });
    }, 3000);
  });
  return (
    found && {
      name: found.project.name,
      restore: () => open(found.project, found.blobs, null, true),
    }
  );
}

import { makeProject, makeSequence } from "../core/factory";
import { mediaPlaces, PROJECT_EXTENSION, readProject, writeProject } from "../core/project";
import { sequenceLength } from "../core/time";
import type { MediaRef, Project, Sequence } from "../core/types";
import { loadFonts } from "../engine/compositor";
import {
  baseName,
  confirmBox,
  desktop,
  fileAt,
  type MediaFile,
  pickFiles,
  pickSavePath,
  recordRecent,
  writeWhole,
} from "../engine/files";
import { MEDIA_EXTENSIONS, media } from "../engine/media";
import { importFiles } from "./actions";
import { forget, keep, type Recovery, recall } from "./recovery";
import { activeSequence, edit, get, loadProject, notify, set, useStore } from "./store";
import { pause } from "./transport";

const FILTER = { name: "WillaCut project", extensions: [PROJECT_EXTENSION] };
const MAX_PROJECT = 200e6;
const isDirty = () => get().project !== get().saved;
const isProject = (name: string) => name.toLowerCase().endsWith(`.${PROJECT_EXTENSION}`);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Asks before throwing away unsaved work. */
export const okToLeave = async () =>
  !isDirty() || confirmBox("You have unsaved changes. Discard them?");

/** The recent files list is a convenience, so a problem with it never gets in the way. */
const remember = (path: string) => {
  recordRecent(path).catch((e) => console.warn("Recent files:", e));
};

export async function newProject(shape?: Partial<Sequence>) {
  if (!(await okToLeave())) return;
  pause();
  media.clear();
  const project = makeProject();
  if (shape)
    project.sequences = [makeSequence({ ...shape, match: "rate", id: project.activeSequenceId })];
  loadProject(project, null);
}

/** Opens the files behind a project's media and lists the ones that are missing. */
async function connect(project: Project, savedAt: string | null, openedAt: string | null) {
  const found = new Map<string, string>();
  const offline: string[] = [];
  const unreadable: Record<string, string> = {};
  await Promise.all(
    project.media.map(async (m) => {
      for (const path of m.path && desktop ? mediaPlaces(m.path, savedAt, openedAt) : []) {
        const file = await fileAt(path).catch(() => null);
        if (!file) continue;
        try {
          await media.attach(m, file);
          found.set(m.id, path);
          return;
        } catch (e) {
          unreadable[m.id] ??= message(e);
        }
      }
      offline.push(m.id);
    }),
  );
  // Another project may have been opened in the meantime.
  if (!project.media.length || get().project.media[0]?.id !== project.media[0].id) return;
  if (project.media.some((m) => found.has(m.id) && found.get(m.id) !== m.path)) {
    const move = (p: Project): Project => ({
      ...p,
      media: p.media.map((m) => ({ ...m, path: found.get(m.id) ?? m.path })),
    });
    const s = get();
    const moved = move(s.project);
    set({ project: moved, saved: s.saved === s.project ? moved : s.saved });
  }
  const dialog = offline.length ? "relink" : get().dialog;
  set({ offline, unreadable, redraw: get().redraw + 1, dialog });
}

async function openText(text: string, path: string | null, unsaved = false) {
  const { project, savedAt } = readProject(text);
  if (path) project.name = baseName(path).replace(/\.willacut$/i, "");
  pause();
  media.clear();
  loadProject(project, path, unsaved);
  await connect(project, savedAt, path);
}

async function openFile(file: MediaFile) {
  if (file.size > MAX_PROJECT) throw new Error("This file is too large to be a WillaCut project.");
  await openText(new TextDecoder().decode(await file.read(0, file.size)), file.path);
  if (file.path) remember(file.path);
}

export async function openProject() {
  if (!(await okToLeave())) return;
  try {
    const [file] = await pickFiles([FILTER], false);
    if (file) await openFile(file);
  } catch (e) {
    notify(message(e), true);
  }
}

/**
 * Opens a project among the files, if there is one, and otherwise hands them to `place`. Used for
 * files dropped on the window and files handed over by the hub or the system.
 */
export async function receive(files: MediaFile[], place: (files: MediaFile[]) => unknown) {
  try {
    const project = files.find((f) => isProject(f.name));
    if (project) {
      if (await okToLeave()) await openFile(project);
    } else {
      set({ dialog: null });
      await place(files);
    }
  } catch (e) {
    notify(message(e), true);
  }
}

export async function openPaths(paths: string[]) {
  try {
    await receive(await Promise.all(paths.map(fileAt)), importFiles);
  } catch (e) {
    notify(message(e), true);
  }
}

export async function saveProject(as = false) {
  try {
    const path =
      (!as && get().filePath) ||
      (await pickSavePath(`${get().project.name}.${PROJECT_EXTENSION}`, FILTER));
    if (!path) return;
    const before = get().project;
    const project = desktop
      ? { ...before, name: baseName(path).replace(/\.willacut$/i, "") }
      : before;
    await writeWhole(
      path,
      new TextEncoder().encode(writeProject(project, desktop ? path : null)),
      "application/json",
    );
    // Edits made while the file was being written stay unsaved.
    if (get().project === before) set({ project, saved: project });
    else set({ project: { ...get().project, name: project.name }, saved: project });
    set({ filePath: desktop ? path : null });
    if (desktop) remember(path);
    notify("Project saved.");
  } catch (e) {
    notify(`The project was not saved. ${message(e)}`, true);
  }
}

/* ---- Missing media ---- */

/** Lets the person point to missing files. Others among the chosen files are matched by name. */
export async function relink(ref: MediaRef) {
  let files: MediaFile[];
  try {
    files = await pickFiles([{ name: "Media", extensions: MEDIA_EXTENSIONS }], true);
  } catch (e) {
    return notify(message(e), true);
  }
  const missing = get().project.media.filter((m) => get().offline.includes(m.id));
  const pairs = new Map<MediaRef, MediaFile>();
  for (const m of missing) {
    const same = files.filter((f) => f.name.toLowerCase() === m.name.toLowerCase());
    const hit = same.find((f) => f.size === m.size) ?? same[0];
    if (hit) pairs.set(m, hit);
  }
  if (files.length === 1 && !pairs.size) pairs.set(ref, files[0]);
  if (files.length && !pairs.size)
    return notify("None of these files has the name of a missing file.", true);
  const fixed: string[] = [];
  for (const [m, file] of pairs) {
    try {
      await media.attach(m, file);
      fixed.push(m.id);
      edit((p) => {
        const mine = p.media.find((x) => x.id === m.id);
        if (mine) Object.assign(mine, { path: file.path, name: file.name, size: file.size });
      }, "relink");
    } catch (e) {
      notify(message(e), true);
    }
  }
  const offline = get().offline.filter((id) => !fixed.includes(id));
  const unreadable = Object.fromEntries(
    Object.entries(get().unreadable).filter(([id]) => offline.includes(id)),
  );
  set({ offline, unreadable, redraw: get().redraw + 1, dialog: offline.length ? "relink" : null });
}

/* ---- Unsaved work ---- */

/** Finds work left behind by a crash, then keeps a copy of unsaved work from here on. */
export async function startRecovery(): Promise<{
  name: string;
  restore: () => Promise<void>;
} | null> {
  let left: Recovery | null = null;
  try {
    left = await recall();
  } catch (e) {
    console.warn("Recovery:", e);
    return null;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  useStore.subscribe((s, before) => {
    if (s.project === before.project && s.saved === before.saved) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const { project, saved, filePath } = get();
      // An untouched new project is no reason to drop the copy from last time.
      const job =
        project !== saved
          ? keep({ text: writeProject(project, filePath), path: filePath })
          : sequenceLength(activeSequence(project)) || project.media.length
            ? forget()
            : null;
      job?.catch((e) => console.warn("Recovery:", e));
    }, 1500);
  });
  if (!left) return null;
  const { text, path } = left;
  try {
    const { project } = readProject(text);
    return {
      name: project.name,
      restore: async () => {
        if (!(await okToLeave())) return;
        await openText(text, path, true);
      },
    };
  } catch {
    return null;
  }
}

export const discardRecovery = () => forget().catch(() => {});

/** Titles draw with a stand-in font until theirs has loaded, so draw again when it has. */
export function watchFonts() {
  let last: Sequence | null = null;
  const check = () => {
    const seq = activeSequence(get().project);
    if (seq !== last) void loadFonts(seq);
    last = seq;
  };
  document.fonts.addEventListener("loadingdone", () => set({ redraw: get().redraw + 1 }));
  check();
  useStore.subscribe(check);
}

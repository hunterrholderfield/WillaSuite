import { type PointerEvent, useMemo, useRef, useState } from "react";
import { uid } from "../../core/factory";
import type { Bin, MediaRef } from "../../core/types";
import { confirmBox, pickFiles } from "../../engine/files";
import { MEDIA_EXTENSIONS } from "../../engine/media";
import { importFiles, type PlaceMode, placeMedia, removeMedia } from "../../state/actions";
import { dragFromPanel } from "../../state/drag";
import { edit, get, notify, set, useStore } from "../../state/store";
import { Icon, IconButton } from "../controls";
import { matches, Search } from "./parts";
import { Thumb } from "./Thumb";
import { usePref } from "./usePref";

export async function chooseMedia() {
  try {
    const files = await pickFiles([{ name: "Media", extensions: MEDIA_EXTENSIONS }], true);
    if (files.length) await importFiles(files);
  } catch (e) {
    notify(`The files could not be opened. ${e instanceof Error ? e.message : e}`, true);
  }
}

export function openInViewer(item: MediaRef) {
  set({ sourceId: item.id, sourceTime: item.mark.in ?? 0, viewer: "source", shuttle: 0 });
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function clock(seconds: number) {
  const s = Math.round(seconds);
  const mmss = `${Math.floor(s / 60) % 60}:${String(s % 60).padStart(2, "0")}`;
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mmss.padStart(5, "0")}` : mmss;
}

function facts(m: MediaRef): string {
  const parts = [];
  if (m.kind !== "image") parts.push(clock(m.duration));
  if (m.kind !== "audio") parts.push(`${m.width}×${m.height}`);
  if (m.fps) parts.push(`${Math.round(m.fps * 100) / 100} fps`);
  if (m.kind === "audio") parts.push("Sound");
  if (m.kind === "image") parts.push("Image");
  return parts.join("  ");
}

async function remove(ids: string[]) {
  if (!ids.length) return;
  const gone = new Set(ids);
  // A shot and its sound count once.
  const used = new Set(
    get().project.sequences.flatMap((s) =>
      [...s.video, ...s.audio].flatMap((t) =>
        t.clips.filter((c) => gone.has(c.mediaId ?? "")).map((c) => c.linkId ?? c.id),
      ),
    ),
  ).size;
  const text = `${count(used, "clip")} in your sequences ${used === 1 ? "uses" : "use"} ${
    ids.length === 1 ? "this file" : "these files"
  }. Remove from the project, together with the clips? The files on your disk stay.`;
  if (!used || (await confirmBox(text))) removeMedia(ids);
}

const moveTo = (ids: string[], binId: string | null) =>
  edit((p) => {
    for (const m of p.media) if (ids.includes(m.id)) m.binId = binId;
  });

function addBin(ids: string[]) {
  const id = uid();
  edit((p) => {
    const names = new Set(p.bins.map((b) => b.name));
    let n = p.bins.length + 1;
    while (names.has(`Bin ${n}`)) n++;
    p.bins.push({ id, name: `Bin ${n}` });
    for (const m of p.media) if (ids.includes(m.id)) m.binId = id;
  });
  return id;
}

export function MediaPanel() {
  const media = useStore((s) => s.project.media);
  const bins = useStore((s) => s.project.bins);
  const sequences = useStore((s) => s.project.sequences);
  const selected = useStore((s) => s.mediaSelection);
  const offline = useStore((s) => s.offline);
  const unreadable = useStore((s) => s.unreadable);
  const [query, setQuery] = useState("");
  const [view, setView] = usePref<"list" | "grid">("media-view", "list");
  const [closed, setClosed] = useState<string[]>([]);
  const [naming, setNaming] = useState<string | null>(null);
  const anchor = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const uses = useMemo(() => {
    const n = new Map<string, number>();
    for (const s of sequences)
      for (const t of [...s.video, ...s.audio])
        for (const c of t.clips) {
          // A shot and its sound count once.
          if (!c.mediaId || (t.kind === "audio" && c.linkId)) continue;
          n.set(c.mediaId, (n.get(c.mediaId) ?? 0) + 1);
        }
    return n;
  }, [sequences]);

  const found = query.trim() ? media.filter((m) => matches(query, m.name, m.kind)) : media;
  const inBin = (id: string | null) =>
    found.filter((m) => (bins.some((b) => b.id === m.binId) ? m.binId : null) === id);
  /** In the order shown, for ranges and arrow keys. */
  const shown = [
    ...inBin(null),
    ...bins.flatMap((b) => (closed.includes(b.id) && !query ? [] : inBin(b.id))),
  ];
  const missing = media.filter((m) => offline.includes(m.id)).length;

  const pick = (id: string, how: { shift: boolean; toggle: boolean }) => {
    const from = shown.findIndex((m) => m.id === anchor.current);
    if (how.shift && from >= 0) {
      const to = shown.findIndex((m) => m.id === id);
      set({
        mediaSelection: shown.slice(Math.min(from, to), Math.max(from, to) + 1).map((m) => m.id),
      });
      return;
    }
    anchor.current = id;
    const now = get().mediaSelection;
    if (!how.toggle) set({ mediaSelection: [id] });
    else set({ mediaSelection: now.includes(id) ? now.filter((x) => x !== id) : [...now, id] });
  };

  const press = (e: PointerEvent<HTMLElement>, m: MediaRef) => {
    if (e.button) return;
    const how = { shift: e.shiftKey, toggle: e.ctrlKey || e.metaKey };
    const ids = selected.includes(m.id) ? selected : [m.id];
    dragFromPanel(
      e,
      { type: "media", ids },
      ids.length > 1 ? count(ids.length, "file") : m.name,
      () => pick(m.id, how),
    );
    // Dropping on the timeline is handled there. Dropping on a bin is handled here.
    const { clientX: x, clientY: y, pointerId } = e;
    const target = (ev: globalThis.PointerEvent) =>
      Math.hypot(ev.clientX - x, ev.clientY - y) < 4
        ? null
        : (document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-bin]") ??
          null);
    const mark = (el: HTMLElement | null) => {
      for (const b of root.current?.querySelectorAll("[data-bin]") ?? [])
        b.classList.toggle("drop", b === el);
    };
    const move = (ev: globalThis.PointerEvent) => ev.pointerId === pointerId && mark(target(ev));
    const up = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      mark(null);
      const el = ev.type === "pointerup" ? target(ev) : null;
      if (el) moveTo(ids, el.dataset.bin || null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>, m: MediaRef) => {
    const cmd = e.ctrlKey || e.metaKey;
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (by) {
      stop();
      const next = shown[shown.indexOf(m) + by];
      if (!next) return;
      pick(next.id, { shift: e.shiftKey, toggle: false });
      root.current?.querySelector<HTMLElement>(`[data-media="${next.id}"]`)?.focus();
    } else if (e.key === "Enter") {
      stop();
      openInViewer(m);
    } else if (e.key === " " && !selected.includes(m.id)) {
      stop();
      pick(m.id, { shift: false, toggle: true });
    } else if (e.key === "Delete" || e.key === "Backspace") {
      stop();
      remove(selected.includes(m.id) ? selected : [m.id]);
    } else if (cmd && e.key.toLowerCase() === "a") {
      stop();
      set({ mediaSelection: shown.map((x) => x.id) });
    }
  };

  const files = (list: MediaRef[]) => (
    <div className={`files ${view}`} role="listbox" aria-multiselectable="true" aria-label="Files">
      {list.map((m) => {
        const lost = offline.includes(m.id);
        const n = uses.get(m.id) ?? 0;
        return (
          <div
            key={m.id}
            data-media={m.id}
            role="option"
            className="file"
            tabIndex={(selected[0] ?? shown[0]?.id) === m.id ? 0 : -1}
            aria-selected={selected.includes(m.id)}
            title={m.path ?? m.name}
            onPointerDown={(e) => press(e, m)}
            onDoubleClick={() => openInViewer(m)}
            onKeyDown={(e) => onKeyDown(e, m)}
          >
            <Thumb item={m} offline={lost} />
            <span className="file-text">
              <b>{m.name}</b>
              {lost ? (
                <small className="bad" title={unreadable[m.id]}>
                  {unreadable[m.id] ? "Cannot be opened" : "File not found"}
                </small>
              ) : (
                <small>{facts(m)}</small>
              )}
            </span>
            {n > 0 && (
              <span className="uses" title={`Used ${n === 1 ? "once" : `${n} times`}`}>
                {n}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      <div className="bar">
        <Search value={query} onChange={setQuery} label="Search files" />
        <IconButton icon="newBin" label="New bin" onClick={() => setNaming(addBin(selected))} />
        <IconButton
          icon={view === "list" ? "grid" : "list"}
          label={view === "list" ? "Show as grid" : "Show as list"}
          onClick={() => setView(view === "list" ? "grid" : "list")}
        />
        <button type="button" className="small-button" onClick={chooseMedia}>
          Import
        </button>
      </div>
      {missing > 0 && (
        <div className="strip-note">
          <Icon name="warn" />
          <span>{count(missing, "file needs", "files need")} attention.</span>
          <button type="button" className="link" onClick={() => set({ dialog: "relink" })}>
            Show {missing === 1 ? "it" : "them"}
          </button>
        </div>
      )}
      <div className="scroll" ref={root}>
        {!media.length && (
          <button type="button" className="drop-hint" onClick={chooseMedia}>
            <Icon name="import" />
            <b>Import video, sound or images</b>
            <small>or drop files anywhere in this window</small>
          </button>
        )}
        {media.length > 0 && !found.length && (
          <p className="note empty">No files match "{query}".</p>
        )}
        {bins.length > 0 && !query ? (
          <div data-bin="" className="bin">
            {inBin(null).length ? (
              files(inBin(null))
            ) : (
              <p className="note empty">Drop files here to take them out of a bin.</p>
            )}
          </div>
        ) : (
          files(inBin(null))
        )}
        {bins.map((b) => {
          const list = inBin(b.id);
          if (query && !list.length) return null;
          const open = !closed.includes(b.id) || query !== "";
          return (
            <div key={b.id} data-bin={b.id} className="bin">
              <BinHeader
                bin={b}
                size={list.length}
                open={open}
                naming={naming === b.id}
                onToggle={() =>
                  setClosed(open ? [...closed, b.id] : closed.filter((id) => id !== b.id))
                }
                onNaming={(on) => setNaming(on ? b.id : null)}
              />
              {open && (list.length ? files(list) : <p className="note empty">Drag files here.</p>)}
            </div>
          );
        })}
      </div>
      {selected.length > 0 && <Selected ids={selected} bins={bins} />}
    </>
  );
}

function BinHeader(p: {
  bin: Bin;
  size: number;
  open: boolean;
  naming: boolean;
  onToggle: () => void;
  onNaming: (on: boolean) => void;
}) {
  const { bin } = p;
  const done = (name: string) => {
    p.onNaming(false);
    if (!name.trim() || name === bin.name) return;
    edit((d) => {
      const b = d.bins.find((x) => x.id === bin.id);
      if (b) b.name = name.trim();
    });
  };
  return (
    <header>
      <button
        type="button"
        className="fold"
        aria-expanded={p.open}
        aria-label={`Bin ${bin.name}`}
        onClick={p.onToggle}
      >
        <Icon name={p.open ? "open" : "closed"} />
        <Icon name="folder" />
        {!p.naming && <span>{bin.name}</span>}
      </button>
      {p.naming ? (
        <input
          type="text"
          // biome-ignore lint/a11y/noAutofocus: The field appears because the person asked to rename.
          autoFocus
          aria-label="Bin name"
          defaultValue={bin.name}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => done(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              e.currentTarget.value = bin.name;
              e.currentTarget.blur();
            }
          }}
        />
      ) : (
        <>
          <small>{p.size}</small>
          <span className="quiet">
            <IconButton icon="pencil" label="Rename bin" onClick={() => p.onNaming(true)} />
            <IconButton
              icon="trash"
              label="Delete bin and keep its files"
              onClick={() =>
                edit((d) => {
                  d.bins = d.bins.filter((b) => b.id !== bin.id);
                  for (const m of d.media) if (m.binId === bin.id) m.binId = null;
                })
              }
            />
          </span>
        </>
      )}
    </header>
  );
}

function Selected({ ids, bins }: { ids: string[]; bins: Bin[] }) {
  const place = (mode: PlaceMode) => () => placeMedia(ids, mode);
  return (
    <footer className="picked">
      <small>{ids.length} selected</small>
      {bins.length > 0 && (
        <select
          aria-label="Move to bin"
          value=""
          onChange={(e) => moveTo(ids, e.target.value === "none" ? null : e.target.value)}
        >
          <option value="" disabled>
            Move to
          </option>
          <option value="none">No bin</option>
          {bins.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      )}
      <span className="gap" />
      <IconButton icon="insert" label="Insert at the playhead" onClick={place("insert")} />
      <IconButton icon="overwrite" label="Overwrite at the playhead" onClick={place("overwrite")} />
      <IconButton icon="append" label="Add to end" onClick={place("append")} />
      <IconButton icon="trash" label="Remove from project" onClick={() => remove(ids)} />
    </footer>
  );
}

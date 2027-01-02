import { X } from "lucide-react";
import { useMemo, useState } from "react";
import { host } from "../../host";
import { countWords, folderOf, nameOf, shotText, sizeText, takenText } from "../../model/library";
import type { Patch, Photo } from "../../model/types";
import { attempt, change } from "../../state/actions";
import { currentPhoto, everyPhoto, useApp } from "../../state/store";
import { Words } from "../controls";
import { Flags, Labels, Stars } from "../marks";

function Keywords({ photos }: { photos: Photo[] }) {
  const all = useApp(everyPhoto),
    known = useMemo(() => countWords(all).map(([w]) => w), [all]),
    [draft, setDraft] = useState(""),
    words = [...new Set(photos.flatMap((p) => p.keywords))].sort(),
    put = (make: (old: string[]) => string[], label: string) =>
      change(
        photos.map((p) => ({ id: p.id, patch: { keywords: make(p.keywords) } })),
        label,
      ),
    add = () => {
      const fresh = draft
        .split(/[,;]/)
        .map((w) => w.trim())
        .filter(Boolean);
      if (fresh.length) put((old) => [...new Set([...old, ...fresh])], "Add keyword");
      setDraft("");
    };
  return (
    <div className="keywords">
      <span className="name">Keywords</span>
      <ul>
        {words.map((w) => {
          const some = photos.some((p) => !p.keywords.includes(w));
          return (
            <li key={w} className={some ? "is-some" : ""} title={some ? "Only on some" : undefined}>
              {w}
              <button
                type="button"
                aria-label={`Remove ${w}`}
                onClick={() => put((old) => old.filter((x) => x !== w), "Remove keyword")}
              >
                <X aria-hidden="true" />
              </button>
            </li>
          );
        })}
      </ul>
      <input
        type="text"
        list="known-words"
        placeholder="Add a keyword"
        aria-label="Add a keyword"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={add}
        onKeyDown={(e) => {
          if (e.key === "Enter") add();
        }}
      />
      <datalist id="known-words">
        {known.map((w) => (
          <option key={w} value={w} />
        ))}
      </datalist>
    </div>
  );
}

/** Facts and words of one photo, or what several have in common. */
export function Details({ photos }: { photos: Photo[] }) {
  const p = photos.at(-1);
  if (!p) return null;
  const many = photos.length > 1,
    ids = photos.map((x) => x.id),
    shared = (key: "title" | "caption" | "creator" | "copyright") =>
      photos.every((x) => x[key] === p[key]) ? p[key] : "",
    put = (patch: Patch, label: string) =>
      change(
        ids.map((id) => ({ id, patch })),
        label,
      ),
    field = (key: "title" | "caption" | "creator" | "copyright", label: string, lines?: number) => (
      <Words
        key={`${key}${ids.join()}`}
        label={label}
        lines={lines}
        value={shared(key)}
        placeholder={many && !photos.every((x) => x[key] === p[key]) ? "Different" : undefined}
        onKeep={(v) => put({ [key]: v }, `Change ${label.toLowerCase()}`)}
      />
    ),
    facts: [string, string][] = many
      ? [["Size", sizeText(photos.reduce((n, x) => n + x.size, 0))]]
      : [
          ["Taken", p.taken ? takenText(p.taken) : ""],
          ["Camera", p.camera],
          ["Lens", p.lens],
          ["Settings", shotText(p)],
          [
            "Size",
            p.width
              ? `${p.width} × ${p.height}, ${sizeText(p.size)}${p.raw ? ", RAW" : ""}`
              : sizeText(p.size),
          ],
          [
            "Place",
            p.lat !== null && p.lon !== null ? `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}` : "",
          ],
        ];
  return (
    <div className="details">
      <h2 title={p.path}>{many ? `${photos.length} photos` : nameOf(p.path)}</h2>
      <div className="marks">
        <Stars value={p.rating} />
        <Flags value={p.flag} />
        <Labels value={p.label} />
      </div>
      <dl>
        {facts.map(
          ([name, value]) =>
            value && (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
      <Keywords photos={photos} />
      {field("title", "Title")}
      {field("caption", "Caption", 3)}
      {field("creator", "Creator")}
      {field("copyright", "Copyright")}
      {!many && (
        <button
          type="button"
          className="path"
          disabled={!host.desktop}
          title="Show the file"
          onClick={() => void attempt(() => host.showInFolder(p.id))}
        >
          {folderOf(p.path)}
        </button>
      )}
    </div>
  );
}

export function InfoPanel() {
  const all = useApp((s) => s.photos),
    selected = useApp((s) => s.selected),
    current = useApp(currentPhoto),
    grid = useApp((s) => s.screen === "grid"),
    photos = grid ? selected.flatMap((id) => all.get(id) ?? []) : current ? [current] : [];
  return (
    <aside className="side" aria-label="Details">
      {photos.length ? (
        <Details photos={photos} />
      ) : (
        <p className="hint">Select a photo to see its details.</p>
      )}
    </aside>
  );
}

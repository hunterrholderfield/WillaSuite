import { Button, Dialog, NumberField, Segmented, Switch } from "@willasuite/ui";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { host } from "../../host";
import { allParts, type Part, parts, pick } from "../../model/edits";
import { finalSize } from "../../model/geometry";
import { nameOf, noFilter } from "../../model/library";
import type { Album, Photo } from "../../model/types";
import {
  addToAlbum,
  ask,
  attempt,
  deleteAlbum,
  forgetFolder,
  go,
  keep,
  remove,
  saveAlbum,
} from "../../state/actions";
import { exportPhotos, exportSize, fileName } from "../../state/darkroom";
import {
  currentPhoto,
  type ExportAs,
  get,
  keptEdits,
  type Settings,
  say,
  useApp,
} from "../../state/store";
import { commands, run } from "../commands";
import { Range, Select } from "../controls";
import { FilterFields } from "../library/FilterBar";

const close = () => ask(null);

function Sheet({
  title,
  children,
  action,
  onAction,
  off,
  danger,
}: {
  title: string;
  children: ReactNode;
  action?: string;
  onAction?: () => void;
  off?: boolean;
  danger?: boolean;
}) {
  const act = () => {
    if (off) return;
    close();
    onAction?.();
  };
  return (
    <Dialog
      open
      title={title}
      onClose={close}
      footer={
        action ? (
          <>
            <Button onClick={close}>Cancel</Button>
            <Button
              variant="primary"
              className={danger ? "is-danger" : ""}
              disabled={off}
              onClick={act}
            >
              {action}
            </Button>
          </>
        ) : undefined
      }
    >
      <form
        className="sheet-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (action) act();
        }}
      >
        {children}
        {/* Lets Enter in a text field press the main button. */}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

const count = (n: number) => (n === 1 ? "1 photo" : `${n.toLocaleString()} photos`);

/* ---------- export ---------- */

const sizes = [
  { value: "0", label: "Full size" },
  { value: "1080", label: "1080 pixels, for messages" },
  { value: "2048", label: "2048 pixels, for the web" },
  { value: "3840", label: "3840 pixels, for a 4K screen" },
  { value: "own", label: "Another size" },
];

function Export({ ids }: { ids: number[] }) {
  const saved = useApp((s) => s.settings.exportAs),
    first = get().photos.get(ids[0]),
    [as, setAs] = useState(saved),
    [own, setOwn] = useState(!sizes.some((x) => x.value === String(saved.edge))),
    put = (part: Partial<ExportAs>) => setAs((a) => ({ ...a, ...part })),
    shown =
      first &&
      exportSize(finalSize({ w: first.width, h: first.height }, keptEdits(first)), as.edge),
    ending = { jpeg: "jpg", png: "png", tiff: "tif" }[as.format];
  if (!first) return null;
  return (
    <Sheet
      title={`Export ${count(ids.length)}`}
      action="Export"
      onAction={() => {
        keep("exportAs", as);
        void exportPhotos(ids, as);
      }}
    >
      <Segmented
        label="File type"
        value={as.format}
        options={[
          { value: "jpeg", label: "JPEG" },
          { value: "png", label: "PNG" },
          { value: "tiff", label: "TIFF" },
        ]}
        onChange={(format) => put({ format })}
      />
      {as.format === "jpeg" ? (
        <Range
          label="Quality"
          min={40}
          max={100}
          rest={90}
          value={as.quality}
          onSlide={(quality) => put({ quality })}
          onDone={() => {}}
        />
      ) : (
        <Switch label="16 bits per color" checked={as.deep} onChange={(deep) => put({ deep })} />
      )}
      <Select
        label="Size"
        value={own ? "own" : String(as.edge)}
        options={sizes}
        onChange={(v) => {
          setOwn(v === "own");
          put({ edge: v === "own" ? as.edge || 1600 : Number(v) });
        }}
      />
      {own && (
        <NumberField
          label="Long edge"
          unit="px"
          min={16}
          max={30000}
          value={as.edge || 1600}
          onChange={(edge) => put({ edge })}
        />
      )}
      <Select
        label="Sharpen for the screen"
        value={as.sharpen}
        options={[
          { value: "none", label: "No" },
          { value: "some", label: "A little" },
          { value: "more", label: "More" },
        ]}
        onChange={(sharpen) => put({ sharpen })}
      />
      <Select
        label="Colors"
        value={as.wide ? "wide" : "usual"}
        options={[
          { value: "usual", label: "sRGB, right everywhere" },
          { value: "wide", label: "Display P3, richer on new screens" },
        ]}
        onChange={(v) => put({ wide: v === "wide" })}
      />
      <Select
        label="Include"
        value={as.notes}
        options={[
          { value: "all", label: "Camera, keywords and place" },
          { value: "noplace", label: "Everything but the place" },
          { value: "none", label: "Only the photo" },
        ]}
        onChange={(notes) => put({ notes })}
      />
      <Segmented
        label="Save"
        value={as.folder === null ? "beside" : "folder"}
        options={[
          { value: "beside", label: "Next to the originals" },
          { value: "folder", label: "In a folder" },
        ]}
        onChange={async (v) => {
          if (v === "beside") return put({ folder: null });
          const folder = await attempt(() => host.pickFolder("Choose where to save"));
          if (folder) put({ folder });
        }}
      />
      {as.folder !== null && (
        <button
          type="button"
          className="path"
          onClick={async () => {
            const folder = await attempt(() => host.pickFolder("Choose where to save"));
            if (folder) put({ folder });
          }}
        >
          {as.folder}
        </button>
      )}
      <label className="field">
        Subfolder
        <input
          type="text"
          placeholder="None"
          value={as.subfolder}
          onChange={(e) => put({ subfolder: e.target.value })}
        />
      </label>
      <label className="field">
        Name
        <input type="text" value={as.name} onChange={(e) => put({ name: e.target.value })} />
      </label>
      <div className="chips">
        {["{name}", "{number}", "{date}", "{title}"].map((w) => (
          <button key={w} type="button" onClick={() => put({ name: as.name + w })}>
            {w}
          </button>
        ))}
      </div>
      <p className="hint">
        {fileName(as.name, first, 1, ids.length)}.{ending}
        {shown && first.width > 0 && `, ${shown.w} × ${shown.h} pixels`}
      </p>
    </Sheet>
  );
}

/* ---------- copying from a card ---------- */

function CopyIn() {
  const [from, setFrom] = useState<string | null>(null),
    [to, setTo] = useState<string | null>(null),
    [found, setFound] = useState<number | null>(null),
    [byDate, setByDate] = useState(true);
  useEffect(() => {
    setFound(null);
    if (!from) return;
    let alive = true;
    void attempt(() => host.countPhotos(from)).then((n) => alive && setFound(n ?? 0));
    return () => {
      alive = false;
    };
  }, [from]);
  const choose = (title: string, put: (path: string) => void) => async () => {
    const path = await attempt(() => host.pickFolder(title));
    if (path) put(path);
  };
  return (
    <Sheet
      title="Copy from a camera or card"
      action={found ? `Copy ${count(found)}` : "Copy"}
      off={!from || !to || !found}
      onAction={() => from && to && void attempt(() => host.copyIn(from, to, byDate))}
    >
      <div className="field">
        From
        <button
          type="button"
          className="path"
          onClick={choose("Choose the camera or card", setFrom)}
        >
          {from ?? "Choose…"}
        </button>
      </div>
      {from && (
        <p className="hint">{found === null ? "Counting photos…" : `${count(found)} found.`}</p>
      )}
      <div className="field">
        To
        <button
          type="button"
          className="path"
          onClick={choose("Choose where your photos go", setTo)}
        >
          {to ?? "Choose…"}
        </button>
      </div>
      <Switch label="A folder for each day" checked={byDate} onChange={setByDate} />
      <p className="hint">
        Photos that were copied before are skipped. Nothing on the card is changed.
      </p>
    </Sheet>
  );
}

/* ---------- albums ---------- */

function AlbumSheet({ album, add }: { album: Album; add: number[] }) {
  const [name, setName] = useState(album.name),
    [rule, setRule] = useState(album.rule && { ...noFilter, ...album.rule }),
    fresh = !album.id,
    title = fresh
      ? rule
        ? "New smart album"
        : "New album"
      : rule
        ? "Smart album"
        : "Rename album";
  return (
    <Sheet
      title={title}
      action={fresh ? "Create" : "Save"}
      off={!name.trim()}
      onAction={async () => {
        const made = await saveAlbum({ ...album, name: name.trim(), rule });
        if (!made) return;
        if (add.length) addToAlbum(made.id, add);
        else if (fresh) go({ kind: "album", id: made.id });
      }}
    >
      <label className="field">
        Name
        <input
          type="text"
          // biome-ignore lint/a11y/noAutofocus: naming it is the whole point of this window.
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {rule && (
        <>
          <p className="hint">Collects every photo that matches, now and later.</p>
          <label className="field">
            Words
            <input
              type="text"
              placeholder="Any"
              value={rule.text}
              onChange={(e) => setRule({ ...rule, text: e.target.value })}
            />
          </label>
          <label className="field">
            Keyword
            <input
              type="text"
              placeholder="Any"
              value={rule.keyword}
              onChange={(e) => setRule({ ...rule, keyword: e.target.value })}
            />
          </label>
          <FilterFields filter={rule} onChange={(part) => setRule({ ...rule, ...part })} />
        </>
      )}
    </Sheet>
  );
}

/* ---------- taking photos out ---------- */

function Remove({ ids }: { ids: number[] }) {
  const list = ids.flatMap((id) => get().photos.get(id) ?? []),
    onlyVersions = list.every((p: Photo) => p.version > 0),
    what = list.length === 1 ? nameOf(list[0].path) : count(list.length);
  return (
    <Dialog
      open
      title={`Remove ${what}?`}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          {!onlyVersions && host.desktop && (
            <Button
              className="is-danger"
              onClick={() => {
                close();
                void remove(ids, true);
              }}
            >
              Move files to the trash
            </Button>
          )}
          <Button
            variant="primary"
            onClick={() => {
              close();
              void remove(ids, false);
            }}
          >
            Remove from the library
          </Button>
        </>
      }
    >
      <p>
        {onlyVersions
          ? "The edits of this version are lost. The file and its other versions stay."
          : "Removing keeps the files where they are. Ratings, keywords and edits in WillaPhoto are lost either way."}
      </p>
    </Dialog>
  );
}

/* ---------- choosing parts of an edit ---------- */

function Parts({ use }: { use: "copy" | "preset" }) {
  const photo = currentPhoto(get()) ?? get().photos.get(get().selected[0]),
    [chosen, setChosen] = useState<Part[]>(get().settings.parts),
    [name, setName] = useState(""),
    // Masks and repairs belong to one photo, so a look cannot hold them.
    list =
      use === "copy" ? allParts : allParts.filter((p) => !["masks", "heals", "crop"].includes(p));
  if (!photo) return null;
  return (
    <Sheet
      title={use === "copy" ? "Copy edits" : "Save a look"}
      action={use === "copy" ? "Copy" : "Save"}
      off={!chosen.length || (use === "preset" && !name.trim())}
      onAction={() => {
        const kept = chosen.filter((p) => list.includes(p)),
          edits = pick(keptEdits(photo), kept);
        if (use === "copy") {
          keep("parts", chosen);
          useApp.setState({ copied: { edits, raw: photo.raw } });
          say("Copied the edits.");
        } else {
          keep("presets", [
            ...get().settings.presets,
            { id: `own-${Date.now()}`, name: name.trim(), edits },
          ]);
          say(`Saved ${name.trim()}.`);
        }
      }}
    >
      {use === "preset" && (
        <label className="field">
          Name
          <input
            type="text"
            // biome-ignore lint/a11y/noAutofocus: naming it is the first thing to do here.
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
      )}
      <fieldset className="checks">
        {list.map((p) => (
          <label key={p}>
            <input
              type="checkbox"
              checked={chosen.includes(p)}
              onChange={(e) =>
                setChosen((all) => (e.target.checked ? [...all, p] : all.filter((x) => x !== p)))
              }
            />
            {parts[p].label}
          </label>
        ))}
      </fieldset>
    </Sheet>
  );
}

/* ---------- the rest ---------- */

function SettingsSheet() {
  const s = useApp((x) => x.settings);
  return (
    <Sheet title="Settings">
      <Segmented
        label="Appearance"
        value={s.theme}
        options={[
          { value: "dark", label: "Dark" },
          { value: "light", label: "Light" },
          { value: "system", label: "Like the computer" },
        ]}
        onChange={(theme: Settings["theme"]) => keep("theme", theme)}
      />
      <Switch
        label="Go to the next photo after rating or flagging"
        checked={s.advance}
        onChange={(v) => keep("advance", v)}
      />
      <Button onClick={() => run("All shortcuts")}>Keyboard shortcuts</Button>
    </Sheet>
  );
}

function Keys() {
  const groups = useMemo(
    () =>
      (["Everywhere", "Library", "Sorting out", "Editing"] as const).map((name) => ({
        name,
        list: commands.filter((c) => c.group === name),
      })),
    [],
  );
  return (
    <Sheet title="Keyboard shortcuts">
      <div className="keys">
        {groups.map((g) => (
          <section key={g.name}>
            <h3>{g.name}</h3>
            <dl>
              {g.list.map((c) => (
                <div key={c.name}>
                  <dt>{c.name}</dt>
                  <dd>
                    <kbd>{c.show}</kbd>
                  </dd>
                </div>
              ))}
              {g.name === "Editing" && (
                <div>
                  <dt>Move the photo while using a tool</dt>
                  <dd>
                    <kbd>Space</kbd>
                  </dd>
                </div>
              )}
            </dl>
          </section>
        ))}
      </div>
    </Sheet>
  );
}

export function Dialogs() {
  const d = useApp((s) => s.dialog);
  switch (d?.kind) {
    case undefined:
      return null;
    case "export":
      return <Export ids={d.ids} />;
    case "copyIn":
      return <CopyIn />;
    case "album":
      return <AlbumSheet album={d.album} add={d.add} />;
    case "remove":
      return <Remove ids={d.ids} />;
    case "parts":
      return <Parts use={d.use} />;
    case "settings":
      return <SettingsSheet />;
    case "keys":
      return <Keys />;
    case "deleteAlbum":
      return (
        <Sheet
          title={`Delete ${d.album.name}?`}
          action="Delete album"
          danger
          onAction={() => void deleteAlbum(d.album.id)}
        >
          <p>The photos in it stay in the library.</p>
        </Sheet>
      );
    case "forget":
      return (
        <Sheet
          title={`Take ${nameOf(d.path)} out of the library?`}
          action="Take out"
          danger
          onAction={() => void forgetFolder(d.path)}
        >
          <p>
            The files stay where they are. Ratings, keywords and edits of these photos in WillaPhoto
            are lost.
          </p>
        </Sheet>
      );
  }
}

import { IconButton } from "@willasuite/ui";
import {
  ChevronRight,
  CircleAlert,
  Clock,
  Folder as FolderIcon,
  FolderPlus,
  Images,
  Plus,
  Search,
  Tag,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { host } from "../../host";
import {
  countWords,
  type Folder,
  folderTree,
  inPlace,
  noFilter,
  type Place,
  samePlace,
} from "../../model/library";
import type { Album } from "../../model/types";
import { ask, attempt, go } from "../../state/actions";
import { everyPhoto, get, say, useApp } from "../../state/store";
import { type Item, useMenu } from "../controls";

function Line({
  place,
  icon,
  name,
  count,
  depth = 0,
  before,
  album,
  onMenu,
}: {
  place: Place;
  icon: ReactNode;
  name: string;
  count: number;
  depth?: number;
  before?: ReactNode;
  album?: Album;
  onMenu?: (e: React.MouseEvent) => void;
}) {
  const here = useApp((s) => samePlace(s.place, place));
  return (
    <div className="line" style={{ paddingLeft: depth * 14 }}>
      {before}
      <button
        type="button"
        aria-current={here ? "true" : undefined}
        // Photos can be dropped here.
        data-album={album && !album.rule ? album.id : undefined}
        onClick={() => go(place)}
        onContextMenu={(e) => {
          e.preventDefault();
          onMenu?.(e);
        }}
      >
        {icon}
        <span>{name}</span>
        <small>{count}</small>
      </button>
    </div>
  );
}

function Branch({
  folder,
  depth,
  shut,
  flip,
  onMenu,
}: {
  folder: Folder;
  depth: number;
  shut: Set<string>;
  flip: (path: string) => void;
  onMenu: (e: React.MouseEvent, folder: Folder, top: boolean) => void;
}) {
  const open = !shut.has(folder.path);
  return (
    <>
      <Line
        place={{ kind: "folder", path: folder.path }}
        icon={<FolderIcon aria-hidden="true" />}
        name={folder.name}
        count={folder.count}
        depth={depth}
        onMenu={(e) => onMenu(e, folder, depth === 0)}
        before={
          folder.children.length > 0 ? (
            <button
              type="button"
              className="twist"
              aria-expanded={open}
              aria-label={`Folders in ${folder.name}`}
              onClick={() => flip(folder.path)}
            >
              <ChevronRight aria-hidden="true" />
            </button>
          ) : (
            <span className="twist" />
          )
        }
      />
      {open &&
        folder.children.map((f) => (
          <Branch
            key={f.path}
            folder={f}
            depth={depth + 1}
            shut={shut}
            flip={flip}
            onMenu={onMenu}
          />
        ))}
    </>
  );
}

const findFolder = (path: string) =>
  attempt(async () => {
    const n = await host.findFolder(path);
    if (n === null) return;
    // Every path changed, so the library starts over.
    if (n) location.reload();
    else say("None of the missing photos are in that folder.", true);
  });

export function Sidebar() {
  const photos = useApp(everyPhoto),
    albums = useApp((s) => s.albums),
    roots = useApp((s) => s.roots),
    [shut, setShut] = useState(new Set<string>()),
    { menu, openMenu } = useMenu(),
    tree = useMemo(() => folderTree(photos, roots), [photos, roots]),
    words = useMemo(() => countWords(photos), [photos]),
    missing = useMemo(() => photos.filter((p) => p.missing).length, [photos]),
    added = useMemo(() => inPlace(photos, { kind: "added" }, []).length, [photos]),
    sizes = useMemo(
      () =>
        new Map(
          albums.map((a) => [
            a.id,
            a.rule ? inPlace(photos, { kind: "album", id: a.id }, albums).length : a.photos.length,
          ]),
        ),
      [photos, albums],
    ),
    flip = (path: string) =>
      setShut((old) => {
        const next = new Set(old);
        if (!next.delete(path)) next.add(path);
        return next;
      }),
    newAlbum = (smart: boolean) =>
      ask({
        kind: "album",
        album: {
          id: 0,
          name: "",
          rule: smart ? { ...noFilter, ...get().filter } : null,
          photos: [],
        },
        add: [],
      });
  return (
    <nav className="sidebar" aria-label="Library">
      <Line
        place={{ kind: "all" }}
        icon={<Images aria-hidden="true" />}
        name="All photos"
        count={photos.length}
      />
      <Line
        place={{ kind: "added" }}
        icon={<Clock aria-hidden="true" />}
        name="Last added"
        count={added}
      />
      {missing > 0 && (
        <Line
          place={{ kind: "missing" }}
          icon={<CircleAlert aria-hidden="true" />}
          name="Missing files"
          count={missing}
        />
      )}

      <header>
        <h2>Albums</h2>
        <IconButton
          label="New album"
          onClick={(e) =>
            openMenu(e, [
              { label: "New album…", run: () => newAlbum(false) },
              { label: "New smart album…", run: () => newAlbum(true) },
            ])
          }
        >
          <Plus />
        </IconButton>
      </header>
      {albums.map((a) => (
        <Line
          key={a.id}
          place={{ kind: "album", id: a.id }}
          icon={a.rule ? <Search aria-hidden="true" /> : <Images aria-hidden="true" />}
          name={a.name}
          count={sizes.get(a.id) ?? 0}
          album={a}
          onMenu={(e) =>
            openMenu(e, [
              {
                label: a.rule ? "Change…" : "Rename…",
                run: () => ask({ kind: "album", album: a, add: [] }),
              },
              {
                label: "Delete album…",
                danger: true,
                run: () => ask({ kind: "deleteAlbum", album: a }),
              },
            ])
          }
        />
      ))}
      {!albums.length && <p className="hint">Drag photos into an album to collect them.</p>}

      <header>
        <h2>Folders</h2>
        <IconButton label="Add a folder" onClick={() => void attempt(host.addFolder)}>
          <FolderPlus />
        </IconButton>
      </header>
      {tree.map((f) => (
        <Branch
          key={f.path}
          folder={f}
          depth={0}
          shut={shut}
          flip={flip}
          onMenu={(e, folder, top) => {
            const items: (Item | null)[] = [
              {
                label: "Find this folder somewhere else…",
                run: () => void findFolder(folder.path),
              },
            ];
            if (top && roots.includes(folder.path))
              items.push({
                label: "Take out of the library…",
                danger: true,
                run: () => ask({ kind: "forget", path: folder.path }),
              });
            openMenu(e, items);
          }}
        />
      ))}

      {words.length > 0 && (
        <>
          <header>
            <h2>Keywords</h2>
          </header>
          {words.map(([word, n]) => (
            <Line
              key={word}
              place={{ kind: "keyword", word }}
              icon={<Tag aria-hidden="true" />}
              name={word}
              count={n}
            />
          ))}
        </>
      )}
      {menu}
    </nav>
  );
}

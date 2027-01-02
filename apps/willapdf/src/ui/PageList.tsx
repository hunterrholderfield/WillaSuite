/** The pages as small pictures: a column beside the document, or the whole window in the Pages mode. */
import { useEffect, useRef, useState } from "react";
import { dropFiles } from "../state/files";
import { movePages } from "../state/pages";
import { get, set, setMode, useStore } from "../state/store";
import { goTo } from "../state/view";
import { Thumb } from "../view/Thumb";

const MIME = "application/x-willapdf-pages";
export const PageList = ({ grid }: { grid?: boolean }) => {
  const pages = useStore((s) => s.doc.pages),
    page = useStore((s) => s.page),
    picked = useStore((s) => s.picked),
    readOnly = useStore((s) => s.readOnly);
  const list = useRef<HTMLDivElement>(null),
    last = useRef<string | null>(null);
  const [size, setSize] = useState(200),
    [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    list.current
      ?.querySelector(`[data-tile="${CSS.escape(page)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [page]);
  const pick = (e: React.MouseEvent | React.KeyboardEvent, id: string) => {
    const was = picked.length ? picked : [page];
    if (e.shiftKey) {
      const [a, b] = [
        pages.findIndex((p) => p.id === (last.current ?? page)),
        pages.findIndex((p) => p.id === id),
      ];
      set({ picked: pages.slice(Math.min(a, b), Math.max(a, b) + 1).map((p) => p.id) });
      return;
    }
    last.current = id;
    if (e.ctrlKey || e.metaKey)
      set({ picked: was.includes(id) ? was.filter((x) => x !== id) : [...was, id] });
    else {
      goTo(id);
      set({ picked: [id] });
    }
  };
  /** Where a drop would put the pages, from the tile under the pointer. */
  const place = (e: React.DragEvent): number => {
    const tiles = [...(list.current?.querySelectorAll<HTMLElement>("[data-tile]") ?? [])];
    for (const [i, t] of tiles.entries()) {
      const r = t.getBoundingClientRect();
      if (
        grid
          ? e.clientY < r.bottom && e.clientX < r.left + r.width / 2
          : e.clientY < r.top + r.height / 2
      )
        return i;
      // Past the last tile of a row.
      if (
        grid &&
        e.clientY < r.bottom &&
        (tiles[i + 1]?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY) >= r.bottom
      )
        return i + 1;
    }
    return tiles.length;
  };
  const move = (by: number, id: string) => {
    const ids = picked.includes(id) ? picked : [id];
    const first = pages.findIndex((p) => ids.includes(p.id)),
      end = pages.findLastIndex((p) => ids.includes(p.id));
    movePages(ids, by < 0 ? Math.max(0, first - 1) : Math.min(pages.length, end + 2));
  };
  const tile = (i: number) =>
    list.current?.querySelectorAll<HTMLElement>("[data-tile]")[i]?.focus();
  return (
    <>
      {grid && (
        <label className="tile-size">
          Size
          <input
            type="range"
            min={110}
            max={420}
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
          />
        </label>
      )}
      <div
        ref={list}
        className={grid ? "page-grid" : "page-list"}
        role="listbox"
        aria-label="Pages"
        aria-multiselectable
        onDragOver={(e) => {
          const ours = e.dataTransfer.types.includes(MIME);
          if (readOnly || (!ours && !e.dataTransfer.types.includes("Files"))) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = ours ? "move" : "copy";
          setAt(place(e));
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAt(null);
        }}
        onDrop={(e) => {
          if (readOnly) return;
          e.preventDefault();
          e.stopPropagation();
          const to = place(e),
            ids = e.dataTransfer.getData(MIME);
          setAt(null);
          if (ids) movePages(ids.split(" "), to);
          else void dropFiles([...e.dataTransfer.files], to);
        }}
      >
        {pages.map((p, i) => {
          const on = picked.length ? picked.includes(p.id) : p.id === page;
          return (
            <div
              key={p.id}
              data-tile={p.id}
              role="option"
              aria-selected={on}
              aria-label={`Page ${i + 1}`}
              tabIndex={p.id === page || (i === 0 && !pages.some((x) => x.id === page)) ? 0 : -1}
              className={`tile${on ? " on" : ""}${at === i ? " before" : ""}${at === pages.length && i === pages.length - 1 ? " after" : ""}`}
              draggable={!readOnly}
              onDragStart={(e) => {
                const ids =
                  on && picked.length
                    ? pages.filter((x) => picked.includes(x.id)).map((x) => x.id)
                    : [p.id];
                e.dataTransfer.setData(MIME, ids.join(" "));
                e.dataTransfer.effectAllowed = "move";
              }}
              onClick={(e) => pick(e, p.id)}
              onDoubleClick={() => {
                if (!grid) return;
                setMode("read");
                // The page view has to be there first.
                requestAnimationFrame(() => requestAnimationFrame(() => goTo(p.id)));
              }}
              onKeyDown={(e) => {
                const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
                if (by && e.altKey) move(by, p.id);
                else if (by && pages[i + by]) {
                  pick(e, pages[i + by].id);
                  tile(i + by);
                } else if (e.key === "Enter" || e.key === " ") pick(e, p.id);
                else if (e.key === "a" && (e.ctrlKey || e.metaKey))
                  set({ picked: get().doc.pages.map((x) => x.id) });
                else return;
                e.preventDefault();
                e.stopPropagation();
              }}
            >
              <Thumb page={p} size={grid ? size : 128} />
              <span className="tile-number">{i + 1}</span>
            </div>
          );
        })}
      </div>
    </>
  );
};

import { IconButton } from "@willasuite/ui";
import { useEffect, useState } from "react";
import { pageLabel, sideOf } from "../model/doc";
import type { Doc, Id, Section } from "../model/types";
import { PageThumb } from "../render/PageThumb";
import * as a from "../state/actions";
import { edit, get, goToPage, useStore } from "../state/store";
import { Check, Num, Popover, Select } from "./controls";
import { Icon } from "./icons";
import { setLocal, useLocal } from "./local";

export const BaseSelect = ({ pages, bare }: { pages: Id[]; bare?: boolean }) => {
  const doc = useStore((s) => s.doc);
  const used = new Set(doc.pages.filter((p) => pages.includes(p.id)).map((p) => p.base ?? ""));
  return (
    <Select
      label="Base page"
      bare={bare}
      value={used.size === 1 ? [...used][0] : null}
      options={[["", "No base page"], ...doc.bases.map((b) => [b.id, b.name] as const)]}
      onChange={(id) => a.setBase(pages, id || null)}
    />
  );
};
/** Starts new page numbers at a page. */
export const Numbering = ({ page }: { page: Id }) => {
  const s = useStore((x) => x.doc.pages.find((p) => p.id === page)?.section ?? null);
  const put = (p: Partial<Section>) => s && a.setSection(page, { ...s, ...p });
  return (
    <>
      <Check
        label="Start new page numbers here"
        checked={!!s}
        onChange={(on) => a.setSection(page, on ? { start: 1, format: "1" } : null)}
      />
      {s && (
        <div className="grid2">
          <Num
            label="First"
            min={1}
            max={99999}
            value={s.start}
            onChange={(v) => put({ start: Math.round(v) })}
          />
          <Select
            label="Style"
            value={s.format}
            options={[
              ["1", "1, 2, 3"],
              ["i", "i, ii, iii"],
              ["I", "I, II, III"],
              ["a", "a, b, c"],
              ["A", "A, B, C"],
            ]}
            onChange={(format) => put({ format })}
          />
        </div>
      )}
    </>
  );
};

/** Moves pages, in their order, so that they come before the page now at `to`. */
const movePages = (ids: Id[], to: number) =>
  edit((d) => {
    const mine = d.pages.filter((p) => ids.includes(p.id));
    const pages = [
      ...d.pages.slice(0, to).filter((p) => !ids.includes(p.id)),
      ...mine,
      ...d.pages.slice(to).filter((p) => !ids.includes(p.id)),
    ];
    return pages.every((p, i) => p === d.pages[i]) ? d : { ...d, pages };
  });

/** Pages in rows, the way they lie next to each other. */
const rows = (doc: Doc): Id[][] => {
  if (!doc.setup.facing) return doc.pages.map((p) => [p.id]);
  const out: Id[][] = [];
  doc.pages.forEach((p, i) => {
    if (i % 2 === 0 && i > 0) out[out.length - 1].push(p.id);
    else out.push([p.id]);
  });
  return out;
};

type Drag = { kind: "pages"; ids: Id[] } | { kind: "base"; id: Id };
let drag: Drag | null = null;

const PageTile = ({ id, width, picked }: { id: Id; width: number; picked: Id[] }) => {
  const doc = useStore((s) => s.doc),
    current = useStore((s) => s.page === id);
  const [drop, setDrop] = useState<"before" | "after" | "base" | null>(null);
  const index = doc.pages.findIndex((p) => p.id === id),
    page = doc.pages[index];
  if (!page) return null;
  const base = doc.bases.find((b) => b.id === page.base),
    { facing } = doc.setup,
    label = pageLabel(doc, id);
  const click = (e: React.MouseEvent) => {
    let next = [id];
    if (e.shiftKey && picked.length) {
      const from = doc.pages.findIndex((p) => p.id === picked[0]);
      next = doc.pages.slice(Math.min(from, index), Math.max(from, index) + 1).map((p) => p.id);
      if (from > index) next.reverse();
    } else if (e.metaKey || e.ctrlKey)
      next =
        picked.includes(id) && picked.length > 1 ? picked.filter((p) => p !== id) : [...picked, id];
    setLocal({ picked: next });
    if (next.includes(id)) goToPage(id);
  };
  const where = (e: React.DragEvent) => {
    if (drag?.kind === "base") return "base";
    const r = e.currentTarget.getBoundingClientRect();
    const t = facing ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height;
    return t < 0.5 ? "before" : "after";
  };
  return (
    <button
      type="button"
      className={`page-tile${current ? " current" : ""}${picked.includes(id) ? " picked" : ""}${drop ? ` drop-${drop}` : ""}`}
      data-page={id}
      aria-label={`Page ${label}${base ? `, ${base.name}` : ""}`}
      aria-current={current ? "page" : undefined}
      aria-pressed={picked.includes(id)}
      draggable
      onClick={click}
      onDragStart={(e) => {
        drag = { kind: "pages", ids: picked.includes(id) ? picked : [id] };
        e.dataTransfer.setData("text/plain", `Page ${label}`);
        e.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(e) => {
        if (!drag) return;
        e.preventDefault();
        setDrop(where(e));
      }}
      onDragLeave={() => setDrop(null)}
      onDragEnd={() => {
        drag = null;
      }}
      onDrop={(e) => {
        e.preventDefault();
        const at = where(e);
        if (drag?.kind === "base") a.setBase(picked.includes(id) ? picked : [id], drag.id);
        else if (drag) movePages(drag.ids, index + (at === "after" ? 1 : 0));
        drag = null;
        setDrop(null);
      }}
    >
      <PageThumb surface={id} width={width} />
      <span className="page-name">
        {page.section && <span className="dot" title="Starts new page numbers" />}
        {label}
        {base && <small title={base.name}>{base.name.replace(/^Base\s+/i, "").slice(0, 3)}</small>}
      </span>
    </button>
  );
};

const BaseTile = ({ id, name }: { id: Id; name: string }) => {
  const on = useStore((s) => s.base === id),
    facing = useStore((s) => s.doc.setup.facing);
  const open = () => goToPage(`${id}/right`);
  return (
    <button
      type="button"
      className={on ? "base-tile current" : "base-tile"}
      title={`Double-click to edit ${name}. Drag it onto a page to use it there.`}
      aria-label={`Edit ${name}`}
      draggable
      onDoubleClick={open}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      }}
      onDragStart={(e) => {
        drag = { kind: "base", id };
        e.dataTransfer.setData("text/plain", name);
      }}
      onDragEnd={() => {
        drag = null;
      }}
    >
      <span className="base-pages">
        {facing && <PageThumb surface={`${id}/left`} width={26} />}
        <PageThumb surface={`${id}/right`} width={26} />
      </span>
      <span className="cut">{name}</span>
    </button>
  );
};

export const Pages = () => {
  const doc = useStore((s) => s.doc),
    page = useStore((s) => s.page),
    editing = useStore((s) => s.base),
    all = useLocal((s) => s.picked);
  const real = all.filter((id) => doc.pages.some((p) => p.id === id));
  // Moving to another page on the canvas starts the choice over.
  const picked = real.includes(page) || editing ? real : [page];
  const { facing, w, h } = doc.setup;
  const width = facing ? Math.min(60, (92 * w) / h) : Math.min(116, (128 * w) / h);
  useEffect(() => {
    document.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: "nearest" });
  }, [page]);
  const label = picked.length > 1 ? `${picked.length} pages` : "page";
  const add = () => {
    const [id] = a.addPages(1, picked.at(-1) ?? doc.pages.at(-1)!.id);
    goToPage(id);
    setLocal({ picked: [id] });
  };
  const copy = () => {
    const inOrder = doc.pages.filter((p) => picked.includes(p.id));
    const made = inOrder.map((p) => a.duplicatePage(p.id));
    if (made.length) goToPage(made[0]);
    setLocal({ picked: made });
  };
  return (
    <nav
      className="pages"
      aria-label="Pages"
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest("select, input, .bases")) return;
        const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
        if (e.key === "Delete" || e.key === "Backspace") a.removePages(picked);
        else if (by) {
          const at = doc.pages.findIndex((p) => p.id === page);
          if (e.altKey) movePages(picked, by > 0 ? at + picked.length + 1 : Math.max(0, at - 1));
          else {
            const next = doc.pages[at + by];
            if (next) {
              goToPage(next.id);
              setLocal({ picked: [next.id] });
              requestAnimationFrame(() =>
                document.querySelector<HTMLElement>(`[data-page="${next.id}"]`)?.focus(),
              );
            }
          }
        } else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <header className="pages-head">
        <h2>Base pages</h2>
        <IconButton label="New base page" onClick={() => goToPage(`${a.addBase()}/right`)}>
          <Icon name="plus" />
        </IconButton>
        <IconButton label="Hide the Pages panel" onClick={() => setLocal({ pages: false })}>
          <Icon name="back" />
        </IconButton>
      </header>
      <div className="bases">
        {doc.bases.map((b) => (
          <BaseTile key={b.id} id={b.id} name={b.name} />
        ))}
        {!doc.bases.length && (
          <p className="note">A base page repeats behind the pages that use it.</p>
        )}
      </div>
      <header className="pages-head">
        <h2>Pages</h2>
        <IconButton label="Add a page" onClick={add}>
          <Icon name="plus" />
        </IconButton>
        <IconButton label={`Duplicate ${label}`} disabled={!!editing} onClick={copy}>
          <Icon name="copy" />
        </IconButton>
        <IconButton
          label={`Delete ${label}`}
          disabled={!!editing || doc.pages.length <= picked.length}
          onClick={() => a.removePages(picked)}
        >
          <Icon name="trash" />
        </IconButton>
      </header>
      <div className="page-list">
        {rows(doc).map((ids) => (
          <div
            key={ids[0]}
            className={`page-row${facing ? ` facing starts-${sideOf(get().doc, ids[0])}` : ""}`}
          >
            {ids.map((id) => (
              <PageTile key={id} id={id} width={width} picked={editing ? [] : picked} />
            ))}
          </div>
        ))}
      </div>
      {!editing && (
        <footer className="pages-foot">
          <BaseSelect pages={picked} bare />
          <Popover
            label="Page numbers"
            className="w-icon-button"
            width={250}
            button={<Icon name="number" />}
          >
            {() => (
              <>
                <h3>Page {pageLabel(doc, picked[0] ?? page)}</h3>
                <Numbering page={picked[0] ?? page} />
              </>
            )}
          </Popover>
        </footer>
      )}
    </nav>
  );
};

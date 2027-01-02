import { Button, IconButton } from "@willasuite/ui";
import { useEffect, useState } from "react";
import { COMMENT_LABEL, isComment, markRect } from "../model/marks";
import type { CommentMark, Page } from "../model/types";
import { goToHit, nextHit, search, useSearch } from "../state/search";
import {
  changeMark,
  editPage,
  endStep,
  type Panel,
  removeMark,
  set,
  setPrefs,
  useStore,
} from "../state/store";
import { goTo } from "../state/view";
import { followDest } from "../view/PageView";
import { originalPage, source } from "../view/sources";
import { Icon } from "./icons";
import { PageList } from "./PageList";

interface Bookmark {
  title: string;
  bold: boolean;
  dest: string | unknown[] | null;
  items: Bookmark[];
}
const Branch = ({ items, src }: { items: Bookmark[]; src: string }) => (
  <ul>
    {items.map((b, i) => (
      <Twig key={i} b={b} src={src} />
    ))}
  </ul>
);
const Twig = ({ b, src }: { b: Bookmark; src: string }) => {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <span className="twig">
        {b.items.length ? (
          <button
            type="button"
            className={`fold${open ? " open" : ""}`}
            aria-expanded={open}
            aria-label={open ? "Close" : "Open"}
            onClick={() => setOpen(!open)}
          >
            <Icon name="caret" />
          </button>
        ) : (
          <span className="fold" />
        )}
        <button
          type="button"
          className="line"
          style={b.bold ? { fontWeight: 650 } : undefined}
          onClick={() => void followDest(src, b.dest)}
        >
          {b.title}
        </button>
      </span>
      {open && <Branch items={b.items} src={src} />}
    </li>
  );
};
const Outline = () => {
  const main = useStore((s) => s.doc.main);
  const [items, setItems] = useState<Bookmark[] | null>(null);
  useEffect(() => {
    let off = false;
    if (!main) return setItems([]);
    source(main)
      .view.getOutline()
      .then((o) => off || setItems((o as Bookmark[] | null) ?? []))
      .catch(() => off || setItems([]));
    return () => {
      off = true;
    };
  }, [main]);
  if (!items) return null;
  if (!items.length || !main) return <p className="empty">This document has no bookmarks.</p>;
  return (
    <nav className="outline" aria-label="Bookmarks">
      <Branch items={items} src={main} />
    </nav>
  );
};

/** A comment that another app made. It can be read and deleted here. */
interface Foreign {
  id: string;
  subtype: string;
  author: string;
  text: string;
  rect: number[];
  color: string;
}
const FOREIGN: Record<string, string> = {
  Text: "Note",
  Highlight: "Highlight",
  Underline: "Underline",
  StrikeOut: "Strikeout",
  Squiggly: "Underline",
  FreeText: "Text",
  Ink: "Drawing",
  Square: "Rectangle",
  Circle: "Ellipse",
  Line: "Line",
  PolyLine: "Line",
  Polygon: "Shape",
  Stamp: "Stamp",
  Caret: "Insertion",
  FileAttachment: "Attached file",
};
const foreignCache = new Map<string, Foreign[]>();
const foreignOf = async (p: Page): Promise<Foreign[]> => {
  const key = `${p.src}/${p.index}`;
  let list = foreignCache.get(key);
  if (!list) {
    const all = ((await (await originalPage(p))?.getAnnotations({ intent: "display" })) ?? []) as {
      id: string;
      subtype: string;
      rect: number[];
      color?: ArrayLike<number> | null;
      titleObj?: { str: string };
      contentsObj?: { str: string };
      hidden?: boolean;
    }[];
    list = all
      .filter((a) => FOREIGN[a.subtype] && !a.hidden)
      .map((a) => ({
        id: a.id,
        subtype: a.subtype,
        author: a.titleObj?.str ?? "",
        text: a.contentsObj?.str ?? "",
        rect: a.rect,
        color: a.color ? `rgb(${a.color[0]} ${a.color[1]} ${a.color[2]})` : "#8a8792",
      }));
    foreignCache.set(key, list);
  }
  return list;
};
const when = (t: number) =>
  new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const Comment = ({ m, page }: { m: CommentMark; page: Page }) => {
  const on = useStore((s) => s.sel === m.id),
    fixed = useStore((s) => s.readOnly);
  const quote = "quote" in m ? m.quote : m.kind === "stamp" ? m.label : "";
  return (
    <li
      className={`comment${on ? " on" : ""}`}
      style={{ "--mark": m.color } as React.CSSProperties}
    >
      <button
        type="button"
        className="line"
        onClick={() => {
          const r = markRect(m);
          set({ tool: "select", sel: m.id, pick: null });
          goTo(page.id, [r.x + r.w / 2, r.y + r.h / 2]);
        }}
      >
        <b>{COMMENT_LABEL[m.kind]}</b>
        <small>
          {m.author && `${m.author}, `}
          {when(m.made)}
        </small>
        {quote && <q>{quote}</q>}
      </button>
      <IconButton label="Delete comment" disabled={fixed} onClick={() => removeMark(m.id)}>
        <Icon name="trash" />
      </IconButton>
      {(on || m.note) && (
        <textarea
          aria-label="Comment"
          placeholder="Write a comment"
          rows={on ? 3 : 1}
          value={m.note}
          ref={(el) => {
            // A new note is for writing in right away.
            if (el && on && m.kind === "note" && !m.note && Date.now() - m.made < 800) el.focus();
          }}
          onFocus={() => {
            set({ sel: m.id });
            endStep();
          }}
          onChange={(e) => changeMark<CommentMark>(m.id, { note: e.target.value }, `note-${m.id}`)}
        />
      )}
    </li>
  );
};
const Comments = () => {
  const pages = useStore((s) => s.doc.pages),
    author = useStore((s) => s.prefs.author),
    fixed = useStore((s) => s.readOnly);
  const [others, setOthers] = useState<Map<string, Foreign[]>>(new Map());
  const keys = pages.map((p) => `${p.src}/${p.index}`).join();
  useEffect(() => {
    let off = false;
    void (async () => {
      const found = new Map<string, Foreign[]>();
      for (const p of pages) {
        const list = await foreignOf(p).catch(() => []);
        if (off) return;
        if (list.length) found.set(p.id, list);
      }
      setOthers(found);
    })();
    return () => {
      off = true;
    };
  }, [keys]);
  let count = 0;
  const groups = pages.map((p, i) => {
    const mine = p.marks.filter(isComment),
      rest = (others.get(p.id) ?? []).filter((f) => !p.gone.includes(f.id));
    count += mine.length + rest.length;
    if (!mine.length && !rest.length) return null;
    return (
      <section key={p.id} aria-label={`Page ${i + 1}`}>
        <h3>Page {i + 1}</h3>
        <ul>
          {mine.map((m) => (
            <Comment key={m.id} m={m} page={p} />
          ))}
          {rest.map((f) => (
            <li key={f.id} className="comment" style={{ "--mark": f.color } as React.CSSProperties}>
              <button
                type="button"
                className="line"
                onClick={() =>
                  goTo(p.id, [(f.rect[0] + f.rect[2]) / 2, (f.rect[1] + f.rect[3]) / 2])
                }
              >
                <b>{FOREIGN[f.subtype]}</b>
                {f.author && <small>{f.author}</small>}
                {f.text && <span className="said">{f.text}</span>}
              </button>
              <IconButton
                label="Delete comment"
                disabled={fixed}
                onClick={() => editPage(p.id, (x) => ({ ...x, gone: [...x.gone, f.id] }))}
              >
                <Icon name="trash" />
              </IconButton>
            </li>
          ))}
        </ul>
      </section>
    );
  });
  return (
    <div className="comments">
      <label className="author">
        <span>Your name on comments</span>
        <input
          type="text"
          value={author}
          placeholder="Nobody"
          onChange={(e) => setPrefs({ author: e.target.value })}
        />
      </label>
      {groups}
      {!count && (
        <p className="empty">
          No comments yet. Highlight some text, or pick the Note tool and click on the page.
        </p>
      )}
    </div>
  );
};

const Find = () => {
  const { query, matchCase, hits, at, searching } = useSearch();
  const pages = useStore((s) => s.doc.pages);
  const [text, setText] = useState(query);
  useEffect(() => {
    if (text === query) return;
    const t = setTimeout(() => void search(text), 250);
    return () => clearTimeout(t);
  }, [text]);
  // What was found may have moved or gone after an edit.
  useEffect(() => {
    if (!query) return;
    const t = setTimeout(() => void search(query), 600);
    return () => clearTimeout(t);
  }, [pages]);
  const number = new Map(pages.map((p, i) => [p.id, i + 1]));
  return (
    <div className="find">
      <div className="find-box">
        <input
          id="find"
          type="search"
          aria-label="Find in the document"
          placeholder="Find in the document"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            if (text !== query) void search(text);
            else nextHit(e.shiftKey ? -1 : 1);
          }}
        />
        <label>
          <input
            type="checkbox"
            checked={matchCase}
            onChange={(e) => void search(text, e.target.checked)}
          />
          Match case
        </label>
        <div className="row">
          <span className="count" role="status">
            {query &&
              (hits.length
                ? `${at + 1} of ${hits.length}${searching ? "+" : ""}`
                : searching
                  ? "Searching…"
                  : "Nothing found")}
          </span>
          <IconButton
            label="Previous (Shift+Enter)"
            disabled={!hits.length}
            onClick={() => nextHit(-1)}
          >
            <Icon name="back" />
          </IconButton>
          <IconButton label="Next (Enter)" disabled={!hits.length} onClick={() => nextHit(1)}>
            <Icon name="caret" />
          </IconButton>
        </div>
      </div>
      <ol className="hit-list">
        {hits.slice(0, 500).map((h, i) => (
          <li key={i}>
            <button
              type="button"
              className={`line${i === at ? " on" : ""}`}
              onClick={() => goToHit(i)}
            >
              <small>{number.get(h.page)}</small>
              <span>
                {h.before}
                <b>{h.words}</b>
                {h.after}
              </span>
            </button>
          </li>
        ))}
      </ol>
      {hits.length > 500 && (
        <p className="empty">The first 500 are listed. Next goes through all of them.</p>
      )}
    </div>
  );
};

const VERDICT = {
  intact: { icon: "ok", text: "Not changed since it was signed" },
  added: { icon: "warning", text: "The signed part is unchanged, but something was added later" },
  changed: { icon: "error", text: "Changed after it was signed" },
  unknown: { icon: "warning", text: "Could not be checked" },
} as const;
const Signatures = () => {
  const main = useStore((s) => s.doc.main),
    touched = useStore((s) => s.doc !== s.opened);
  const list = main ? source(main).signatures : [];
  return (
    <div className="signatures">
      {!list.length && <p className="empty">This file has no digital signature.</p>}
      {list.map((s, i) => (
        <article key={i} className={`verdict ${s.verdict}`}>
          <h3>{s.name || "Unknown signer"}</h3>
          <p className="result">
            <Icon name={VERDICT[s.verdict].icon} />
            {VERDICT[s.verdict].text}
          </p>
          {s.detail && <p>{s.detail}</p>}
          <dl>
            {s.time && (
              <>
                <dt>Signed</dt>
                <dd>{when(s.time)}, by the signer's clock</dd>
              </>
            )}
            {s.reason && (
              <>
                <dt>Reason</dt>
                <dd>{s.reason}</dd>
              </>
            )}
            {s.location && (
              <>
                <dt>Place</dt>
                <dd>{s.location}</dd>
              </>
            )}
            <dt>Name confirmed by</dt>
            <dd>{s.selfMade ? "Nobody but the signer" : s.issuer}</dd>
          </dl>
        </article>
      ))}
      {list.length > 0 && (
        <p className="empty">
          WillaPDF checks that the file is unchanged. It does not check who the signer really is, so
          ask them if it matters.
          {touched && " Saving your changes will remove the signature."}
        </p>
      )}
      <Button onClick={() => set({ dialog: "seal" })}>Sign with a digital ID…</Button>
    </div>
  );
};

const TITLE: Record<Panel, string> = {
  pages: "Pages",
  outline: "Bookmarks",
  comments: "Comments",
  search: "Find",
  signatures: "Signatures",
};
export const SidePanel = () => {
  const panel = useStore((s) => s.panel);
  if (!panel) return null;
  return (
    <aside className={`side side-${panel}`} aria-label={TITLE[panel]}>
      <header>
        <h2>{TITLE[panel]}</h2>
        <IconButton label="Close panel" onClick={() => set({ panel: null })}>
          <Icon name="close" />
        </IconButton>
      </header>
      <div className="side-body">
        {panel === "pages" && <PageList />}
        {panel === "outline" && <Outline />}
        {panel === "comments" && <Comments />}
        {panel === "search" && <Find />}
        {panel === "signatures" && <Signatures />}
      </div>
    </aside>
  );
};

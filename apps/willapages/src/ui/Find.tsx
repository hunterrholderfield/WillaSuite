import { Button, IconButton } from "@willasuite/ui";
import { useMemo, useRef, useState } from "react";
import { findItem, surfaceOf } from "../model/doc";
import { boundsOf, toPage } from "../model/geometry";
import { edit, get, set, setCaret, toast, useStore } from "../state/store";
import { selectionRects } from "../text/caret";
import { layoutStory } from "../text/layout";
import { Check } from "./controls";
import { Icon } from "./icons";
import { showOnPage } from "./local";
import { findAll, type Match, replaceMatches } from "./search";

/** Selects a match and brings it into view. */
const show = (m: Match) => {
  const { doc } = get();
  setCaret(m.story, m.from, m.to);
  const r = selectionRects(layoutStory(doc, m.story), m.from, m.to)[0];
  const id = r?.key.split("/")[0] ?? doc.stories[m.story].frames.at(-1),
    item = id && findItem(doc, id),
    surface = id && surfaceOf(doc, id);
  if (!item || !surface) return;
  set({ sel: [item.id] });
  if (!r) {
    showOnPage(surface, item);
    toast("That match is in text that does not fit its frame.");
    return;
  }
  showOnPage(surface, boundsOf([toPage(item, r), toPage(item, { x: r.x + r.w, y: r.y + r.h })]));
};

/** Stays open over the canvas, so that matches can be seen. */
export const Find = () => {
  const open = useStore((s) => s.dialog === "find");
  return open ? <Panel /> : null;
};
const Panel = () => {
  const doc = useStore((s) => s.doc),
    text = useStore((s) => s.text);
  const [q, setQ] = useState(""),
    [to, setTo] = useState(""),
    [matchCase, setCase] = useState(false),
    [wholeWord, setWord] = useState(false);
  const first = useRef(true);
  const query = { text: q, matchCase, wholeWord };
  const found = useMemo(() => findAll(doc, query), [doc.stories, q, matchCase, wholeWord]);
  const lo = text ? Math.min(text.anchor, text.focus) : 0,
    hi = text ? Math.max(text.anchor, text.focus) : 0;
  const at = found.findIndex((m) => m.story === text?.story && m.from === lo && m.to === hi);
  const step = (by: 1 | -1) => {
    if (!found.length) return;
    let next: number;
    if (at >= 0) next = at + by;
    else {
      // From the caret on, or from the start of the document.
      const after = found.findIndex((m) => m.story === text?.story && m.from >= lo);
      next = by > 0 ? Math.max(0, after) : (after < 0 ? found.length : after) - 1;
    }
    show(found[(next + found.length) % found.length]);
  };
  const replaceOne = () => {
    if (at < 0) return step(1);
    const m = found[at];
    edit((d) => replaceMatches(d, [m], to));
    const left = findAll(get().doc, query);
    const next =
      left.find((x) => x.story === m.story && x.from >= m.from + to.length) ?? left[at] ?? left[0];
    if (next) show(next);
    else setCaret(m.story, m.from + to.length);
  };
  const replaceAll = () => {
    if (!found.length) return;
    edit((d) => replaceMatches(d, found, to), { text: null });
    toast(`Replaced ${found.length} ${found.length === 1 ? "match" : "matches"}.`);
  };
  const close = () => set({ dialog: null });
  return (
    <section
      className="find-panel"
      aria-label="Find and replace"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          (document.activeElement as HTMLElement | null)?.blur();
          close();
        }
      }}
    >
      <div className="row">
        <input
          type="text"
          className="find"
          placeholder="Find"
          aria-label="Find"
          ref={(el) => {
            if (el && first.current) {
              first.current = false;
              requestAnimationFrame(() => el.focus());
            }
          }}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              step(e.shiftKey ? -1 : 1);
            }
          }}
        />
        <IconButton label="Close" onClick={close}>
          <Icon name="close" />
        </IconButton>
      </div>
      <input
        type="text"
        className="find"
        placeholder="Replace with"
        aria-label="Replace with"
        value={to}
        onChange={(e) => setTo(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            replaceOne();
          }
        }}
      />
      <div className="row options">
        <Check label="Match case" checked={matchCase} onChange={setCase} />
        <Check label="Whole words" checked={wholeWord} onChange={setWord} />
        <span className="note" role="status">
          {!q
            ? ""
            : !found.length
              ? "No matches"
              : at >= 0
                ? `${at + 1} of ${found.length}`
                : `${found.length} found`}
        </span>
      </div>
      <div className="row buttons">
        <Button disabled={!found.length} onClick={() => step(-1)}>
          Previous
        </Button>
        <Button disabled={!found.length} onClick={() => step(1)}>
          Next
        </Button>
        <Button disabled={at < 0} onClick={replaceOne}>
          Replace
        </Button>
        <Button disabled={!found.length} onClick={replaceAll}>
          All
        </Button>
      </div>
    </section>
  );
};

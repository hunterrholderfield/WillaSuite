import { findItem, marginBox, newText, pageLabel, surfaces } from "../model/doc";
import type { Doc, Id, Para, ParaStyle, TextItem } from "../model/types";
import { BODY } from "../model/types";
import { insertItems } from "../state/actions";
import { edit, get, select, toast } from "../state/store";
import { headings } from "./headings";

/** The name of the frame that holds the contents. It is how the list is found again. */
export const TOC_NAME = "Contents";
/** Entries are in the styles "toc1", "toc2" and so on. Everything else in the story is left alone. */
const isEntry = (p: Para) => /^toc\d$/.test(p.style);

const entryStyle = (level: number): ParaStyle => ({
  id: `toc${level}`,
  name: `Contents ${level}`,
  basedOn: BODY,
  char: level === 1 ? { weight: 600 } : {},
  para: { before: level === 1 ? 6 : 0, left: (level - 1) * 14, hyphenate: false, align: "left" },
  level: 0,
});

export const findToc = (doc: Doc): TextItem | null => {
  for (const s of surfaces(doc))
    for (const i of s.items) if (i.type === "text" && i.name === TOC_NAME) return i;
  return null;
};

const entries = (doc: Doc, frame: TextItem, story: Id): { paras: Para[]; styles: ParaStyle[] } => {
  const found = headings(doc).filter((h) => h.story !== story);
  // Levels in use count from 1, so that a document with only subheadings is not all indented.
  const depth = [...new Set(found.map((h) => h.level))].sort((a, b) => a - b);
  const styles = depth
    .map((_, i) => entryStyle(i + 1))
    .filter((s) => !doc.paraStyles.some((p) => p.id === s.id));
  const { l, r } = frame.inset;
  const width = (frame.w - l - r - frame.gutter * (frame.columns - 1)) / frame.columns;
  return {
    styles,
    paras: found.map((h) => {
      const style = `toc${depth.indexOf(h.level) + 1}`;
      const own = doc.paraStyles.find((p) => p.id === style)?.para.tabs?.length;
      return {
        style,
        over: own ? {} : { tabs: [{ pos: width, align: "right", leader: "." }] },
        runs: [{ text: `${h.text}\t${pageLabel(doc, h.page)}`, style: null, over: {} }],
      };
    }),
  };
};

const withLeader = (over: Para["over"], leader = "."): Para["over"] =>
  over.tabs ? { ...over, tabs: over.tabs.map((t) => ({ ...t, leader })) } : over;

/** The document with its contents list made again. The look of the list and any text around it stay. */
export const withToc = (doc: Doc): Doc => {
  const frame = findToc(doc),
    story = frame && doc.stories[frame.story];
  if (!frame || !story) return doc;
  const { paras, styles } = entries(doc, frame, story.id);
  const at = story.paras.findIndex(isEntry);
  // Changes someone made to the look of the entries of a level are taken over.
  const look = new Map(story.paras.filter(isEntry).map((p) => [p.style, p]));
  const made = paras.map((p) => {
    const old = look.get(p.style);
    const { tabs, ...over } = old?.over ?? {};
    return old
      ? {
          ...p,
          over: { ...over, ...withLeader(p.over, tabs?.[0]?.leader) },
          runs: [{ ...old.runs[0], text: p.runs[0].text }],
        }
      : p;
  });
  const rest = story.paras.filter((p) => !isEntry(p));
  const cut = at < 0 ? rest.length : story.paras.slice(0, at).filter((p) => !isEntry(p)).length;
  const next = [...rest.slice(0, cut), ...made, ...rest.slice(cut)];
  if (!next.length)
    next.push({ style: BODY, over: {}, runs: [{ text: "", style: null, over: {} }] });
  if (JSON.stringify(next) === JSON.stringify(story.paras)) return doc;
  return {
    ...doc,
    paraStyles: styles.length ? [...doc.paraStyles, ...styles] : doc.paraStyles,
    stories: { ...doc.stories, [story.id]: { ...story, paras: next } },
  };
};

const NOTHING =
  "No headings found. Give paragraphs a style with a level, such as Heading, and try again.";

export const insertToc = () => {
  const { doc, page, layer } = get();
  const old = findToc(doc);
  if (old) {
    updateToc();
    select([old.id]);
    return;
  }
  if (!headings(doc).length) return toast(NOTHING, true);
  if (page.includes("/")) return toast("Go to a page of the document first.", true);
  const { item, story } = newText(layer, marginBox(doc, page), [
    {
      style: doc.paraStyles.some((s) => s.id === "title") ? "title" : BODY,
      over: {},
      runs: [{ text: TOC_NAME, style: null, over: {} }],
    },
  ]);
  edit((d) => withToc(insertItems(d, page, [{ ...item, name: TOC_NAME }], [story])));
  select([item.id]);
};

export const updateToc = () => {
  const { doc } = get(),
    frame = findToc(doc);
  if (!frame)
    return toast(
      `There is no contents list yet. It is a text frame with the name ${TOC_NAME}.`,
      true,
    );
  if (!headings(doc).some((h) => h.story !== frame.story)) return toast(NOTHING, true);
  // A longer list can push headings to other pages when it shares a story with them, so look twice.
  const next = withToc(withToc(doc));
  if (next === doc) return toast("The contents list is up to date.");
  edit(() => next);
  if (findItem(next, frame.id)) toast("Contents list updated.");
};

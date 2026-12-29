/** Finding and replacing text in all stories of a document. */
import { storiesOf, surfaces } from "../model/doc";
import { storyText, typeText } from "../model/story";
import type { Doc, Id } from "../model/types";

export interface Query {
  text: string;
  matchCase: boolean;
  wholeWord: boolean;
}
export interface Match {
  story: Id;
  from: number;
  to: number;
}

const pattern = (q: Query) => {
  const text = q.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    q.wholeWord ? `(?<![\\p{L}\\p{N}_])${text}(?![\\p{L}\\p{N}_])` : text,
    q.matchCase ? "gu" : "giu",
  );
};
/** In reading order: by page, then by place on the page. */
const storyOrder = (doc: Doc): Id[] => [
  ...new Set(
    surfaces(doc).flatMap((s) =>
      [...s.items].sort((a, b) => a.y - b.y || a.x - b.x).flatMap(storiesOf),
    ),
  ),
];
export const findAll = (doc: Doc, q: Query): Match[] => {
  if (!q.text) return [];
  const re = pattern(q);
  return storyOrder(doc).flatMap((id) => {
    const s = doc.stories[id];
    return s
      ? [...storyText(s).matchAll(re)].map((m) => ({
          story: id,
          from: m.index,
          to: m.index + m[0].length,
        }))
      : [];
  });
};
/** Puts text in place of matches. The new text looks like what it replaces. */
export const replaceMatches = (doc: Doc, matches: Match[], text: string): Doc => {
  const stories = { ...doc.stories };
  // From the end, so that earlier places stay right.
  for (const m of [...matches].sort((a, b) => b.from - a.from))
    stories[m.story] = typeText(stories[m.story], m.from, m.to, text);
  return { ...doc, stories };
};

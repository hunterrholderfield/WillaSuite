/** Accents, case, line ends and split words do not get in the way. Every letter keeps its place. */
const fold = (s: string, matchCase: boolean) => {
  let out = "";
  for (const unit of s.split("")) {
    let c = unit !== "\n" && /\s/.test(unit) ? " " : (unit.normalize("NFD")[0] ?? unit);
    if (!matchCase) c = c.toLowerCase();
    out += c.length === 1 ? c : unit;
  }
  return out.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
};
export const findIn = (text: string, query: string, matchCase: boolean): [number, number][] => {
  const q = fold(query.trim(), matchCase).replace(/ +/g, " ");
  if (!q) return [];
  const t = fold(text, matchCase),
    escaped = [...q]
      .map((c) => (c === " " ? "\\s+" : c.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")))
      .join("(?:-?\\n)?");
  return [...t.matchAll(new RegExp(escaped.replace(/\\s\+\(\?:-\?\\n\)\?/g, "\\s+"), "g"))].map(
    (m) => [m.index, m.index + m[0].length],
  );
};

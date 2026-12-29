/**
 * Reads "1-4, 8" into page indexes. Each end can be a printed page number, such as "iv", or else
 * the place of the page in the document. Null when a part names no page.
 */
export const parseRange = (text: string, labels: string[]): number[] | null => {
  const find = (t: string) => {
    const at = labels.findIndex((l) => l.toLowerCase() === t.toLowerCase());
    if (at >= 0) return at;
    const n = Number(t);
    return Number.isInteger(n) && n >= 1 && n <= labels.length ? n - 1 : -1;
  };
  const out = new Set<number>();
  for (const part of text.split(/[,;]/).map((p) => p.trim())) {
    if (!part) continue;
    const ends = part.split(/\s*[-–]\s*/);
    if (ends.length > 2) return null;
    const a = find(ends[0]),
      b = find(ends[ends.length - 1]);
    if (a < 0 || b < 0) return null;
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.add(i);
  }
  return out.size ? [...out].sort((a, b) => a - b) : null;
};

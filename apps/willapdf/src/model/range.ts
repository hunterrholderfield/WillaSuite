/** Reads "1-3, 5" as page numbers. Null when it makes no sense. */
export const parseRange = (text: string, count: number): number[] | null => {
  const out = new Set<number>();
  for (const part of text
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)) {
    const m = /^(\d+)?\s*(?:([-–])\s*(\d+)?)?$/.exec(part);
    if (!m || (!m[1] && !m[3])) return null;
    const a = m[1] ? Number(m[1]) : 1,
      b = m[2] ? (m[3] ? Number(m[3]) : count) : a;
    if (a < 1 || b > count || a > b) return null;
    for (let i = a; i <= b; i++) out.add(i);
  }
  return out.size ? [...out].sort((x, y) => x - y) : null;
};

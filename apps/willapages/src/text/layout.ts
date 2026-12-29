/** Flows a story through its frames. */
import type { Container } from "../model/doc";
import { storyLength } from "../model/story";
import { styleProps } from "../model/style";
import { CH, type Doc, type Id, type Para, type ParaProps, type Rule } from "../model/types";
import { type Fit, fillLines, fitLines, type Room } from "./breaks";
import {
  type Composed,
  composeDrop,
  composeLine,
  composeMarker,
  type Drop,
  placeLinks,
  placeRuns,
  tabbedEnd,
} from "./compose";
import { faceWith, textRev } from "./fonts";
import { markerLook, missingOf, type Prep, prepare } from "./prepare";
import { hasGlyph } from "./shape";
import type { FrameLayout, GlyphRun, Line, StoryLayout } from "./types";
import { blocked, type Column, type Segment, type Space, segments, spaceFor } from "./wrap";

/* ---------- places for lines ---------- */

/** Where the next line goes. */
interface Cursor {
  column: number;
  /** Last baseline in this column, or null at its top. */
  y: number | null;
  /** Space after the last paragraph. */
  after: number;
}
interface Size {
  leading: number;
  asc: number;
  desc: number;
}
/** Lines of text side by side on one baseline. */
interface Row {
  column: number;
  y: number;
  parts: Segment[];
}
/** A line that has found its place. */
interface Placed {
  row: Row;
  x: number;
  w: number;
  start: number;
  end: number;
  next: number;
  line: Composed;
  marker: { runs: GlyphRun[]; x: number } | null;
  drop: { drop: Drop; x: number; y: number } | null;
}
interface ParaResult {
  p: Prep;
  placed: Placed[];
  cursor: Cursor;
  /** Where the text that found no place begins, or null. */
  rest: number | null;
  /** Rows per column, in order. */
  counts: { column: number; rows: number }[];
}
/** The most rows a paragraph may put in a column. */
type Caps = Map<number, number>;

interface Job {
  doc: Doc;
  columns: Column[];
  spaceKey: number;
  pages: string;
}

const same = (a: number, b: number) => Math.abs(a - b) < 0.01;

const findRow = (
  job: Job,
  cur: Cursor,
  size: Size,
  gap: number,
  props: ParaProps,
  used: Map<number, number>,
  caps: Caps,
): Row | null => {
  const { start, step } = job.doc.setup.baseline;
  for (let c = cur.column; c < job.columns.length; c++) {
    const col = job.columns[c];
    if ((used.get(c) ?? 0) >= (caps.get(c) ?? Number.POSITIVE_INFINITY)) continue;
    if (!(col.w >= 1)) continue;
    const { left, right } = indents(props, col.w);
    let y =
      c === cur.column && cur.y !== null
        ? cur.y + size.leading + Math.max(-size.leading, cur.after + gap)
        : col.top + size.asc;
    const snap = props.grid && step >= 1;
    const step2 = snap ? step : Math.max(1, (col.bottom - col.top) / 2000);
    if (snap) y = Math.ceil((y + col.pageY - start - 0.01) / step) * step + start - col.pageY;
    for (; y + size.desc <= col.bottom + 0.01; y += step2) {
      const least = Math.max(24, size.asc * 4);
      const parts = segments(
        col,
        col.x + left,
        col.w - left - right,
        y - size.asc,
        y + size.desc,
        Math.min(least, col.w - left - right),
      );
      if (parts.length) return { column: c, y, parts };
    }
  }
  return null;
};
/** Indents that leave no room for text are ignored. */
const indents = (props: ParaProps, w: number) => {
  const left = props.left || 0,
    right = props.right || 0;
  return w - left - right < Math.min(w, 8) ? { left: 0, right: 0 } : { left, right };
};

/* ---------- one paragraph ---------- */

const sizeAt = (p: Prep, i: number): Size => {
  const k = p.looks[p.lookAt[Math.min(i, p.n)]];
  return { leading: k.leading, asc: k.asc, desc: k.desc };
};
const sameSize = (a: Size, b: Size) =>
  same(a.leading, b.leading) && same(a.asc, b.asc) && same(a.desc, b.desc);

/** Whether the lines ahead all have the same room, judging from how long the text is. */
const evenAhead = (
  job: Job,
  cur: Cursor,
  p: Prep,
  from: number,
  w: number,
  size: Size,
): boolean => {
  let need = (((p.w[p.n] - p.w[from]) / Math.max(1, w)) * 1.15 + 2) * size.leading;
  for (let c = cur.column; c < job.columns.length && need > 0; c++) {
    const col = job.columns[c];
    if (!(col.w >= 1)) continue;
    const top = c === cur.column && cur.y !== null ? cur.y : col.top;
    if (!same(col.w, job.columns[cur.column].w)) return false;
    if (blocked(col, top - size.asc, Math.min(col.bottom, top + need + size.leading))) return false;
    need -= col.bottom - top;
  }
  return true;
};

const placePara = (
  job: Job,
  source: Para,
  start: Cursor,
  caps: Caps,
  marker: string | null,
  dropLines: number,
): ParaResult | null => {
  const labelAt = (c: number) => job.columns[Math.min(c, job.columns.length - 1)]?.label ?? "";
  const p = prepare(job.doc, source, labelAt(start.column), job.pages);
  if (!p) return null;
  const { props, n } = p;
  const even = props.align === "justify" || props.align === "force";
  const placed: Placed[] = [];
  const used = new Map<number, number>();
  const counts: ParaResult["counts"] = [];
  let cur = start,
    rows = 0;

  // What comes before the text of the first line.
  let lead = props.first || 0;
  let bullet: { runs: GlyphRun[]; w: number; x: number } | null = null;
  if (marker !== null) {
    const look = markerLook(p);
    const code = marker.codePointAt(0) ?? 0;
    const face = hasGlyph(look.face, code) ? look.face : (faceWith(code, look.face) ?? look.face);
    const made = composeMarker(look, marker, face);
    const gap = look.size * 0.35;
    // Without an indent of its own a list hangs its text next to the bullet or number.
    const hang = props.first ? 0 : look.size * (props.list === "number" ? 1.7 : 1.2);
    bullet = { ...made, x: lead };
    lead = Math.max(lead + made.w + gap, props.first < 0 ? 0 : lead + hang);
  }
  const autoHang = marker !== null && !props.first ? lead : 0;
  let drop: Drop | null = null;
  if (dropLines > 1 && marker === null) {
    const { step } = job.doc.setup.baseline;
    const at = sizeAt(p, Math.min(n, Math.max(1, props.dropChars)));
    const pitch =
      props.grid && step >= 1 ? Math.ceil(at.leading / step - 0.001) * step : at.leading;
    drop = composeDrop(p, Math.max(1, props.dropChars), dropLines, pitch);
    const { left, right } = indents(props, job.columns[start.column]?.w ?? 0);
    const room = (job.columns[start.column]?.w ?? 0) - left - right;
    if (drop && drop.w > room * 0.6)
      return placePara(job, source, start, caps, marker, dropLines - 1);
    if (drop) lead = 0;
  }
  const dropped = drop ? dropLines : 0;
  /** How far text is moved right in the first part of a row. */
  const push = (row: number) =>
    (row === 0 ? lead : autoHang) + (row < dropped && drop ? drop.w : 0);

  const finish = (rest: number | null): ParaResult => {
    if (cur.y !== null && drop && rows > 0 && rows < dropped && counts.length === 1) {
      const { leading } = sizeAt(p, Math.min(n, drop.end));
      cur = { ...cur, y: cur.y + (dropped - rows) * leading };
    }
    return { p, placed, cursor: { ...cur, after: props.after || 0 }, rest, counts };
  };

  const setLine = (
    row: Row,
    part: Segment,
    offset: number,
    s: number,
    br: { end: number; trim: number; next: number; hyphen: number },
    last: boolean,
  ) => {
    const col = job.columns[row.column];
    // Page numbers belong to the page the line ended up on.
    const q = p.paged ? (prepare(job.doc, source, col.label, job.pages) ?? p) : p;
    const x = part.x + offset,
      w = Math.max(0, part.w - offset);
    const line = composeLine(q, {
      s,
      end: br.end,
      trim: Math.max(s, br.trim),
      hyphen: br.hyphen > 0,
      width: Math.round(w * 1000) / 1000,
      from: Math.round((x - col.x) * 1000) / 1000,
      last,
    });
    return { x, w, line };
  };
  const take = (row: Row) => {
    used.set(row.column, (used.get(row.column) ?? 0) + 1);
    const c = counts[counts.length - 1];
    if (c?.column === row.column) c.rows++;
    else counts.push({ column: row.column, rows: 1 });
    cur = { column: row.column, y: row.y, after: 0 };
    rows++;
  };

  // Text between forced line ends is set piece by piece.
  let a = drop ? drop.end : 0;
  const guess = new Map<number, Size>();
  for (;;) {
    let stop = p.stops.find((i) => i >= a) ?? -1;
    let b = stop < 0 ? n : stop,
      next = stop < 0 ? n + 1 : stop + 1;
    // A column break at the very end of a paragraph sends what follows on, without an empty line.
    const jump = stop >= 0 && p.text[stop] !== CH.line;
    if (jump && stop === n - 1) {
      b = n;
      next = n + 1;
      stop = -1;
    }
    let s = a,
      uneven = false,
      tries = 0;
    while (s <= b) {
      const size = guess.get(rows) ?? sizeAt(p, s);
      const gap = rows === 0 ? props.before || 0 : 0;
      const col = job.columns[cur.column];
      if (!col) return finish(placed.length ? s : 0);
      const { left, right } = indents(props, col.w);
      const full = col.w - left - right;
      const straight = !uneven && evenAhead(job, cur, p, s, full, size);

      // The rows ahead, as far as they are needed. Only used when their widths differ.
      const ahead: { row: Row; part: Segment; offset: number }[] = [];
      let sim: Cursor | null = cur;
      let simRow = rows;
      const simUsed = new Map(used);
      const look = (l: number) => {
        while (ahead.length <= l && sim) {
          const row = findRow(
            job,
            sim,
            simRow === rows ? size : sizeAt(p, s),
            simRow === 0 ? gap : 0,
            props,
            simUsed,
            caps,
          );
          if (!row) {
            sim = null;
            break;
          }
          simUsed.set(row.column, (simUsed.get(row.column) ?? 0) + 1);
          row.parts.forEach((part, i) => {
            ahead.push({ row, part, offset: i === 0 ? push(simRow) : 0 });
          });
          sim = { column: row.column, y: row.y, after: 0 };
          simRow++;
        }
        return ahead[l] ?? null;
      };
      const room: Room = straight
        ? {
            width: (l) => Math.max(1, full - push(rows + l)),
            even: Math.max(0, Math.max(1, dropped) - rows),
            least: Math.max(1, full - Math.max(push(0), push(1), 0)),
          }
        : {
            width: (l) => {
              const r = look(l);
              return r && Math.max(1, r.part.w - r.offset);
            },
            even: Number.POSITIVE_INFINITY,
            least: Math.max(24, size.asc * 4),
          };
      const offsetAt = (l: number) =>
        straight
          ? col.w - right - full + push(rows + l)
          : (look(l)?.part.x ?? 0) +
            (look(l)?.offset ?? 0) -
            job.columns[look(l)?.row.column ?? 0].x;

      const key = straight
        ? `${s},${b},${next}|${full}|${rows < Math.max(1, dropped) ? `${rows},${push(0)},${push(1)},${dropped}` : autoHang}`
        : `${s},${b},${next}|${job.spaceKey}|${cur.column},${cur.y},${cur.after}|${rows},${push(0)},${dropped}|${size.leading},${size.asc},${size.desc}|${[...caps]}|${[...used]}`;
      let fits = p.fits.get(key) as Fit[] | undefined;
      if (!fits) {
        const tab = p.tabs ? p.text.indexOf("\t", s) : -1;
        if (tab >= 0 && tab < b)
          fits = fillLines(p, s, b, next, room, (l, i, e) => {
            const from = offsetAt(l),
              W = room.width(l) ?? 0;
            return tabbedEnd(p, i, e, from, from + W) - from;
          });
        else fits = fitLines(p, s, b, next, room, even);
        if (p.fits.size > 60) p.fits.clear();
        p.fits.set(key, fits);
      }
      if (!fits.length) return finish(placed.length ? s : 0);

      let again = false;
      let l = 0;
      while (l < fits.length) {
        // All lines that share a row.
        const planned = straight ? null : look(l);
        if (!straight && !planned) return finish(placed.length ? fits[l].s : 0);
        let count = 1;
        if (planned)
          while (l + count < fits.length && look(l + count)?.row === planned.row) count++;
        const group = fits.slice(l, l + count);
        let row: Row | null = planned?.row ?? null;
        const parts: { x: number; w: number; line: Composed; fit: Fit }[] = [];
        let real: Size = { leading: 0, asc: 0, desc: 0 };
        const compose = (at: Row) => {
          parts.length = 0;
          group.forEach((fit, i) => {
            if (!fit.br) return;
            const part = straight ? at.parts[0] : (look(l + i) as { part: Segment }).part;
            const offset = i === 0 ? push(rows) : 0;
            const last = fit.br.next === next;
            parts.push({ ...setLine(at, part, offset, fit.s, fit.br, last), fit });
          });
          real = parts.reduce(
            (m, q) => ({
              leading: Math.max(m.leading, q.line.leading),
              asc: Math.max(m.asc, q.line.asc),
              desc: Math.max(m.desc, q.line.desc),
            }),
            { leading: 0, asc: 0, desc: 0 },
          );
        };
        if (straight) {
          const at: Row = { column: cur.column, y: 0, parts: [{ x: col.x + left, w: full }] };
          compose(at);
          row = findRow(job, cur, real, rows === 0 ? gap : 0, props, used, caps);
          if (!row) return finish(placed.length ? fits[l].s : 0);
          if (row.parts.length !== 1 || !same(row.parts[0].w, full)) {
            // The text ran into something after all.
            s = fits[l].s;
            uneven = true;
            again = true;
            break;
          }
          // Lines with page numbers and tabs depend on the column, the others stay as they are.
          if (row.column !== cur.column) compose(row);
          for (const q of parts) q.x = row.parts[0].x + push(rows);
        } else if (row) {
          compose(row);
          const assumed = guess.get(rows) ?? sizeAt(p, s);
          if (parts.length && tries < 3 && !sameSize(real, assumed)) {
            s = fits[l].s;
            guess.set(rows, real);
            tries++;
            again = true;
            break;
          }
        }
        if (!row) return finish(placed.length ? fits[l].s : 0);
        const first = !placed.length;
        take(row);
        tries = 0;
        for (const q of parts) {
          const br = q.fit.br as NonNullable<Fit["br"]>;
          placed.push({
            row,
            x: q.x,
            w: q.w,
            start: q.fit.s,
            end: br.end,
            next: br.next,
            line: q.line,
            marker: null,
            drop: null,
          });
        }
        if (first && placed.length) {
          const f = placed[0];
          if (bullet) f.marker = { runs: bullet.runs, x: row.parts[0].x + bullet.x };
          if (drop) {
            const pitch = sizeAt(p, Math.min(n, drop.end)).leading;
            f.drop = { drop, x: row.parts[0].x, y: row.y + (dropped - 1) * pitch };
            f.start = 0;
          }
        }
        l += count;
      }
      if (again) continue;
      const end = fits[fits.length - 1];
      if (!end.br) return finish(placed.length ? end.s : 0);
      if (end.br.next === next) break;
      s = end.br.next;
      if (!straight) return finish(s);
    }
    if (drop && placed.length) {
      // Its baseline is that of the last line beside it.
      const at = placed.find((q) => q.drop);
      const beside = [...new Set(placed.map((q) => q.row))][dropped - 1];
      if (at?.drop && beside?.column === at.row.column) at.drop.y = beside.y;
    }
    if (jump) {
      const here = cur.column;
      let c = here + 1;
      if (p.text[p.stops.find((i) => i >= a) as number] === CH.frame)
        while (c < job.columns.length && job.columns[c].frame === job.columns[here].frame) c++;
      cur = { column: c, y: null, after: 0 };
    }
    if (stop < 0) return finish(null);
    a = stop + 1;
  }
};

/** Places a paragraph so that no line of it is left alone in a column. */
const placeKept = (
  job: Job,
  source: Para,
  start: Cursor,
  given: Caps,
  marker: string | null,
): ParaResult | null => {
  let caps: Caps = new Map(given);
  let out = placePara(job, source, start, caps, marker, dropOf(job, source));
  if (!out) return null;
  const { props } = out.p;
  const breaks = out.p.stops.some((i) => out?.p.text[i] !== CH.line);
  if (breaks) return out;
  const fresh = start.y === null || given.get(start.column) === 0;
  const again = (next: Caps, drop = dropOf(job, source)) => {
    caps = next;
    return placePara(job, source, start, caps, marker, drop) as ParaResult;
  };
  const leave = (r: ParaResult) => {
    const c = r.counts[0]?.column ?? start.column;
    return new Map(caps).set(c, 0);
  };
  const drop = dropOf(job, source);
  if (
    drop > 1 &&
    out.counts.length &&
    out.counts[0].rows < drop &&
    (out.counts.length > 1 || out.rest !== null)
  ) {
    // The lines beside a drop cap stay together, or it is left out.
    if (!fresh) out = again(leave(out));
    if (out.counts[0]?.rows < drop && (out.counts.length > 1 || out.rest !== null))
      out = again(caps, 0);
    return out;
  }
  const split = (r: ParaResult) => r.counts.length > 1 || (r.rest !== null && r.counts.length > 0);
  if (props.together && !fresh && split(out)) {
    const before = out,
      old = caps;
    out = again(leave(out));
    if (!split(out)) return out;
    out = before;
    caps = old;
  }
  for (let i = 0; i < 4 && split(out); i++) {
    const { counts } = out,
      last = counts[counts.length - 1],
      prev = counts[counts.length - 2];
    const atTop: boolean = fresh || caps.get(start.column) === 0;
    if (counts[0].rows === 1 && !atTop) out = again(leave(out));
    else if (out.rest === null && prev && last.rows === 1) {
      if (prev.rows > 2) out = again(new Map(caps).set(prev.column, prev.rows - 1));
      else if (counts.length === 2 && !atTop) out = again(leave(out));
      else break;
    } else break;
  }
  return out;
};
const dropOf = (job: Job, p: Para) =>
  Math.min(25, Math.floor(p.over.dropLines ?? styleProps(job.doc, p.style).para.dropLines) || 0);

/* ---------- the whole story ---------- */

/** Bullets and numbers. Numbers count on through lines that are in lists deeper inside. */
const markersOf = (doc: Doc, paras: Para[]): (string | null)[] => {
  const counts = new Map<number, number>();
  return paras.map((p) => {
    const own = styleProps(doc, p.style).para;
    const list = p.over.list ?? own.list;
    if (list === "none") {
      counts.clear();
      return null;
    }
    const left = p.over.left ?? own.left;
    for (const k of counts.keys()) if (k > left + 0.01) counts.delete(k);
    if (list === "bullet") {
      counts.delete(left);
      return (p.over.bullet ?? own.bullet) || "•";
    }
    const n = (counts.get(left) ?? 0) + 1;
    counts.set(left, n);
    return `${n}.`;
  });
};

const spaceKeys = new Map<string, number>();
const internKey = (key: string) => {
  let id = spaceKeys.get(key);
  if (id === undefined) {
    if (spaceKeys.size > 5000) spaceKeys.clear();
    id = ++internCount;
    spaceKeys.set(key, id);
  }
  return id;
};
let internCount = 0;

const flow = (doc: Doc, paras: Para[], space: Space, id: Id): StoryLayout | null => {
  const job: Job = {
    doc,
    columns: space.columns,
    spaceKey: internKey(space.key),
    pages: String(doc.pages.length),
  };
  const markers = markersOf(doc, paras);
  const missing = new Set<string>();
  const results: ParaResult[] = [];
  const starts: Cursor[] = [];
  const pulled = new Set<number>();
  let cur: Cursor = { column: 0, y: null, after: 0 };
  let caps: Caps = new Map();
  let i = 0;
  while (i < paras.length) {
    starts[i] = cur;
    if (cur.column >= job.columns.length) break;
    const r = placeKept(job, paras[i], cur, caps, markers[i]);
    if (!r) return null;
    caps = new Map();
    results[i] = r;

    // A heading goes along when the text after it starts in the next column.
    const before = i > 0 ? results[i - 1] : null;
    if (before?.p.props.withNext && !pulled.has(i) && before.counts.length) {
      const end = before.counts[before.counts.length - 1];
      if (r.counts[0]?.column !== end.column && before.cursor.column === end.column) {
        pulled.add(i);
        let q = i - 1;
        while (
          q > 0 &&
          results[q - 1].p.props.withNext &&
          results[q].counts.length === 1 &&
          results[q - 1].cursor.column === end.column
        )
          q--;
        const rows = results[q].counts.at(-1)?.rows ?? 0;
        const whole = rows < 4 || results[q].p.props.together;
        const top = starts[q].y === null || (starts[q].column !== end.column && whole);
        if (!top || !whole) {
          caps = new Map([[end.column, whole ? 0 : rows - 2]]);
          cur = starts[q];
          results.length = q;
          i = q;
          continue;
        }
      }
    }
    if (r.rest !== null) break;
    cur = r.cursor;
    i++;
  }

  /* Now that everything has its line, work out where the columns end up and hand it over. */
  let at = 0,
    overset: number | null = null;
  const offsets = paras.map((p) => {
    const start = at;
    at += p.runs.reduce((n, r) => n + r.text.length, 0) + 1;
    return start;
  });
  const total = at - 1;
  paras.forEach((_, k) => {
    const r = results[k];
    if (overset === null && (!r || r.rest !== null)) overset = offsets[k] + (r?.rest ?? 0);
    for (const f of r ? missingOf(r.p) : []) missing.add(f);
  });
  if (!total) overset = null;

  const shifts = columnShifts(job.columns, space.frames, results);
  const frames: FrameLayout[] = space.frames.map((c) => ({
    key: c.key,
    lines: [],
    rules: [],
    links: [],
    height: c.inset.t + c.inset.b,
    columns: [],
  }));
  for (const c of job.columns)
    frames[c.frame].columns.push({
      x: c.x,
      y: c.top,
      w: Math.max(0, c.w),
      h: Math.max(0, c.bottom - c.top),
    });
  results.forEach((r, k) => {
    r.placed.forEach((q, j) => {
      const col = job.columns[q.row.column],
        frame = frames[col.frame];
      const down = shifts[q.row.column](q.row);
      const line = finishLine(q, k, offsets[k], q.row.y + down, down, col);
      frame.lines.push(line);
      for (const u of q.line.rules) frame.rules.push({ ...u, x: u.x + q.x, y: u.y + line.y });
      frame.links.push(...placeLinks(q.line, q.x, line.top, line.bottom));
      const { ruleAbove, ruleBelow } = r.p.props;
      if (ruleAbove && j === 0) frame.rules.push(bar(ruleAbove, r.p.props, col, line.y, -1));
      if (ruleBelow && r.rest === null && j === r.placed.length - 1)
        frame.rules.push(bar(ruleBelow, r.p.props, col, line.y, 1));
      frame.height = Math.max(
        frame.height,
        q.row.y +
          q.line.desc -
          col.top +
          space.frames[col.frame].inset.t +
          space.frames[col.frame].inset.b,
      );
    });
  });
  return { story: id, frames, overset, missing: [...missing] };
};

const bar = (rule: Rule, props: ParaProps, col: Column, y: number, side: 1 | -1) => {
  const { left, right } = indents(props, col.w);
  return {
    x: col.x + left,
    y: y + side * rule.offset - rule.width / 2,
    w: col.w - left - right,
    h: rule.width,
    paint: rule.color,
  };
};

const finishLine = (
  q: Placed,
  para: number,
  offset: number,
  y: number,
  down: number,
  col: Column,
): Line => {
  const { line } = q;
  let at = line.at;
  if (!at || at.x !== q.x || at.y !== y) {
    // Spaces at the end of a paragraph do not run out of the frame.
    const edge = q.x + q.w;
    at = {
      x: q.x,
      y,
      runs: placeRuns(line.runs, q.x, y),
      xs: line.xs.map((x) => Math.min(x + q.x, Math.max(edge, q.x + line.ink))),
    };
    line.at = at;
  }
  let { runs, xs } = at;
  if (q.marker) runs = [...placeRuns(q.marker.runs, q.marker.x, y), ...runs];
  if (q.drop) {
    const { drop, x } = q.drop;
    runs = [...placeRuns(drop.runs, x, q.drop.y + down), ...runs];
    xs = [...drop.xs.slice(0, drop.end).map((v) => v + x), ...xs];
  }
  const { size, leading } = line;
  // Highlights of lines below each other touch, but do not get much smaller than the letters.
  const spare = Math.max(leading - size, -size * 0.1) / 2;
  return {
    start: offset + q.start,
    end: offset + q.end,
    next: offset + q.next,
    para,
    y,
    top: y - size * 0.78 - spare,
    bottom: y + size * 0.22 + spare,
    xs,
    runs,
    column: col.index,
    x: q.x,
    w: q.w,
  };
};

/** How far each row of each column moves down for the vertical alignment of its frame. */
const columnShifts = (columns: Column[], frames: Container[], results: ParaResult[]) => {
  const rows: Row[][] = columns.map(() => []);
  const low: number[] = columns.map(() => 0);
  const grid = columns.map(() => false);
  for (const r of results)
    for (const q of r.placed) {
      const c = q.row.column,
        list = rows[c];
      if (list[list.length - 1] !== q.row) list.push(q.row);
      low[c] = Math.max(low[c], q.row.y + q.line.desc, q.drop ? q.drop.y : 0);
      if (r.p.props.grid) grid[c] = true;
    }
  return columns.map((c, i) => {
    const { valign } = frames[c.frame];
    const spare = c.bottom - low[i];
    // Text that goes around something has to stay where it is.
    if (valign === "top" || c.obstacles.length || grid[i] || spare <= 0 || !rows[i].length)
      return () => 0;
    if (valign === "spread") {
      const order = new Map(rows[i].map((r, k) => [r, k]));
      const gaps = rows[i].length - 1;
      return (r: Row) => (gaps ? (spare * (order.get(r) ?? 0)) / gaps : 0);
    }
    const down = valign === "middle" ? spare / 2 : spare;
    return () => down;
  });
};

/* ---------- cache ---------- */

const uses = (doc: Doc, paras: Para[]) => ({
  grid: paras.some((p) => p.over.grid ?? styleProps(doc, p.style).para.grid),
  page: hasPageText(paras),
});
const pageText = new WeakMap<Para, boolean>();
const hasPageText = (paras: Para[]) =>
  paras.some((p) => {
    let hit = pageText.get(p);
    if (hit === undefined) {
      hit = p.runs.some((r) => r.text.includes(CH.pageNumber) || r.text.includes(CH.pageCount));
      pageText.set(p, hit);
    }
    return hit;
  });

/** Results for one document object, and the last result of each story with all it was made from. */
const byDoc = new WeakMap<Doc, { rev: number; map: Map<string, StoryLayout> }>();
const latest = new Map<string, { from: unknown[]; out: StoryLayout }>();

/**
 * Lays out a story, or gives back the same object as before when nothing it depends on changed.
 * `surface` is the page that a base page's story is shown on, for its page numbers.
 */
export const layoutStory = (doc: Doc, storyId: Id, surface?: Id): StoryLayout => {
  let mine = byDoc.get(doc);
  if (!mine || mine.rev !== textRev()) {
    mine = { rev: textRev(), map: new Map() };
    byDoc.set(doc, mine);
  }
  const name = surface ? `${storyId} ${surface}` : storyId;
  const known = mine.map.get(name);
  if (known) return known;

  const story = doc.stories[storyId];
  const none: StoryLayout = { story: storyId, frames: [], overset: null, missing: [] };
  if (!story) return none;
  const use = uses(doc, story.paras);
  const space = spaceFor(doc, storyId, surface, use);
  const { baseline } = doc.setup;
  const from = [
    story.paras,
    doc.paraStyles,
    doc.charStyles,
    textRev(),
    doc.setup.language,
    space.key,
    use.grid ? `${baseline.start}/${baseline.step}` : "",
    use.page ? doc.pages.length : 0,
  ];
  const old = latest.get(name);
  let out = old?.from.every((v, i) => v === from[i]) ? old.out : null;
  if (!out) {
    out = space.frames.length ? flow(doc, story.paras, space, storyId) : none;
    // Nothing can be laid out before the first font is there. The next call tries again.
    if (!out) return none;
    if (latest.size > 5000) latest.clear();
    latest.set(name, { from, out });
  }
  mine.map.set(name, out);
  return out;
};

/**
 * The least height at which a container shows all the text that reaches it, including insets.
 * For fitting a frame or a table row to its text.
 */
export const fitHeight = (doc: Doc, storyId: Id, key: string): number | null => {
  const story = doc.stories[storyId];
  if (!story) return null;
  const use = uses(doc, story.paras);
  const space = spaceFor(doc, storyId, undefined, use);
  const at = space.frames.findIndex((f) => f.key === key);
  if (at < 0) return null;
  const { box, inset } = space.frames[at];
  const length = storyLength(story);
  const attempt = (h: number) => {
    const columns = space.columns
      .filter((c) => c.frame <= at)
      .map((c) => (c.frame === at ? { ...c, bottom: box.y + h - inset.b } : c));
    const frames = space.frames.slice(0, at + 1).map((f) => ({ ...f, valign: "top" as const }));
    return flow(doc, story.paras, { frames, columns, key: `${space.key}|fit ${at} ${h}` }, storyId);
  };
  const tall = 20000;
  const most = attempt(tall);
  if (!most) return null;
  const all = most.frames[at].height;
  if (!length) return all;
  const several = space.columns.filter((c) => c.frame === at).length > 1;
  if (!several || most.overset !== null) return Math.ceil(all * 100) / 100;
  let low = inset.t + inset.b,
    high = all;
  for (let i = 0; i < 24 && high - low > 0.05; i++) {
    const mid = (low + high) / 2;
    if (attempt(mid)?.overset === null) high = mid;
    else low = mid;
  }
  return Math.ceil(high * 100) / 100;
};

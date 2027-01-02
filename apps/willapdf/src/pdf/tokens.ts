/** Splits a page's drawing instructions into operators, keeping where each one sits in the bytes. */

export class Name {
  constructor(readonly name: string) {}
}
export class Dict {
  readonly map = new Map<string, Arg>();
}
export type Arg = number | boolean | null | Name | Uint8Array | Arg[] | Dict;
export interface Op {
  op: string;
  args: Arg[];
  start: number;
  end: number;
}

const SPACE = new Uint8Array(256),
  DELIM = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) SPACE[c] = 1;
for (const c of "()<>[]{}/%") DELIM[c.charCodeAt(0)] = 1;
const hex = (c: number) =>
  c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;
const ESCAPES: Record<number, number> = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 };

class Keyword {
  constructor(readonly word: string) {}
}
const CLOSE_ARRAY = new Keyword("]"),
  CLOSE_DICT = new Keyword(">>"),
  END = new Keyword("");

export class Lexer {
  pos = 0;
  constructor(readonly b: Uint8Array) {}

  private skip() {
    const { b } = this;
    while (this.pos < b.length) {
      const c = b[this.pos];
      if (SPACE[c]) this.pos++;
      else if (c === 37)
        while (this.pos < b.length && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++;
      else break;
    }
  }

  next(): Arg | Keyword {
    this.skip();
    const { b } = this;
    if (this.pos >= b.length) return END;
    const c = b[this.pos];
    if (c === 47) return this.name();
    if (c === 40) return this.string();
    if (c === 60) {
      if (b[this.pos + 1] === 60) {
        this.pos += 2;
        return this.dict();
      }
      return this.hexString();
    }
    if (c === 91) {
      this.pos++;
      const out: Arg[] = [];
      for (;;) {
        const v = this.next();
        if (v === CLOSE_ARRAY || v === END) return out;
        if (!(v instanceof Keyword)) out.push(v);
      }
    }
    if (c === 93) {
      this.pos++;
      return CLOSE_ARRAY;
    }
    if (c === 62 && b[this.pos + 1] === 62) {
      this.pos += 2;
      return CLOSE_DICT;
    }
    if (DELIM[c]) {
      this.pos++;
      return new Keyword(String.fromCharCode(c));
    }
    const from = this.pos;
    while (this.pos < b.length && !SPACE[b[this.pos]] && !DELIM[b[this.pos]]) this.pos++;
    const word = String.fromCharCode(...b.subarray(from, Math.min(this.pos, from + 64)));
    if ((c >= 48 && c <= 57) || c === 45 || c === 43 || c === 46) {
      // Some writers produce "--5" or "1.2-3". Readers agree on taking the first number.
      const n = /^[+-]*(\d*\.?\d*)/.exec(word);
      return n?.[1] ? Number.parseFloat(n[1]) * (word[0] === "-" ? -1 : 1) || 0 : 0;
    }
    if (word === "true") return true;
    if (word === "false") return false;
    if (word === "null") return null;
    return new Keyword(word);
  }

  private name() {
    const { b } = this;
    let s = "";
    this.pos++;
    while (this.pos < b.length && !SPACE[b[this.pos]] && !DELIM[b[this.pos]]) {
      let c = b[this.pos++];
      if (c === 35 && hex(b[this.pos]) >= 0 && hex(b[this.pos + 1]) >= 0) {
        c = hex(b[this.pos]) * 16 + hex(b[this.pos + 1]);
        this.pos += 2;
      }
      s += String.fromCharCode(c);
    }
    return new Name(s);
  }
  private string() {
    const { b } = this,
      out: number[] = [];
    let depth = 1;
    this.pos++;
    while (this.pos < b.length) {
      const c = b[this.pos++];
      if (c === 41 && --depth === 0) break;
      if (c === 40) depth++;
      if (c !== 92) {
        out.push(c);
        continue;
      }
      const e = b[this.pos++];
      if (e >= 48 && e <= 55) {
        let n = e - 48;
        for (let i = 0; i < 2 && b[this.pos] >= 48 && b[this.pos] <= 55; i++)
          n = n * 8 + b[this.pos++] - 48;
        out.push(n & 255);
      } else if (e === 13) {
        if (b[this.pos] === 10) this.pos++;
      } else if (e !== 10) out.push(ESCAPES[e] ?? e);
    }
    return Uint8Array.from(out);
  }
  private hexString() {
    const { b } = this,
      out: number[] = [];
    let high = -1;
    this.pos++;
    while (this.pos < b.length) {
      const c = b[this.pos++];
      if (c === 62) break;
      const h = hex(c);
      if (h < 0) continue;
      if (high < 0) high = h;
      else {
        out.push(high * 16 + h);
        high = -1;
      }
    }
    if (high >= 0) out.push(high * 16);
    return Uint8Array.from(out);
  }
  private dict() {
    const d = new Dict();
    for (;;) {
      const k = this.next();
      if (k === CLOSE_DICT || k === END) return d;
      if (!(k instanceof Name)) continue;
      const v = this.next();
      if (v === CLOSE_DICT || v === END) return d;
      if (!(v instanceof Keyword)) d.map.set(k.name, v);
    }
  }

  /** The bytes of a picture that is written into the page itself. */
  private inlineImage(): Op["args"] {
    const { b } = this;
    for (;;) {
      const v = this.next();
      if (v === END) return [];
      if (v instanceof Keyword && v.word === "ID") break;
    }
    this.pos++;
    for (let i = this.pos; i < b.length - 1; i++) {
      if (b[i] !== 69 || b[i + 1] !== 73 || !SPACE[b[i - 1]]) continue;
      if (i + 2 < b.length && !SPACE[b[i + 2]]) continue;
      // Picture data can contain "EI" by chance. Real instructions after it are plain text.
      let plain = true;
      for (let j = i + 2; j < Math.min(b.length, i + 12); j++)
        if (b[j] > 126 || (b[j] < 32 && !SPACE[b[j]])) plain = false;
      if (!plain) continue;
      this.pos = i + 2;
      return [];
    }
    this.pos = b.length;
    return [];
  }

  ops(): Op[] {
    const out: Op[] = [];
    let args: Arg[] = [],
      start = -1;
    for (;;) {
      this.skip();
      if (start < 0) start = this.pos;
      const v = this.next();
      if (v === END) return out;
      if (!(v instanceof Keyword)) {
        args.push(v);
        continue;
      }
      if (v.word === "BI") args = this.inlineImage();
      out.push({ op: v.word, args, start, end: this.pos });
      args = [];
      start = -1;
    }
  }
}
export const parseOps = (b: Uint8Array) => new Lexer(b).ops();

const enc = new TextEncoder();
export const ascii = (s: string) => enc.encode(s);
/** Short numbers, never in the "1e-7" form that PDF does not know. */
export const num = (n: number) => {
  const s = (Math.abs(n) < 5e-6 ? 0 : n).toFixed(5);
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
};
export interface Patch {
  start: number;
  end: number;
  text: string;
}
/** Replaces parts of the bytes. Patches at the same place keep their order. */
export const patch = (b: Uint8Array, patches: Patch[]): Uint8Array => {
  const sorted = patches
    .map((p, i) => ({ ...p, i }))
    .sort((a, z) => a.start - z.start || a.i - z.i);
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const p of sorted) {
    if (p.start > at) parts.push(b.subarray(at, p.start));
    parts.push(ascii(` ${p.text} `));
    at = Math.max(at, p.end);
  }
  parts.push(b.subarray(at));
  return join(parts);
};
export const join = (parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

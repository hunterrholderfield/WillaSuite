import type { CharProps, Para, Run } from "../model/types";
import { BODY, CH } from "../model/types";
import { isSafeLink } from "./document";

type Over = Partial<CharProps>;
const run = (text: string, over: Over = {}): Run => ({ text, style: null, over });
const para = (style: string, runs: Run[], over: Para["over"] = {}): Para => ({
  style,
  over,
  runs: runs.length ? runs : [run("")],
});

const ESCAPED = /^\\([\\`*_{}[\]()#+\-.!|<>~])/;
const SPAN = /^(\*\*\*|___|\*\*|__|\*|_|~~)(?=\S)([\s\S]*?\S)\1/;
/** Bold, italic, struck out, code, links and escaped characters inside a line of Markdown. */
const spans = (text: string, over: Over = {}): Run[] => {
  const out: Run[] = [];
  let plain = "";
  const flush = () => {
    if (plain) out.push(run(plain, over));
    plain = "";
  };
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    let m = ESCAPED.exec(rest);
    if (m) {
      plain += m[1];
      i += m[0].length;
      continue;
    }
    m = /^(`+)([\s\S]*?[^`])\1(?!`)/.exec(rest);
    if (m) {
      plain += m[2];
      i += m[0].length;
      continue;
    }
    m = /^!\[([^\]]*)\]\([^)]*\)/.exec(rest);
    if (m) {
      i += m[0].length;
      continue;
    }
    m =
      /^\[((?:[^[\]]|\[[^\]]*\])*)\]\(\s*<?((?:[^\s()<>]|\([^\s()]*\))*)>?(?:\s+["'][^)]*)?\s*\)/.exec(
        rest,
      ) ?? null;
    if (m) {
      flush();
      out.push(...spans(m[1], isSafeLink(m[2]) ? { ...over, link: m[2], underline: true } : over));
      i += m[0].length;
      continue;
    }
    m = /^<((?:https?:\/\/|mailto:)[^\s>]+)>/.exec(rest);
    if (m) {
      flush();
      out.push(run(m[1].replace(/^mailto:/, ""), { ...over, link: m[1], underline: true }));
      i += m[0].length;
      continue;
    }
    m = SPAN.exec(rest);
    // An underscore inside a word, as in file_name, is only an underscore.
    const inWord =
      m && m[1][0] === "_" && (/\w/.test(text[i - 1] ?? "") || /\w/.test(rest[m[0].length] ?? ""));
    if (m && !inWord) {
      flush();
      const n = m[1].length;
      const add: Over =
        m[1] === "~~"
          ? { strike: true }
          : { ...(n > 1 ? { weight: 700 } : {}), ...(n !== 2 ? { italic: true } : {}) };
      out.push(...spans(m[2], { ...over, ...add }));
      i += m[0].length;
      continue;
    }
    plain += text[i++];
  }
  flush();
  return out;
};

/** Joins hard-wrapped lines. Two spaces or a backslash at the end force a line break. */
const joined = (lines: string[]) =>
  lines
    .map((l, i) =>
      i === lines.length - 1
        ? l.trim()
        : / {2,}$|\\$/.test(l)
          ? l.replace(/\\$/, "").trim() + CH.line
          : `${l.trim()} `,
    )
    .join("");

const markdown = (text: string): Para[] => {
  const lines = text.replace(/^---\n[\s\S]*?\n---(\n|$)/, "").split("\n");
  const out: Para[] = [];
  let block: string[] = [];
  /** What the lines being collected turn into. */
  let make = (t: string) => para(BODY, spans(t));
  const flush = () => {
    if (block.length) out.push(make(joined(block)));
    block = [];
    make = (t) => para(BODY, spans(t));
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(```+|~~~+)/.exec(line);
    if (fence) {
      flush();
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++)
        out.push(para(BODY, [run(lines[i])], { hyphenate: false }));
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const setext = lines[i + 1] && block.length === 0 && /^(=+|-{2,})\s*$/.exec(lines[i + 1]);
    const head = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (head || setext) {
      flush();
      const level = head ? head[1].length : setext && setext[1][0] === "=" ? 1 : 2;
      out.push(
        para(
          ["title", "heading", "subheading"][Math.min(level, 3) - 1],
          spans(head ? head[2] : line.trim()),
        ),
      );
      if (!head) i++;
      continue;
    }
    if (/^ {0,3}([-*_])( *\1){2,} *$/.test(line)) {
      flush();
      continue;
    }
    const item = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const depth = Math.min(4, Math.floor(item[1].replace(/\t/g, "    ").length / 2));
      const list = item[2] ? "number" : "bullet";
      make = (t) => para(BODY, spans(t), { list, left: 14 * (depth + 1), first: -14 });
      block.push(item[3].replace(/^\[[ x]\]\s+/i, ""));
      continue;
    }
    const quote = /^ {0,3}>\s?(.*)$/.exec(line);
    if (quote) {
      if (!block.length)
        make = (t) => para(BODY, spans(t, { italic: true }), { left: 14, right: 14 });
      if (quote[1].trim()) block.push(quote[1]);
      else flush();
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flush();
      if (!/^[\s|:-]+$/.test(line))
        out.push(
          para(
            BODY,
            spans(
              line
                .trim()
                .slice(1, -1)
                .split("|")
                .map((c) => c.trim())
                .join("\t"),
            ),
          ),
        );
      continue;
    }
    block.push(line);
  }
  flush();
  return out;
};

const plain = (text: string): Para[] => {
  const lines = text.split("\n");
  const full = lines.filter((l) => l.trim());
  // Lines of an even, moderate length with blank lines between groups were wrapped by hand.
  const long = full.filter((l) => l.length > 45).length;
  const wrapped =
    full.length > 3 &&
    full.length < lines.length &&
    long > full.length / 2 &&
    full.every((l) => l.length <= 100);
  const parts = wrapped
    ? text.split(/\n\s*\n/).map((b) => joined(b.split("\n").map((l) => l.trimEnd())))
    : lines;
  return parts.filter((p) => p.trim()).map((p) => para(BODY, [run(p.trim())]));
};

/** Turns a text or Markdown file into paragraphs in the styles every document starts with. */
export const parseText = (name: string, text: string): Para[] => {
  const t = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const out = /\.(md|markdown)$/i.test(name) ? markdown(t) : plain(t);
  return out.length ? out : [para(BODY, [])];
};

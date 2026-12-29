import { expect, test } from "vitest";
import { parseCaptions, splitCaption, untangle, writeCaptions } from "../src/core/captions";
import type { Caption, Rate } from "../src/core/types";

const r: Rate = [30, 1];
const cap = (start: number, end: number, text: string): Caption => ({
  id: `${start}`,
  start,
  end,
  text,
});
const brief = (cs: Caption[]) => cs.map((c) => [c.start, c.end, c.text]);

test("reads SRT with a byte order mark, Windows line ends and tags", () => {
  const srt =
    "\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Hello</i>\r\n{\\an8}there\r\n\r\n2\r\n00:01:00,000 --> 00:01:01,000\r\n5 < 6 &amp; 7\r\n";
  expect(brief(parseCaptions(srt, r))).toEqual([
    [30, 75, "Hello\nthere"],
    [1800, 1830, "5 < 6 & 7"],
  ]);
});

test("reads messy SRT: no blank lines, no numbers, short times, dots, positions", () => {
  const srt = `1
0:0:1.5 --> 0:0:2.0 X1:40 X2:600
One
2
00:03 -> 00:04
Two

00:00:05,000 --> 00:00:06,000


Three`;
  expect(brief(parseCaptions(srt, r))).toEqual([
    [45, 60, "One"],
    [90, 120, "Two"],
    [150, 180, "Three"],
  ]);
});

test("keeps a caption that is only a number", () => {
  const srt = "1\n00:00:01,000 --> 00:00:02,000\n2026\n\n2\n00:00:03,000 --> 00:00:04,000\nYes";
  expect(brief(parseCaptions(srt, r)).map((c) => c[2])).toEqual(["2026", "Yes"]);
});

test("reads WebVTT with settings, voices, styles, notes and named cues", () => {
  const vtt = `WEBVTT - my film

STYLE
::cue { color: red }

intro
00:01.000 --> 00:02.000 align:start position:10%
<v Maya>Good <c.loud>morning</c> &lt;you&gt;

NOTE a remark
over two lines

second
00:03.000 --> 00:04.000
<00:03.500>Bye`;
  expect(brief(parseCaptions(vtt, r))).toEqual([
    [30, 60, "Good morning <you>"],
    [90, 120, "Bye"],
  ]);
});

test("skips cues that end before they start and empty ones", () => {
  const srt =
    "1\n00:00:05,000 --> 00:00:02,000\nBad\n\n2\n00:00:06,000 --> 00:00:07,000\n\n3\n00:00:08,000 --> 00:00:09,000\nGood";
  expect(brief(parseCaptions(srt, r))).toEqual([[240, 270, "Good"]]);
});

test("says so when a file has no captions", () => {
  expect(() => parseCaptions("just a letter", r)).toThrow(/SRT or VTT/);
});

test("untangles order and overlaps", () => {
  const out = untangle([cap(50, 90, "b"), cap(0, 60, "a"), cap(50, 95, "c"), cap(200, 210, "d")]);
  expect(brief(out)).toEqual([
    [0, 50, "a"],
    [50, 95, "b\nc"],
    [200, 210, "d"],
  ]);
});

test.each(["srt", "vtt"] as const)("%s survives a round trip at 29.97", (format) => {
  const rate: Rate = [30000, 1001];
  const list = [
    cap(0, 31, "One\nline"),
    cap(107_893, 107_950, "a < b & c > d"),
    cap(107_950, 107_951, "2"),
  ];
  expect(brief(parseCaptions(writeCaptions(list, rate, format), rate))).toEqual(brief(list));
});

test("writes standard SRT and drops blank lines inside a caption", () => {
  expect(writeCaptions([cap(30, 45, "Hi\n\nyou"), cap(50, 60, " ")], r, "srt")).toBe(
    "1\n00:00:01,000 --> 00:00:01,500\nHi\nyou\n",
  );
});

test("splits at the text cursor, or at the word nearest a frame", () => {
  const c = cap(0, 100, "one two three four");
  expect(brief(splitCaption(c, { caret: 8 })!)).toEqual([
    [0, 44, "one two"],
    [44, 100, "three four"],
  ]);
  expect(brief(splitCaption(c, { frame: 80 })!)).toEqual([
    [0, 80, "one two three"],
    [80, 100, "four"],
  ]);
  expect(splitCaption(cap(4, 5, "x"), {})).toBeNull();
});

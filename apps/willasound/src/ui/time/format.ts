/** Positions as text, and back. */

import type { Project } from "../../model/types";
import type { State } from "../../state/store";

export type TimeFormat = State["timeFormat"];

export const beatLength = (p: Project) => (p.rate * 60) / p.tempo.bpm;

/** 62.5 becomes "1:02.500". Rounds first, so that 59.9996 never reads "0:60.000". */
export const clock = (seconds: number, decimals: number): string => {
  const unit = 10 ** decimals,
    total = Math.round(Math.abs(seconds) * unit),
    whole = Math.floor(total / unit),
    h = Math.floor(whole / 3600),
    m = Math.floor(whole / 60) % 60,
    pad = (n: number) => String(n).padStart(2, "0");
  return (
    (seconds < 0 && total ? "-" : "") +
    (h ? `${h}:${pad(m)}` : m) +
    `:${pad(whole % 60)}` +
    (decimals ? `.${String(total % unit).padStart(decimals, "0")}` : "")
  );
};

/** Bar, beat and a decimal part of the beat: "3.2.500" is halfway through the second beat of bar 3. */
export const barsAndBeats = (at: number, p: Project, decimals: number): string => {
  const unit = 10 ** decimals,
    total = Math.max(0, Math.round((at / beatLength(p)) * unit)),
    beat = Math.floor(total / unit),
    text = `${Math.floor(beat / p.tempo.beats) + 1}.${(beat % p.tempo.beats) + 1}`;
  return decimals ? `${text}.${String(total % unit).padStart(decimals, "0")}` : text;
};

/** `precise` is for fields people type in; without it the text is short enough for a readout. */
export const formatTime = (
  samples: number,
  project: Project,
  format: TimeFormat,
  precise = false,
): string => {
  if (format === "samples") return Math.round(samples).toLocaleString("en-US");
  if (format === "beats") return barsAndBeats(samples, project, precise ? 3 : 0);
  return clock(samples / project.rate, precise ? 3 : 1);
};

/**
 * Reads what a person typed, in samples, or null when it makes no sense. Anything with a colon, "s" or
 * "ms" is a time in every format; a plain number is seconds, bars or samples.
 */
export const parseTime = (text: string, project: Project, format: TimeFormat): number | null => {
  const t = text.trim().toLowerCase(),
    unit = /^([\d.,]+)\s*(ms|s)$/.exec(t);
  if (unit) {
    const n = Number(unit[1].replace(",", "."));
    return Number.isFinite(n)
      ? Math.round((n * project.rate) / (unit[2] === "ms" ? 1000 : 1))
      : null;
  }
  if (format === "time" || t.includes(":")) {
    if (!/^(\d+:){0,2}\d*([.,]\d*)?$/.test(t) || !/\d/.test(t)) return null;
    const seconds = t
      .replace(",", ".")
      .split(":")
      .reduce((n, part) => n * 60 + Number(part || 0), 0);
    return Number.isFinite(seconds) ? Math.round(seconds * project.rate) : null;
  }
  if (format === "samples") {
    const digits = t.replace(/[\s,.']/g, "");
    return /^\d+$/.test(digits) ? Number(digits) : null;
  }
  const m = /^(\d+)(?:[.|\s]+(\d+))?(?:[.|\s]+(\d+))?$/.exec(t);
  if (!m) return null;
  const beats =
    (Number(m[1]) - 1) * project.tempo.beats + Number(m[2] ?? 1) - 1 + Number(`0.${m[3] ?? 0}`);
  return beats < 0 ? null : Math.round(beats * beatLength(project));
};

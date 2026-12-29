import { Button, Dialog } from "@willasuite/ui";
import { useEffect, useRef, useState } from "react";
import { sequenceLength, timecode } from "../core/time";
import {
  type ExportSettings,
  estimateSize,
  exportSequence,
  FORMATS,
  type Format,
  whyNot,
} from "../engine/export";
import { baseName, pickSavePath } from "../engine/files";
import { get, set, useSequence } from "../state/store";
import { pause } from "../state/transport";
import { Check, Select } from "./controls";

let wanted: Format | null = null;
/** Opens the dialog, with a format already chosen when one is given. */
export function openExport(format?: Format) {
  wanted = format ?? null;
  set({ dialog: "export" });
}

const HEIGHTS = [2160, 1440, 1080, 720, 480];
const QUALITY: [ExportSettings["quality"], string][] = [
  ["small", "Small file"],
  ["good", "Good"],
  ["best", "Best"],
];

export function fileSize(bytes: number) {
  if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
  if (bytes < 1e9) return `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

export function timeLeft(seconds: number) {
  if (seconds < 5) return "a few seconds left";
  if (seconds < 60) return `about ${Math.ceil(seconds / 5) * 5} seconds left`;
  const m = Math.round(seconds / 60);
  if (m < 60) return `about ${m} ${m === 1 ? "minute" : "minutes"} left`;
  const h = Math.floor(m / 60);
  return `about ${h} ${h === 1 ? "hour" : "hours"} ${m % 60} minutes left`;
}

type Phase =
  | { at: "choose"; problem?: string }
  | { at: "work"; done: number; total: number; left: string }
  | { at: "done"; file: string; warnings: string[] };

let remembered: Pick<ExportSettings, "format" | "quality" | "captions"> = {
  format: "mp4",
  quality: "good",
  captions: true,
};

export function ExportDialog() {
  const seq = useSequence();
  const length = sequenceLength(seq);
  const range = { from: seq.range.in ?? 0, to: Math.min(length, seq.range.out ?? length) };
  const marked = (seq.range.in !== null || seq.range.out !== null) && range.to > range.from;
  const [chosen, setChosen] = useState(() => {
    const first = { ...remembered, format: wanted ?? remembered.format, height: seq.height };
    wanted = null;
    return first;
  });
  const [part, setPart] = useState<"all" | "marked">(marked ? "marked" : "all");
  const [reasons, setReasons] = useState<Partial<Record<Format, string | null>>>({});
  const [phase, setPhase] = useState<Phase>({ at: "choose" });
  const stop = useRef<AbortController | null>(null);

  const { frame } = get();
  const still = chosen.format === "png";
  const span = still
    ? { from: Math.min(frame, Math.max(0, length - 1)), to: Math.min(frame, length - 1) + 1 }
    : part === "marked" && marked
      ? range
      : { from: 0, to: length };
  const settings: ExportSettings = { ...chosen, ...span };
  const def = FORMATS.find((f) => f.id === chosen.format);
  const sound = chosen.format === "wav";
  const { height, quality } = chosen;

  // Only size and quality change what a computer can make.
  useEffect(() => {
    let live = true;
    Promise.all(
      FORMATS.map(async (f) => [f.id, await whyNot(seq, { ...settings, format: f.id })] as const),
    ).then((all) => {
      if (!live) return;
      const next: typeof reasons = Object.fromEntries(all);
      setReasons(next);
      // Starts on a format that works rather than on a refusal.
      if (next[chosen.format]) {
        const works = FORMATS.find((f) => !next[f.id] && f.id !== "png" && f.id !== "wav");
        if (works) setChosen((c) => ({ ...c, format: works.id }));
      }
    });
    return () => {
      live = false;
    };
  }, [seq, height, quality]);
  useEffect(() => () => stop.current?.abort(), []);

  const close = () => {
    if (phase.at !== "work") set({ dialog: null });
  };

  const run = async () => {
    if (!def) return;
    remembered = {
      format: still ? remembered.format : chosen.format,
      quality,
      captions: chosen.captions,
    };
    pause();
    try {
      const name = still
        ? `${seq.name} ${timecode(seq.rate, span.from).replace(/:/g, ".")}`
        : seq.name;
      const path = await pickSavePath(`${name}.${def.ext}`, {
        name: def.label,
        extensions: [def.ext],
      });
      if (!path) return;
      const abort = new AbortController();
      stop.current = abort;
      const began = performance.now();
      let shown = 0;
      setPhase({ at: "work", done: 0, total: span.to - span.from, left: "" });
      const warnings = await exportSequence(
        get().project,
        seq,
        settings,
        path,
        (done, total) => {
          const now = performance.now();
          if (now - shown < 100 && done < total) return;
          shown = now;
          const spent = (now - began) / 1000;
          // The first moments say little about the rest.
          const left = spent > 2 && done > 0 ? timeLeft((spent / done) * (total - done)) : "";
          setPhase({ at: "work", done, total, left });
        },
        abort.signal,
      );
      if (abort.signal.aborted) setPhase({ at: "choose" });
      else setPhase({ at: "done", file: baseName(path), warnings });
    } catch (e) {
      const cancelled = stop.current?.signal.aborted;
      setPhase({
        at: "choose",
        problem: cancelled
          ? undefined
          : `The export stopped. ${e instanceof Error ? e.message : e}`,
      });
    }
  };

  if (phase.at === "work") {
    const k = phase.total ? phase.done / phase.total : 0;
    return (
      <Dialog
        open
        title="Exporting"
        onClose={() => {}}
        footer={<Button onClick={() => stop.current?.abort()}>Cancel</Button>}
      >
        <div className="working">
          <progress value={k} max={1} aria-label="Export progress" />
          <p>
            <b>{Math.floor(k * 100)}%</b>
            <span>{phase.left || "Working out the time"}</span>
          </p>
        </div>
      </Dialog>
    );
  }
  if (phase.at === "done")
    return (
      <Dialog
        open
        title="Export finished"
        onClose={close}
        footer={
          <>
            <Button onClick={() => setPhase({ at: "choose" })}>Export again</Button>
            <Button variant="primary" onClick={close}>
              Done
            </Button>
          </>
        }
      >
        <p className="saved">
          Saved as <b>{phase.file}</b>
        </p>
        {phase.warnings.length > 0 && (
          <ul className="warnings">
            {phase.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
      </Dialog>
    );

  const shape = seq.width / seq.height;
  const even = (n: number) => Math.round(n / 2) * 2;
  const sizes = [...new Set([seq.height, ...HEIGHTS.filter((h) => h < seq.height)])];
  const reason = reasons[chosen.format];
  const empty = length === 0;
  const refused = FORMATS.filter((f) => reasons[f.id]);
  return (
    <Dialog
      open
      title="Export"
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={empty || !def || Boolean(reason)} onClick={run}>
            {still ? "Save frame" : "Export"}
          </Button>
        </>
      }
    >
      <div className="export-form">
        <fieldset className="formats">
          <legend className="sr">Format</legend>
          {FORMATS.map((f) => (
            <label key={f.id} title={reasons[f.id] ?? undefined}>
              <input
                type="radio"
                name="format"
                checked={f.id === chosen.format}
                disabled={Boolean(reasons[f.id])}
                onChange={() => setChosen({ ...chosen, format: f.id })}
              />
              <b>{f.label}</b>
              <small>{f.hint}</small>
            </label>
          ))}
        </fieldset>
        {refused.map((f) => (
          <p key={f.id} className="note">
            {f.label}: {reasons[f.id]}
          </p>
        ))}
        {!sound && (
          <div className="field">
            <span>Resolution</span>
            <Select
              label="Resolution"
              value={String(height)}
              options={sizes.map((h) => [
                String(h),
                `${even(h * shape)} × ${even(h)}${h === seq.height ? " (full size)" : ""}`,
              ])}
              onChange={(v) => setChosen({ ...chosen, height: Number(v) })}
            />
          </div>
        )}
        {!sound && !still && (
          <div className="field">
            <span>Quality</span>
            <Select
              label="Quality"
              value={quality}
              options={QUALITY}
              onChange={(v) => setChosen({ ...chosen, quality: v })}
            />
          </div>
        )}
        <div className="field">
          <span>{still ? "Frame" : "Part"}</span>
          {still ? (
            <span className="mono">{timecode(seq.rate, span.from)}</span>
          ) : (
            <Select
              label="Part to export"
              value={marked ? part : "all"}
              disabled={!marked}
              options={[
                ["all", "Whole sequence"],
                ["marked", "Marked range"],
              ]}
              onChange={setPart}
            />
          )}
        </div>
        {!sound && seq.captions.length > 0 && (
          <Check
            checked={chosen.captions}
            onChange={(captions) => setChosen({ ...chosen, captions })}
          >
            Draw captions on the picture
          </Check>
        )}
        <p className="summary">
          {empty ? (
            "The sequence is empty. Add a clip first."
          ) : (
            <>
              {!still && (
                <span>
                  Length <b className="mono">{timecode(seq.rate, span.to - span.from)}</b>
                </span>
              )}
              <span>
                About <b>{fileSize(estimateSize(seq, settings))}</b>
              </span>
            </>
          )}
        </p>
        {phase.problem && (
          <p className="problem" role="alert">
            {phase.problem}
          </p>
        )}
      </div>
    </Dialog>
  );
}

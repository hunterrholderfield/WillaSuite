import { Button } from "@willasuite/ui";
import { useEffect, useState } from "react";
import { measureAsync } from "../dsp/jobs";
import type { Loudness } from "../dsp/loudness";
import { readSound } from "../model/audio";
import { clamp, type Sound, soundById } from "../model/types";
import { run } from "../state/commands";
import { renameSound } from "../state/session";
import { get, set, useStore } from "../state/store";
import { ClipInspector } from "./effects/ClipInspector";
import { TrackInspector } from "./effects/TrackInspector";
import { PhaseMeter } from "./meter/PhaseMeter";
import { SpectrumMeter } from "./meter/SpectrumMeter";
import { TextField } from "./mix/controls";
import { formatTime, parseTime } from "./time/format";

const level = (db: number, unit = "dB") =>
  Number.isFinite(db) ? `${db.toFixed(1)} ${unit}` : "Silent";

/** Measures the selection or the whole sound, shortly after either stops changing. */
const useLoudness = (sound: Sound, from: number, to: number) => {
  const rate = useStore((s) => s.project.rate),
    [result, setResult] = useState<Loudness | null>(null);
  useEffect(() => {
    if (to <= from) return setResult(null);
    const stop = new AbortController();
    const timer = setTimeout(() => {
      measureAsync(readSound(sound, from, to), rate, { signal: stop.signal })
        .then((r) => !stop.signal.aborted && setResult(r))
        .catch(() => {});
    }, 350);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [sound, from, to, rate]);
  return result;
};

function SoundInspector({ sound }: { sound: Sound }) {
  const sel = useStore((s) => s.waveSel),
    project = useStore((s) => s.project),
    format = useStore((s) => s.timeFormat),
    band = useStore((s) => s.band),
    chosen = sel.to > sel.from,
    from = chosen ? sel.from : 0,
    to = chosen ? sel.to : sound.length,
    loud = useLoudness(sound, from, to);
  const time = (label: string, at: number, change: (at: number) => void) => (
    <div className="pair">
      <span>{label}</span>
      <TextField
        className="mx-value"
        label={label}
        text={formatTime(at, project, format, true)}
        onText={(text) => {
          const v = parseTime(text, project, format);
          if (v !== null) change(clamp(Math.round(v), 0, sound.length));
        }}
      />
    </div>
  );
  const select = (a: number, b: number) =>
    set({ waveSel: { from: Math.min(a, b), to: Math.max(a, b) }, waveCursor: Math.min(a, b) });
  return (
    <>
      <section aria-label="Sound">
        <TextField
          className="title-field"
          label="Name of the sound"
          text={sound.name}
          onText={(t) => renameSound(sound.id, t)}
        />
        <p className="soft">
          {formatTime(sound.length, project, "time")} {sound.channels === 2 ? "stereo" : "mono"},{" "}
          {project.rate / 1000} kHz
        </p>
        <Button onClick={() => run("place")}>Add to the timeline</Button>
      </section>
      <section aria-label="Selection">
        <h3>Selection</h3>
        {time("From", sel.from, (at) => select(at, Math.max(at, get().waveSel.to)))}
        {time("To", sel.to, (at) => select(Math.min(at, get().waveSel.from), at))}
        {time("Length", sel.to - sel.from, (n) =>
          select(get().waveSel.from, Math.min(sound.length, get().waveSel.from + n)),
        )}
        {band && (
          <div className="pair">
            <span>Frequencies</span>
            <span>
              {Math.round(band.low)} to {Math.round(band.high)} Hz
            </span>
          </div>
        )}
      </section>
      <section aria-label="Loudness">
        <h3>Loudness {chosen ? "of the selection" : "of the sound"}</h3>
        <dl>
          <dt>Overall</dt>
          <dd>{loud ? level(loud.integrated, "LUFS") : "…"}</dd>
          <dt>Loudest moment</dt>
          <dd>{loud ? level(loud.shortTermMax, "LUFS") : "…"}</dd>
          <dt>Range</dt>
          <dd>{loud ? level(loud.range, "LU") : "…"}</dd>
          <dt>True peak</dt>
          <dd data-bad={(loud && loud.truePeak > 0) || undefined}>
            {loud ? level(loud.truePeak) : "…"}
          </dd>
          <dt>Average</dt>
          <dd>{loud ? level(loud.rms) : "…"}</dd>
          <dt>Clipped samples</dt>
          <dd data-bad={(loud && loud.clipped > 0) || undefined}>
            {loud ? loud.clipped.toLocaleString() : "…"}
          </dd>
        </dl>
      </section>
      <section aria-label="Live">
        <h3>While playing</h3>
        <div className="live-spectrum">
          <SpectrumMeter />
        </div>
        <div className="live-phase">
          <PhaseMeter />
        </div>
      </section>
    </>
  );
}

export function Inspector() {
  const sound = useStore((s) => (s.view === "wave" ? soundById(s.project, s.open) : undefined));
  return (
    <aside className="inspector" aria-label="Settings of what is selected">
      {sound ? (
        <SoundInspector key={sound.id} sound={sound} />
      ) : (
        <>
          <ClipInspector />
          <TrackInspector />
        </>
      )}
    </aside>
  );
}

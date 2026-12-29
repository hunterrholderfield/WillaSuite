import { useEffect, useRef } from "react";
import { type Levels, levels } from "../../engine/preview";
import { patchTrack, setMasterVolume } from "../../state/actions";
import { useSequence, useStore } from "../../state/store";
import { NumberField, Slider } from "../controls";

const LOW = -60;
const HIGH = 12;
const place = (db: number) => Math.min(1, Math.max(0, (db - LOW) / (HIGH - LOW)));
const TICKS = [12, 0, -12, -24, -36, -48];
/** How quickly a meter falls, in decibels a second. */
const FALL = 28;

type Read = (now: Levels) => [number, number];
const readers = new Map<HTMLElement, Read>();

/** Moves every meter from one loop, and rests once playback has stopped and they have fallen. */
function useMeterLoop() {
  const playing = useStore((s) => s.shuttle !== 0);
  useEffect(() => {
    const shown = new Map<HTMLElement, [number, number]>();
    let last = performance.now();
    let raf = 0;
    const tick = (time: number) => {
      const fall = ((time - last) / 1000) * FALL;
      last = time;
      const now = levels();
      let moving = playing;
      for (const [el, read] of readers) {
        const before = shown.get(el) ?? [LOW, LOW];
        const target = playing ? read(now) : [LOW, LOW];
        const next = before.map((v, i) => Math.max(target[i], v - fall, LOW)) as [number, number];
        shown.set(el, next);
        if (next.some((v) => v > LOW)) moving = true;
        next.forEach((v, i) => {
          const bar = el.children[i] as HTMLElement;
          bar.style.setProperty("--empty", `${(1 - place(v)) * 100}%`);
          if (target[i] >= 0) bar.classList.add("over");
        });
      }
      if (moving) raf = requestAnimationFrame(tick);
    };
    if (playing)
      for (const el of readers.keys()) for (const b of el.children) b.classList.remove("over");
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
}

function Meter({ read, dim }: { read: Read; dim?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    const el = ref.current!;
    readers.set(el, (l) => latest.current(l));
    return () => {
      readers.delete(el);
    };
  }, []);
  return (
    <div ref={ref} className={dim ? "meter dim" : "meter"} aria-hidden="true">
      <i />
      <i />
    </div>
  );
}

function Strip(p: {
  name: string;
  volume: number;
  onVolume: (db: number) => void;
  read: Read;
  dim?: boolean;
  children?: React.ReactNode;
  foot?: React.ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: A fieldset brings its own layout.
    <div className="chan" role="group" aria-label={p.name}>
      <span className="chan-name" title={p.name}>
        {p.name}
      </span>
      {p.children}
      <div className="fader">
        <span className="ticks" aria-hidden="true">
          {TICKS.map((t) => (
            <i
              key={t}
              style={{ bottom: `calc(var(--knob) / 2 + (100% - var(--knob)) * ${place(t)})` }}
            >
              {t}
            </i>
          ))}
        </span>
        <Slider
          vertical
          label={`${p.name} volume`}
          value={p.volume}
          min={LOW}
          max={HIGH}
          step={0.5}
          reset={0}
          onChange={p.onVolume}
        />
        <Meter read={p.read} dim={p.dim} />
      </div>
      <NumberField
        label={`${p.name} volume in decibels`}
        value={p.volume}
        min={LOW}
        max={HIGH}
        step={0.5}
        unit="dB"
        onChange={p.onVolume}
      />
      {p.foot}
    </div>
  );
}

const SILENT: [number, number] = [-100, -100];

export function Mixer() {
  const seq = useSequence();
  useMeterLoop();
  const soloed = seq.audio.some((t) => t.solo);
  return (
    <div className="mixer">
      <div className="chans">
        {seq.audio.map((t) => (
          <Strip
            key={t.id}
            name={t.name}
            volume={t.volume}
            dim={t.muted || (soloed && !t.solo)}
            read={(l) => l.tracks[t.id] ?? SILENT}
            onVolume={(volume) => patchTrack(t.id, { volume }, `volume-${t.id}`)}
            foot={
              <span className="chan-keys">
                <button
                  type="button"
                  className="letter mute"
                  aria-label={`Mute ${t.name}`}
                  title="Mute"
                  aria-pressed={t.muted}
                  onClick={() => patchTrack(t.id, { muted: !t.muted })}
                >
                  M
                </button>
                <button
                  type="button"
                  className="letter"
                  aria-label={`Solo ${t.name}`}
                  title="Solo: hear only soloed tracks"
                  aria-pressed={t.solo}
                  onClick={() => patchTrack(t.id, { solo: !t.solo })}
                >
                  S
                </button>
              </span>
            }
          >
            <span className="pan">
              <Slider
                label={`${t.name} pan`}
                value={t.pan}
                min={-100}
                max={100}
                reset={0}
                onChange={(pan) => patchTrack(t.id, { pan }, `pan-${t.id}`)}
              />
              <small>
                {t.pan === 0 ? "Center" : t.pan < 0 ? `Left ${-t.pan}` : `Right ${t.pan}`}
              </small>
            </span>
          </Strip>
        ))}
      </div>
      <Strip
        name="Master"
        volume={seq.masterVolume}
        read={(l) => l.master}
        onVolume={(db) => setMasterVolume(db, "master")}
      />
    </div>
  );
}

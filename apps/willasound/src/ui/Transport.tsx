import { Button, IconButton } from "@willasuite/ui";
import { useEffect, useRef } from "react";
import { run } from "../state/commands";
import { setTempo } from "../state/mix";
import { get, set, useStore } from "../state/store";
import { position } from "../state/transport";
import { cancelBusy } from "../state/wave";
import { Icon } from "./icons";
import { LevelMeter } from "./meter/LevelMeter";
import { TextField } from "./mix/controls";
import { MainFader } from "./mix/parts";
import { formatTime } from "./time/format";

const FORMATS = ["time", "beats", "samples"] as const;

/** The position, written straight to the page so that nothing else is drawn again on each frame. */
function Clock() {
  const ref = useRef<HTMLSpanElement>(null),
    format = useStore((s) => s.timeFormat),
    moving = useStore((s) => s.transport !== "stopped");
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      const s = get(),
        at = Math.max(0, position(s.view === "wave" ? "wave" : "mix"));
      if (ref.current) ref.current.textContent = formatTime(at, s.project, format, true);
    };
    draw();
    if (!moving) return useStore.subscribe(draw);
    const tick = () => {
      draw();
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [format, moving]);
  return (
    <button
      type="button"
      className="clock"
      title="Click to change between time, beats and samples"
      onClick={() => set({ timeFormat: FORMATS[(FORMATS.indexOf(format) + 1) % FORMATS.length] })}
    >
      <span ref={ref} />
    </button>
  );
}

const Toggle = ({
  name,
  label,
  keyName,
}: {
  name: "loop" | "snap" | "follow" | "metronome";
  label: string;
  keyName?: string;
}) => {
  const on = useStore((s) => s[name]);
  return (
    <IconButton
      label={keyName ? `${label} (${keyName})` : label}
      pressed={on}
      onClick={() => run(name)}
    >
      <Icon name={name} />
    </IconButton>
  );
};

function Busy() {
  const busy = useStore((s) => s.busy);
  if (!busy) return null;
  return (
    <div className="busy" role="status">
      <span>{busy.label}</span>
      <progress value={busy.progress || undefined} max={1} aria-label={busy.label} />
      <Button variant="plain" onClick={cancelBusy}>
        Cancel
      </Button>
    </div>
  );
}

export function Transport() {
  const state = useStore((s) => s.transport),
    tempo = useStore((s) => s.project.tempo);
  return (
    <footer className="transport">
      <Clock />
      <div className="row buttons">
        <IconButton label="Go to the start (Home)" onClick={() => run("start")}>
          <Icon name="start" />
        </IconButton>
        <IconButton
          className="play"
          label={state === "stopped" ? "Play (Space)" : "Stop (Space)"}
          onClick={() => run("play")}
        >
          <Icon name={state === "stopped" ? "play" : "stop"} />
        </IconButton>
        <IconButton
          className="record"
          label={state === "recording" ? "Stop recording (R)" : "Record (R)"}
          pressed={state === "recording"}
          onClick={() => run("record")}
        >
          <Icon name="record" />
        </IconButton>
        <IconButton label="Go to the end (End)" onClick={() => run("end")}>
          <Icon name="end" />
        </IconButton>
      </div>
      <div className="row">
        <Toggle name="loop" label="Loop" keyName="L" />
        <Toggle name="snap" label="Snap" keyName="N" />
        <Toggle name="follow" label="Follow the playhead" />
        <Toggle name="metronome" label="Metronome" keyName="K" />
      </div>
      <div className="row tempo">
        <TextField
          className="mx-value"
          label="Tempo in beats per minute"
          text={String(tempo.bpm)}
          onText={(t) => {
            const bpm = Number(t.replace(",", "."));
            if (bpm >= 20 && bpm <= 400) setTempo({ bpm });
          }}
        />
        <span className="soft">bpm,</span>
        <TextField
          className="mx-value beats"
          label="Beats per bar"
          text={String(tempo.beats)}
          onText={(t) => {
            const beats = Math.round(Number(t));
            if (beats >= 1 && beats <= 32) setTempo({ beats });
          }}
        />
        <span className="soft">to a bar</span>
      </div>
      <Busy />
      <div className="main-level">
        <LevelMeter id="main" direction="right" />
        <MainFader direction="right" />
      </div>
    </footer>
  );
}

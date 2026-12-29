import { Willa } from "@willasuite/mascot";
import { Button, Dialog, NumberField, Segmented, Switch, type Theme } from "@willasuite/ui";
import { useEffect, useRef, useState } from "react";
import { effectById } from "../dsp/effects";
import { processById } from "../dsp/processes";
import { defaults, type EffectDef, type ProcessDef } from "../dsp/types";
import { listInputs } from "../engine/record";
import type { InputDevice } from "../engine/types";
import { FORMATS, type FormatId } from "../io/encode";
import type { WavDepth } from "../io/wav";
import { type Params, RATES, uid } from "../model/types";
import { keyLabel, labelOf, MENUS } from "../state/commands";
import { createSession, type ExportOptions, exportAudio, exportChoices } from "../state/session";
import { get, set, useStore } from "../state/store";
import { play, setTrial, stop } from "../state/transport";
import { applyEffects, applyProcess } from "../state/wave";
import { EffectEditor } from "./effects/EffectEditor";
import { ParamList } from "./effects/ParamList";
import { Select } from "./mix/controls";

const close = () => set({ dialog: null });
const kHz = (rate: number) => `${rate / 1000} kHz`;

/** Settings used last time, while the app is open. */
const remembered = new Map<string, Params>();

function NewDialog() {
  const [rate, setRate] = useState(48000);
  const make = () => {
    close();
    void createSession(rate);
  };
  return (
    <Dialog
      open
      title="New session"
      onClose={close}
      footer={
        <Button variant="primary" onClick={make}>
          Create
        </Button>
      }
    >
      <Segmented
        label="Sample rate"
        value={String(rate)}
        options={RATES.map((r) => ({ value: String(r), label: kHz(r) }))}
        onChange={(v) => setRate(Number(v))}
      />
      <p className="soft">
        48 kHz suits almost everything. Choose 44.1 kHz for a CD. Files with another rate are
        converted when you import them.
      </p>
    </Dialog>
  );
}

function ProcessDialog({ def }: { def: ProcessDef }) {
  const [params, setParams] = useState<Params>(
      () =>
        remembered.get(def.id) ?? {
          ...defaults(def.params),
          ...(def.id === "clicks" ? get().project.tempo : {}),
        },
    ),
    [seconds, setSeconds] = useState(5),
    noise = useStore((s) => !!s.noise),
    chosen = useStore((s) => s.waveSel.to > s.waveSel.from),
    missing = def.needsNoise && !noise;
  const apply = () => {
    remembered.set(def.id, params);
    close();
    void applyProcess(def.id, params, seconds);
  };
  return (
    <Dialog
      open
      title={def.name}
      onClose={close}
      footer={
        <Button variant="primary" disabled={missing} onClick={apply}>
          {def.generates ? "Add" : "Apply"}
        </Button>
      }
    >
      <p className="soft">
        {def.summary}.{" "}
        {def.generates
          ? chosen
            ? "Replaces the selection."
            : "Goes in at the cursor."
          : `Changes ${chosen ? "the selection" : "all of the sound"}.`}
      </p>
      {missing && (
        <p className="notice">
          First select a moment with only the noise and choose Sound, Learn noise from the
          selection.
        </p>
      )}
      {def.presets?.length ? (
        <Select
          label="Presets"
          value=""
          onChange={(v) =>
            setParams({ ...defaults(def.params), ...def.presets?.[Number(v)].params })
          }
        >
          <option value="" disabled>
            Presets
          </option>
          {def.presets.map((p, i) => (
            <option key={p.name} value={i}>
              {p.name}
            </option>
          ))}
        </Select>
      ) : null}
      <ParamList params={def.params} values={params} onChange={setParams} />
      {def.generates && !chosen && (
        <NumberField
          label="Length"
          unit="s"
          value={seconds}
          min={0.01}
          max={3600}
          step={0.5}
          onChange={setSeconds}
        />
      )}
    </Dialog>
  );
}

/** Tries an effect on the open sound while it plays, before it is applied for good. */
function EffectDialog({ def }: { def: EffectDef }) {
  const [params, setParams] = useState<Params>(
      () => remembered.get(def.id) ?? defaults(def.params),
    ),
    [on, setOn] = useState(true),
    [tail, setTail] = useState(false),
    id = useRef(uid()),
    chosen = useStore((s) => s.waveSel.to > s.waveSel.from),
    playing = useStore((s) => s.transport === "playing");
  useEffect(() => setTrial([{ id: id.current, type: def.id, on, params }]), [def, on, params]);
  // Listening goes round and round, and leaves the loop switch as it was.
  useEffect(() => {
    const { loop } = get();
    return () => {
      stop();
      setTrial([]);
      set({ loop });
    };
  }, []);
  const listen = () => {
    if (playing) return stop();
    set({ loop: true });
    void play();
  };
  return (
    <Dialog
      open
      title={def.name}
      onClose={close}
      footer={
        <>
          <Button onClick={listen}>{playing ? "Stop" : "Listen"}</Button>
          <Button
            variant="primary"
            onClick={() => {
              remembered.set(def.id, params);
              close();
              void applyEffects([{ type: def.id, params }], tail);
            }}
          >
            Apply
          </Button>
        </>
      }
    >
      <p className="soft">
        {def.summary}. Changes {chosen ? "the selection" : "all of the sound"}.
      </p>
      <EffectEditor def={def} params={params} onChange={setParams} effectId={id.current} />
      <Switch label="Hear the effect" checked={on} onChange={setOn} />
      {def.tail && (
        <Switch label="Let it ring out after the end" checked={tail} onChange={setTail} />
      )}
    </Dialog>
  );
}

const WHAT: Record<ExportOptions["what"], string> = {
  mix: "The whole mix",
  range: "The selected time of the mix",
  stems: "Each track as its own file",
  sound: "The open sound",
  selection: "The selection in the open sound",
};
const LOUDNESS: [string, string][] = [
  ["", "Leave as it is"],
  ["-14", "Music streaming (-14 LUFS)"],
  ["-16", "Podcast (-16 LUFS)"],
  ["-23", "TV and radio in Europe (-23 LUFS)"],
  ["-24", "TV in the US (-24 LUFS)"],
];
let lastExport: Partial<ExportOptions> = {};

function ExportDialog() {
  const choices = exportChoices(),
    rate = useStore((s) => s.project.rate),
    [o, setO] = useState<ExportOptions>(() => ({
      format: "wav",
      depth: 24,
      bitrate: 192,
      loudness: null,
      tail: true,
      tags: { title: get().file.name === "Untitled" ? "" : get().file.name },
      ...lastExport,
      rate,
      what: choices[0],
    })),
    put = (change: Partial<ExportOptions>) => setO({ ...o, ...change }),
    format = FORMATS.find((f) => f.id === o.format) ?? FORMATS[0],
    rates = [...new Set([rate, ...RATES])]
      .filter((r) => !format.rates || format.rates.includes(r))
      .sort((a, b) => a - b),
    safeRate = rates.includes(o.rate) ? o.rate : 48000,
    depth = format.depths?.includes(o.depth) ? o.depth : 24,
    mixed = o.what === "mix" || o.what === "range" || o.what === "stems";
  const go = () => {
    const { what: _, rate: __, ...keep } = o;
    lastExport = keep;
    close();
    void exportAudio({ ...o, rate: safeRate, depth: format.depths ? depth : 24 });
  };
  const row = (
    label: string,
    value: string,
    options: [string, string][],
    pick: (v: string) => void,
  ) => (
    <div className="pair">
      <span aria-hidden="true">{label}</span>
      <Select label={label} value={value} onChange={pick}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </Select>
    </div>
  );
  const tag = (label: string, name: "title" | "artist" | "album") => (
    <label className="pair">
      <span>{label}</span>
      <input
        type="text"
        className="text-input"
        value={o.tags[name] ?? ""}
        onChange={(e) => put({ tags: { ...o.tags, [name]: e.target.value } })}
      />
    </label>
  );
  return (
    <Dialog
      open
      title="Export"
      onClose={close}
      footer={
        <Button variant="primary" onClick={go}>
          Export
        </Button>
      }
    >
      {row(
        "What",
        o.what,
        choices.map((w) => [w, WHAT[w]]),
        (v) => put({ what: v as ExportOptions["what"] }),
      )}
      <Segmented
        label="Format"
        value={o.format}
        options={FORMATS.map((f) => ({ value: f.id, label: f.name }))}
        onChange={(v: FormatId) => put({ format: v })}
      />
      {format.depths &&
        row(
          "Quality",
          String(depth),
          format.depths.map((d) => [
            String(d),
            { 16: "16-bit, CD quality", 24: "24-bit, studio quality", 32: "32-bit float" }[d],
          ]),
          (v) => put({ depth: Number(v) as WavDepth }),
        )}
      {format.bitrates &&
        row(
          "Quality",
          String(o.bitrate),
          format.bitrates.map((b) => [String(b), `${b} kbps`]),
          (v) => put({ bitrate: Number(v) }),
        )}
      {row(
        "Sample rate",
        String(safeRate),
        rates.map((r) => [String(r), kHz(r)]),
        (v) => put({ rate: Number(v) }),
      )}
      {o.what !== "stems" &&
        row("Loudness", o.loudness === null ? "" : String(o.loudness), LOUDNESS, (v) =>
          put({ loudness: v ? Number(v) : null }),
        )}
      {mixed && (
        <Switch
          label="Let effects ring out at the end"
          checked={o.tail}
          onChange={(v) => put({ tail: v })}
        />
      )}
      {format.tags && o.what !== "stems" && (
        <>
          {tag("Title", "title")}
          {tag("Artist", "artist")}
          {tag("Album", "album")}
        </>
      )}
      {o.what === "stems" && (
        <p className="soft">
          Makes a zip with one file per track, all starting at zero. Tracks that go to a bus are in
          the file of that bus.
        </p>
      )}
    </Dialog>
  );
}

const THEMES: { value: Theme; label: string }[] = [
  { value: "system", label: "Like my computer" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];
function SettingsDialog() {
  const { theme, device, recordOffset } = useStore(),
    [inputs, setInputs] = useState<InputDevice[] | null>(null),
    [problem, setProblem] = useState("");
  useEffect(() => {
    listInputs()
      .then(setInputs)
      .catch((e) => {
        setInputs([]);
        setProblem(e instanceof Error ? e.message : String(e));
      });
  }, []);
  return (
    <Dialog open title="Settings" onClose={close}>
      <Segmented
        label="Colors"
        value={theme}
        options={THEMES}
        onChange={(v) => set({ theme: v })}
      />
      <div className="pair">
        <span aria-hidden="true">Record with</span>
        <Select
          label="Record with"
          value={device ?? ""}
          onChange={(v) => set({ device: v || null })}
        >
          <option value="">The computer's default input</option>
          {device && !inputs?.some((d) => d.id === device) && (
            <option value={device}>{inputs ? "Not connected" : "…"}</option>
          )}
          {inputs?.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
      </div>
      {inputs && !inputs.length && (
        <p className="notice">{problem || "No microphone or other input was found."}</p>
      )}
      <NumberField
        label="Move recordings earlier by"
        unit="ms"
        value={recordOffset}
        min={0}
        max={500}
        step={1}
        onChange={(v) => set({ recordOffset: v })}
      />
      <p className="soft">
        If new recordings sound late against the other tracks, raise this until they line up.
      </p>
    </Dialog>
  );
}

function ShortcutsDialog() {
  return (
    <Dialog open title="Keyboard shortcuts" onClose={close}>
      <div className="shortcuts">
        {MENUS.map((m) => {
          const items = m.items.filter((x) => x !== "-").filter((x) => x.key);
          return items.length ? (
            <section key={m.title}>
              <h3>{m.title}</h3>
              <dl>
                {items.map((x) => (
                  <div key={x.id}>
                    <dt>{typeof x.label === "string" ? x.label : labelOf(x).split(" ")[0]}</dt>
                    <dd>
                      <kbd>{keyLabel(x.key ?? "")}</kbd>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null;
        })}
      </div>
    </Dialog>
  );
}

function AboutDialog() {
  return (
    <Dialog open title="WillaSound" onClose={close}>
      <div className="about">
        <Willa variant="willasound" size={220} animated badge title="Willa with headphones" />
        <p>Record, repair and mix audio. Part of WillaSuite, free and open source.</p>
        <p className="soft">
          Made by ANOMALIZING LLC under the MIT license. MP3 files are made with lamejs, which is
          under the LGPL.
        </p>
      </div>
    </Dialog>
  );
}

export function Dialogs() {
  const dialog = useStore((s) => s.dialog);
  if (!dialog) return null;
  if (typeof dialog === "object") {
    if (dialog.kind === "process") {
      const def = processById(dialog.id);
      return def ? <ProcessDialog key={def.id} def={def} /> : null;
    }
    const def = effectById(dialog.id);
    return def ? <EffectDialog key={def.id} def={def} /> : null;
  }
  switch (dialog) {
    case "new":
      return <NewDialog />;
    case "export":
      return <ExportDialog />;
    case "settings":
      return <SettingsDialog />;
    case "shortcuts":
      return <ShortcutsDialog />;
    case "about":
      return <AboutDialog />;
  }
}

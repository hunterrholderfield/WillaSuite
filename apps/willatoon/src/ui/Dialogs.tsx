import { Button, Dialog } from "@willasuite/ui";
import { useEffect, useRef, useState } from "react";
import { exportProject, FORMATS, type Format, outputSize, videoCodec } from "../engine/export";
import { pickSavePath, writeOut } from "../engine/files";
import { media } from "../engine/media";
import { applySettings, type Settings } from "../state/actions";
import { message, newProject, openProject } from "../state/document";
import { loopOf, stop } from "../state/playback";
import { notify, set, useStore } from "../state/store";
import { Check, ColorField, NumberField, Select } from "./controls";
import { AppWilla } from "./Willa";

const close = () => set({ dialog: null });

export function Dialogs({
  recovery,
  onRecovered,
}: {
  recovery: { name: string; restore: () => Promise<void> } | null;
  onRecovered: () => void;
}) {
  const dialog = useStore((s) => s.dialog);
  if (dialog === "welcome") return <Welcome recovery={recovery} onRecovered={onRecovered} />;
  if (dialog === "settings") return <SettingsDialog />;
  if (dialog === "export") return <ExportDialog />;
  if (dialog === "help") return <Help />;
  return null;
}

function Welcome({
  recovery,
  onRecovered,
}: {
  recovery: { name: string; restore: () => Promise<void> } | null;
  onRecovered: () => void;
}) {
  return (
    <Dialog open title="WillaToon" onClose={close}>
      <div className="welcome">
        <AppWilla size={132} animated />
        <div className="starts">
          {recovery && (
            <button
              type="button"
              className="rescue"
              onClick={() => {
                void recovery.restore().then(onRecovered);
              }}
            >
              <b>Restore unsaved work</b>
              <small>{recovery.name}, from last time</small>
            </button>
          )}
          <button type="button" onClick={() => void newProject("blank")}>
            <b>Blank animation</b>
            <small>Choose a size and start drawing</small>
          </button>
          <button type="button" onClick={() => void newProject("example")}>
            <b>Bouncing ball</b>
            <small>A finished example to take apart</small>
          </button>
          <button type="button" onClick={() => void openProject()}>
            <b>Open a project</b>
            <small>Continue a .willatoon file</small>
          </button>
        </div>
      </div>
    </Dialog>
  );
}

const SIZES: [string, string][] = [
  ["1920x1080", "Full HD, 1920 × 1080"],
  ["3840x2160", "4K, 3840 × 2160"],
  ["1280x720", "HD, 1280 × 720"],
  ["1080x1920", "Vertical, 1080 × 1920"],
  ["1080x1080", "Square, 1080 × 1080"],
  ["1080x1350", "Portrait, 1080 × 1350"],
];

function SettingsDialog() {
  const p = useStore((s) => s.project);
  const [s, setS] = useState<Settings>(() => ({
    name: p.name,
    width: p.width,
    height: p.height,
    fps: p.fps,
    background: p.background,
    keepSpeed: true,
  }));
  const put = (v: Partial<Settings>) => setS((o) => ({ ...o, ...v }));
  const size = `${s.width}x${s.height}`;
  const used = Object.values(p.drawings).some((d) => d.shapes.length);
  const side = (label: string, key: "width" | "height") => (
    <div className="line">
      <span>{label}</span>
      <NumberField
        label={label}
        value={s[key]}
        min={16}
        max={8192}
        unit="px"
        onChange={(v) => put({ [key]: Math.round(v) })}
      />
    </div>
  );
  return (
    <Dialog
      open
      title="Animation settings"
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => {
              stop();
              applySettings(s);
              close();
            }}
          >
            Apply
          </Button>
        </>
      }
    >
      <div className="form">
        <div className="line">
          <span>Name</span>
          <input
            type="text"
            aria-label="Name"
            value={s.name}
            onChange={(e) => put({ name: e.target.value })}
          />
        </div>
        <div className="line">
          <span>Size</span>
          <Select
            label="Size preset"
            value={SIZES.some(([v]) => v === size) ? size : ""}
            options={[...SIZES, ["", "Custom"]]}
            onChange={(v) => {
              if (!v) return;
              const [width, height] = v.split("x").map(Number);
              put({ width, height });
            }}
          />
        </div>
        {side("Width", "width")}
        {side("Height", "height")}
        <div className="line">
          <span>Frames a second</span>
          <Select
            label="Frames a second"
            value={String(s.fps)}
            options={[...new Set(["8", "12", "15", "24", "25", "30", "60", String(s.fps)])].map(
              (v) => [v, v === "12" ? "12, good for drawing" : v === "24" ? "24, like film" : v],
            )}
            onChange={(v) => put({ fps: Number(v) })}
          />
        </div>
        {used && s.fps !== p.fps && (
          <Check checked={s.keepSpeed} onChange={(keepSpeed) => put({ keepSpeed })}>
            Keep everything at the same speed
          </Check>
        )}
        <div className="line">
          <span>Paper</span>
          <ColorField
            label="Paper"
            value={s.background}
            onChange={(background) => put({ background })}
          />
        </div>
      </div>
    </Dialog>
  );
}

function ExportDialog() {
  const p = useStore((s) => s.project);
  const frame = useStore((s) => s.frame);
  const [format, setFormat] = useState<Format>("mp4");
  const [scale, setScale] = useState(1);
  const [transparent, setTransparent] = useState(false);
  const [whole, setWhole] = useState(false);
  const [can, setCan] = useState<Partial<Record<Format, boolean>>>({});
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const abort = useRef<AbortController | null>(null);
  const loop = loopOf(p);
  const partial = p.range !== null;
  const single = format === "png" || format === "svg";

  useEffect(() => {
    stop();
    let live = true;
    void (async () => {
      const found: Partial<Record<Format, boolean>> = {};
      for (const f of ["mp4", "webm"] as const) {
        const [w, h] = outputSize(p, { format: f, scale });
        found[f] = !!(await videoCodec(f, w, h).catch(() => null));
      }
      if (!live) return;
      setCan(found);
      setFormat((now) =>
        found[now] === false ? (FORMATS.find((f) => found[f.id] !== false)?.id ?? "gif") : now,
      );
    })();
    return () => {
      live = false;
    };
  }, [scale]);
  useEffect(() => () => abort.current?.abort(), []);

  const run = async () => {
    const info = FORMATS.find((f) => f.id === format)!;
    const settings = {
      format,
      scale,
      transparent,
      range: (whole ? [0, p.length] : loop) as [number, number],
      frame,
    };
    try {
      const suffix = single ? `-${frame + 1}` : "";
      const path = await pickSavePath(`${p.name}${suffix}.${info.ext}`, {
        name: info.label,
        extensions: [info.ext],
      });
      if (!path) return;
      abort.current = new AbortController();
      setProgress([0, 1]);
      const { data, warnings } = await exportProject(
        p,
        media,
        settings,
        (a, b) => setProgress([a, b]),
        abort.current.signal,
      );
      await writeOut(path, data, info.mime);
      close();
      if (warnings.length) notify(`Exported, but check the result. ${warnings.join(" ")}`, true);
      else notify("Export finished.");
    } catch (e) {
      setProgress(null);
      if ((e as Error)?.name !== "AbortError") notify(`The export failed. ${message(e)}`, true);
    }
  };
  const cancel = () => {
    if (progress) abort.current?.abort();
    else close();
  };
  const [w, h] = outputSize(p, { format, scale });
  const seconds = (whole ? p.length : loop[1] - loop[0]) / p.fps;

  return (
    <Dialog
      open
      title={progress ? "Exporting" : "Export"}
      onClose={cancel}
      footer={
        <>
          <Button onClick={cancel}>Cancel</Button>
          {!progress && (
            <Button variant="primary" disabled={can[format] === false} onClick={() => void run()}>
              Export
            </Button>
          )}
        </>
      }
    >
      {progress ? (
        <div className="exporting">
          <AppWilla size={120} animated />
          <progress max={progress[1]} value={progress[0]} aria-label="Export progress" />
          <p>{Math.round((progress[0] / progress[1]) * 100)}%</p>
        </div>
      ) : (
        <div className="form">
          <div className="formats" role="radiogroup" aria-label="Format">
            {FORMATS.map((f) => (
              <label key={f.id} className={format === f.id ? "on" : ""}>
                <input
                  type="radio"
                  name="format"
                  checked={format === f.id}
                  disabled={can[f.id] === false}
                  onChange={() => setFormat(f.id)}
                />
                <span>
                  <b>{f.label}</b>
                  <small>
                    {can[f.id] === false
                      ? "This system cannot encode this format at this size."
                      : f.hint}
                  </small>
                </span>
              </label>
            ))}
          </div>
          <div className="line">
            <span>Size</span>
            <Select
              label="Size"
              value={String(scale)}
              onChange={(v) => setScale(Number(v))}
              options={[
                ["2", "Double"],
                ["1", "Full"],
                ["0.5", "Half"],
                ["0.25", "Quarter"],
              ]}
            />
          </div>
          {partial && !single && (
            <Check checked={whole} onChange={setWhole}>
              Export everything, not only the loop
            </Check>
          )}
          {format !== "mp4" && (
            <Check checked={transparent} onChange={setTransparent}>
              Transparent background
            </Check>
          )}
          <p className="note">
            {single
              ? `Frame ${frame + 1}`
              : `${seconds.toFixed(1)} seconds at ${p.fps} frames a second`}
            , {w} × {h} pixels.
          </p>
        </div>
      )}
    </Dialog>
  );
}

const KEYS: [string, string][] = [
  ["Space", "Play or pause. Hold it over the stage to move the view."],
  ["← →", "One frame back or forward. Shift moves ten."],
  [",  .", "Previous or next drawing"],
  ["↑ ↓", "Layer above or below"],
  ["N", "New empty drawing"],
  ["D", "New drawing that starts as a copy of this one"],
  ["Shift D", "Show this drawing again. Changing one changes both."],
  ["X", "Show nothing from here on"],
  ["-  +", "Hold the drawing one frame less or more"],
  ["Alt ← →", "Move the drawing earlier or later"],
  ["K  T", "Add a key, turn the in-between on or off"],
  ["O", "Onion skin"],
  ["V M B E G W L R C I H", "Tools, top to bottom"],
  ["[  ]", "Smaller or larger brush"],
  ["Alt", "Pick a color from the stage while drawing"],
  ["Shift", "Straight lines, even shapes, free scaling"],
  ["0", "Fit the stage in view"],
  ["Ctrl wheel", "Zoom"],
  ["Ctrl C  Ctrl V", "Copy and paste shapes or drawings"],
  ["Ctrl Shift V", "Paste drawings that stay linked to the originals"],
  ["Ctrl Z  Ctrl Shift Z", "Undo and redo"],
  ["F1", "This list"],
];

function Help() {
  return (
    <Dialog open title="Shortcuts" onClose={close}>
      <div className="help">
        <dl>
          {KEYS.map(([k, d]) => (
            <div key={k}>
              <dt>
                <kbd>{k}</kbd>
              </dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
        <p className="note">On a Mac, use Command in place of Ctrl.</p>
      </div>
    </Dialog>
  );
}

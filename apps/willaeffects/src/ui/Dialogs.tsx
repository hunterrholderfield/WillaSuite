import { Button, Dialog } from "@willasuite/ui";
import { useEffect, useRef, useState } from "react";
import { exportScene, FORMATS, type Format, outputSize, videoCodec } from "../engine/export";
import { pickSavePath, writeOut } from "../engine/files";
import { media } from "../engine/media";
import { type SceneSettings, updateScene } from "../state/actions";
import { message, newProject, openProject } from "../state/document";
import { stop } from "../state/playback";
import { activeScene, get, notify, set, useScene, useStore } from "../state/store";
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
  if (dialog === "scene") return <SceneDialog />;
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
    <Dialog open title="WillaEffects" onClose={close}>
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
            <b>Blank scene</b>
            <small>Choose a size and start from nothing</small>
          </button>
          <button type="button" onClick={() => void newProject("title")}>
            <b>Title card</b>
            <small>An animated title to take apart</small>
          </button>
          <button type="button" onClick={() => void newProject("lower-third")}>
            <b>Lower third</b>
            <small>A name tag for video</small>
          </button>
          <button type="button" onClick={() => void openProject()}>
            <b>Open a project</b>
            <small>Continue a .willaeffects file</small>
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

function SceneDialog() {
  const scene = useScene();
  const [s, setS] = useState<SceneSettings>(() => ({
    name: scene.name,
    width: scene.width,
    height: scene.height,
    fps: scene.fps,
    duration: scene.duration,
    background: scene.background,
    shutter: scene.shutter,
  }));
  const put = (p: Partial<SceneSettings>) => setS((o) => ({ ...o, ...p }));
  const size = `${s.width}x${s.height}`;
  const field = (
    label: string,
    key: "width" | "height" | "fps" | "shutter",
    min: number,
    max: number,
    unit: string,
    step = 1,
  ) => (
    <div className="line">
      <span>{label}</span>
      <NumberField
        label={label}
        value={s[key]}
        min={min}
        max={max}
        unit={unit}
        step={step}
        onChange={(v) => put({ [key]: key === "fps" ? v : Math.round(v) })}
      />
    </div>
  );
  return (
    <Dialog
      open
      title="Scene settings"
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => {
              stop();
              updateScene({ ...s, name: s.name.trim() || scene.name });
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
              if (v) {
                const [width, height] = v.split("x").map(Number);
                put({ width, height });
              }
            }}
          />
        </div>
        {field("Width", "width", 16, 8192, "px")}
        {field("Height", "height", 16, 8192, "px")}
        <div className="line">
          <span>Frame rate</span>
          <Select
            label="Frame rate preset"
            value={String(s.fps)}
            options={[...new Set(["24", "25", "30", "50", "60", "12", String(s.fps)])].map((v) => [
              v,
              `${v} fps`,
            ])}
            onChange={(v) => {
              const fps = Number(v);
              put({ fps, duration: Math.max(1, Math.round((s.duration / s.fps) * fps)) });
            }}
          />
        </div>
        <div className="line">
          <span>Length</span>
          <NumberField
            label="Length"
            value={s.duration / s.fps}
            min={1 / s.fps}
            max={7200}
            step={0.5}
            unit="s"
            onChange={(v) => put({ duration: Math.max(1, Math.round(v * s.fps)) })}
          />
        </div>
        <div className="line">
          <span>Background</span>
          <ColorField
            label="Background"
            value={s.background}
            onChange={(background) => put({ background })}
          />
        </div>
        {field("Motion blur angle", "shutter", 0, 720, "°", 5)}
      </div>
    </Dialog>
  );
}

function ExportDialog() {
  const scene = useScene();
  const frame = useStore((s) => s.frame);
  const [format, setFormat] = useState<Format>("mp4");
  const [scale, setScale] = useState(1);
  const [transparent, setTransparent] = useState(false);
  const [whole, setWhole] = useState(false);
  const [can, setCan] = useState<Partial<Record<Format, boolean>>>({});
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const abort = useRef<AbortController | null>(null);
  const partial = scene.range[0] !== 0 || scene.range[1] !== scene.duration;

  useEffect(() => {
    stop();
    let live = true;
    void (async () => {
      const found: Partial<Record<Format, boolean>> = {};
      for (const f of ["mp4", "webm"] as const) {
        const [w, h] = outputSize(scene, { format: f, scale });
        found[f] = !!(await videoCodec(f, w, h).catch(() => null));
      }
      if (!live) return;
      setCan(found);
      setFormat((now) =>
        found[now] === false
          ? (FORMATS.find((f) => found[f.id] !== false)?.id ?? "png-sequence")
          : now,
      );
    })();
    return () => {
      live = false;
    };
  }, [scale]);
  useEffect(() => () => abort.current?.abort(), []);

  const run = async () => {
    const project = get().project;
    const info = FORMATS.find((f) => f.id === format)!;
    const settings = {
      format,
      scale,
      transparent,
      range: (whole ? [0, scene.duration] : scene.range) as [number, number],
      frame,
    };
    try {
      const suffix = format === "png" ? `-${frame}` : "";
      const path = await pickSavePath(`${project.name} - ${scene.name}${suffix}.${info.ext}`, {
        name: info.label,
        extensions: [info.ext],
      });
      if (!path) return;
      abort.current = new AbortController();
      setProgress([0, 1]);
      const { data, warnings } = await exportScene(
        project,
        activeScene(project),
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
  const [w, h] = outputSize(scene, { format, scale });
  const seconds = (whole ? scene.duration : scene.range[1] - scene.range[0]) / scene.fps;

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
          {partial && format !== "png" && (
            <Check checked={whole} onChange={setWhole}>
              Ignore the loop range and export the whole scene
            </Check>
          )}
          {format !== "mp4" && (
            <Check checked={transparent} onChange={setTransparent}>
              Transparent background
            </Check>
          )}
          <p className="note">
            {format === "png"
              ? `Frame ${frame}`
              : `${seconds.toFixed(1)} seconds at ${scene.fps} fps`}
            , {w} × {h} pixels.
          </p>
        </div>
      )}
    </Dialog>
  );
}

const KEYS: [string, string][] = [
  ["Space", "Play or pause. Hold it over the preview to pan."],
  ["← →", "One frame back or forward. Shift moves ten."],
  ["J  K", "Previous or next keyframe or layer edge"],
  ["Home  End", "Start or end of the loop range"],
  ["B  N", "Set the loop start or end at the playhead"],
  ["[  ]", "Move a layer so it starts or ends at the playhead"],
  ["Alt [  Alt ]", "Trim the layer to the playhead"],
  ["Arrows + Ctrl", "Nudge the selected layers"],
  ["Ctrl D", "Duplicate"],
  ["Ctrl Shift D", "Split at the playhead"],
  ["Ctrl G", "Group into a scene"],
  ["Ctrl C  Ctrl V", "Copy and paste layers or keyframes"],
  ["Ctrl Z  Ctrl Shift Z", "Undo and redo"],
  ["V H Y R E G S P T", "Tools, top to bottom"],
  ["F1", "This list"],
];
const EXPRESSIONS: [string, string][] = [
  ["wiggle(2, 40)", "Random drift: twice a second, by up to 40"],
  ["loop()", "Repeats the keyframes. pingpong() goes back and forth."],
  ["t * 90", "Rises by 90 every second"],
  ["value + sin(t * 4) * 20", "Swings around the current value"],
  ['link("Title", "rotation")', "Copies another layer's property"],
  ["smooth(0, 1, t) * 100", "Eases from 0 to 100 over the first second"],
];

function Help() {
  return (
    <Dialog open title="Shortcuts and expressions" onClose={close}>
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
        <h3>Expressions</h3>
        <p className="note">Click ƒ next to a property. On a Mac, use Command in place of Ctrl.</p>
        <dl>
          {EXPRESSIONS.map(([k, d]) => (
            <div key={k}>
              <dt>
                <code>{k}</code>
              </dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Dialog>
  );
}

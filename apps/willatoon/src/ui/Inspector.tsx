import { useEffect, useState } from "react";
import { endOf, numbers } from "../core/timeline";
import type { Ease, Paint, Pose } from "../core/types";
import { colorOf } from "../engine/render";
import {
  addSwatch,
  arrange,
  bake,
  changePose,
  chosenCells,
  chosenShapes,
  currentCell,
  cycleCells,
  duplicateShapes,
  flipChosen,
  holdAll,
  isLinked,
  newDrawing,
  patchLayer,
  patchSound,
  poseNow,
  recolorSwatch,
  remove,
  removeRow,
  removeSwatch,
  reverseCells,
  setBrush,
  setOnion,
  setThickness,
  setTween,
  unlink,
  usePaint,
  widest,
} from "../state/actions";
import {
  endGesture,
  layerOf,
  type State,
  setPrefs,
  soundOf,
  type Tool,
  trackOf,
  useStore,
} from "../state/store";
import { Check, ColorField, IconButton, NumberField, Select } from "./controls";

export function Inspector() {
  const kind = useStore((s) =>
    soundOf(s.project, s.active) ? "sound" : s.project.camera?.id === s.active ? "camera" : "layer",
  );
  return (
    <aside className="inspector" aria-label="Settings">
      {kind === "layer" && (
        <>
          <ToolOptions />
          <Colors />
        </>
      )}
      {kind === "sound" ? <SoundPanel /> : <CellPanel camera={kind === "camera"} />}
      {kind === "layer" && <OnionPanel />}
    </aside>
  );
}

function Panel(p: { title: string; children: React.ReactNode; side?: React.ReactNode }) {
  return (
    <section className="panel">
      <header>
        <h2>{p.title}</h2>
        {p.side}
      </header>
      {p.children}
    </section>
  );
}
const Line = (p: { label: string; children: React.ReactNode }) => (
  <div className="line">
    <span>{p.label}</span>
    {p.children}
  </div>
);

/** A slider with its number. `curve` gives small values more of the slider. */
function Amount(p: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  curve?: number;
  onChange: (v: number) => void;
}) {
  const k = p.curve ?? 1;
  const span = p.max - p.min;
  return (
    <Line label={p.label}>
      <div className="amount">
        <input
          type="range"
          aria-label={p.label}
          min={0}
          max={1000}
          value={((p.value - p.min) / span) ** (1 / k) * 1000}
          onChange={(e) =>
            p.onChange(Math.round(p.min + (Number(e.target.value) / 1000) ** k * span))
          }
          onPointerUp={endGesture}
        />
        <NumberField
          label={p.label}
          value={p.value}
          min={p.min}
          max={p.max}
          unit={p.unit}
          onChange={p.onChange}
        />
      </div>
    </Line>
  );
}

/* ---- Tool ---- */

const PRESETS: [string, Partial<State["brush"]>][] = [
  ["Ink", { size: 12, smooth: 0.4, pressure: true, taper: 0.3 }],
  ["Pencil", { size: 4, smooth: 0.15, pressure: true, taper: 0.1 }],
  ["Marker", { size: 34, smooth: 0.3, pressure: false, taper: 0 }],
  ["Fat ink", { size: 46, smooth: 0.5, pressure: true, taper: 0.55 }],
];

function ToolOptions() {
  const s = useStore();
  const size = (key: "eraser" | "lineSize" | "bend", label: string, max: number) => (
    <Amount
      label={label}
      value={s[key]}
      min={1}
      max={max}
      unit="px"
      curve={2}
      onChange={(v) => setPrefs({ [key]: v })}
    />
  );
  const behind = (
    <Check checked={s.brush.behind} onChange={(v) => setBrush({ behind: v })}>
      Draw behind what is there
    </Check>
  );
  if (s.tool === "brush")
    return (
      <Panel title="Brush">
        <div className="chips">
          {PRESETS.map(([name, b]) => (
            <button
              key={name}
              type="button"
              aria-pressed={Object.entries(b).every(
                ([k, v]) => s.brush[k as keyof typeof s.brush] === v,
              )}
              onClick={() => setBrush(b)}
            >
              {name}
            </button>
          ))}
        </div>
        <Amount
          label="Size"
          value={s.brush.size}
          min={1}
          max={300}
          unit="px"
          curve={2}
          onChange={(v) => setBrush({ size: v })}
        />
        <Amount
          label="Steady"
          value={Math.round(s.brush.smooth * 100)}
          min={0}
          max={100}
          unit="%"
          onChange={(v) => setBrush({ smooth: v / 100 })}
        />
        <Amount
          label="Thin ends"
          value={Math.round(s.brush.taper * 100)}
          min={0}
          max={100}
          unit="%"
          onChange={(v) => setBrush({ taper: v / 100 })}
        />
        <Check checked={s.brush.pressure} onChange={(v) => setBrush({ pressure: v })}>
          Pen pressure changes the size
        </Check>
        {behind}
      </Panel>
    );
  if (s.tool === "eraser") return <Panel title="Eraser">{size("eraser", "Size", 400)}</Panel>;
  if (s.tool === "bend")
    return (
      <Panel title="Bend lines">
        {size("bend", "Reach", 600)}
        <p className="note">Drag near a line or an edge to push it into shape.</p>
      </Panel>
    );
  if (s.tool === "fill")
    return (
      <Panel title="Fill">
        <Line label="Stops at">
          <Select
            label="Stops at"
            value={s.fillSees}
            options={[
              ["all", "Lines on every layer"],
              ["layer", "Lines on this layer"],
            ]}
            onChange={(fillSees) => setPrefs({ fillSees })}
          />
        </Line>
        <Amount
          label="Close gaps"
          value={s.gap}
          min={0}
          max={60}
          unit="px"
          onChange={(gap) => setPrefs({ gap })}
        />
      </Panel>
    );
  if (s.tool === "line" || s.tool === "rect" || s.tool === "ellipse")
    return (
      <Panel title={NAMES[s.tool] ?? ""}>
        {size("lineSize", "Line", 200)}
        {s.tool !== "line" && (
          <>
            <Check
              checked={s.shapeLine || !s.shapeFill}
              disabled={!s.shapeFill}
              onChange={(v) => setPrefs({ shapeLine: v })}
            >
              Outline
            </Check>
            <Check checked={s.shapeFill} onChange={(v) => setPrefs({ shapeFill: v })}>
              Filled
            </Check>
          </>
        )}
        {behind}
      </Panel>
    );
  if (s.tool === "select") return <Chosen />;
  if (s.tool === "pose")
    return (
      <Panel title="Move the whole drawing">
        <p className="note">
          This moves the drawing without changing it. Add a key later on and turn on In-between, and
          it glides from one place to the other. Hold Alt to drag the point it turns around.
        </p>
      </Panel>
    );
  return null;
}
const NAMES: Partial<Record<Tool, string>> = {
  line: "Line",
  rect: "Rectangle",
  ellipse: "Ellipse",
};

function Chosen() {
  const s = useStore();
  const shapes = chosenShapes(s);
  const width = widest(shapes);
  if (!shapes.length)
    return (
      <Panel title="Select shapes">
        <p className="note">Click a line or a color on the stage, or drag a box around several.</p>
      </Panel>
    );
  return (
    <Panel title={shapes.length === 1 ? "1 shape" : `${shapes.length} shapes`}>
      {width > 0 && (
        <Amount
          label="Thickness"
          value={Math.round(width * 10) / 10}
          min={1}
          max={300}
          unit="px"
          curve={2}
          onChange={setThickness}
        />
      )}
      <div className="chips">
        <button type="button" onClick={() => arrange("front")}>
          To front
        </button>
        <button type="button" onClick={() => arrange("back")}>
          To back
        </button>
        <button type="button" onClick={() => flipChosen("x")}>
          Flip across
        </button>
        <button type="button" onClick={() => flipChosen("y")}>
          Flip down
        </button>
        <button type="button" onClick={duplicateShapes}>
          Duplicate
        </button>
        <button type="button" onClick={remove}>
          Delete
        </button>
      </div>
    </Panel>
  );
}

/* ---- Color ---- */

function Colors() {
  const paint = useStore((s) => s.paint);
  const project = useStore((s) => s.project);
  const id = paint.startsWith("swatch:") ? paint.slice(7) : null;
  const color = colorOf(project, paint);
  const alpha = color.length > 7 ? Number.parseInt(color.slice(7), 16) / 255 : 1;
  const change = (c: string) => (id ? recolorSwatch(id, c) : usePaint(c, "paint"));
  const pick = (p: Paint) => {
    endGesture();
    usePaint(p);
  };
  return (
    <Panel
      title="Color"
      side={
        <>
          <IconButton
            icon="plus"
            label="Add this color to the palette"
            onClick={() => addSwatch(color)}
          />
          <IconButton
            icon="trash"
            label="Remove from the palette"
            disabled={!id}
            onClick={() => id && removeSwatch(id)}
          />
        </>
      }
    >
      <div className="swatches">
        {project.swatches.map((w) => (
          <button
            key={w.id}
            type="button"
            aria-pressed={w.id === id}
            aria-label={`Palette color ${w.color}`}
            title={w.color}
            style={{ "--c": w.color } as React.CSSProperties}
            onClick={() => pick(`swatch:${w.id}`)}
          />
        ))}
      </div>
      <ColorField label="Color" value={color} onChange={change} />
      <Amount
        label="Opacity"
        value={Math.round(alpha * 100)}
        min={1}
        max={100}
        unit="%"
        onChange={(v) =>
          change(
            color.slice(0, 7) +
              (v >= 100
                ? ""
                : Math.round((v / 100) * 255)
                    .toString(16)
                    .padStart(2, "0")),
          )
        }
      />
      {id ? (
        <p className="note">
          Changing this palette color changes it in every drawing.{" "}
          <button type="button" className="link" onClick={() => pick(color)}>
            Use it on its own instead
          </button>
        </p>
      ) : (
        <p className="note">This color is not in the palette. Add it with the plus button.</p>
      )}
    </Panel>
  );
}

/* ---- Drawing ---- */

const EASES: [Ease, string][] = [
  ["linear", "Steady"],
  ["inout", "Slow in and out"],
  ["in", "Speeds up"],
  ["out", "Slows down"],
  ["bounce", "Bounces"],
];

function CellPanel({ camera }: { camera: boolean }) {
  const s = useStore();
  const track = trackOf(s.project, s.active);
  const cell = currentCell(s);
  const layer = layerOf(s.project, s.active);
  if (!track) return null;
  const many = s.cells.length;
  const i = cell ? track.cells.indexOf(cell) : -1;
  const hold = i >= 0 ? endOf(s.project, track, i) - track.cells[i].at : 0;
  const drawing = cell?.drawing ? s.project.drawings[cell.drawing] : null;
  const pose = poseNow(s);
  const title = camera
    ? "Camera"
    : many > 1
      ? `${many} drawings`
      : drawing
        ? `Drawing ${numbers(track).get(drawing.id)}`
        : "No drawing here";
  const field = (
    label: string,
    key: keyof Pose,
    o: {
      unit?: string;
      k?: number;
      min?: number;
      max?: number;
      step?: number;
      flip?: boolean;
    } = {},
  ) => {
    const k = o.k ?? 1;
    const v = pose?.[key] ?? 0;
    return (
      <NumberField
        label={label}
        unit={o.unit}
        min={o.min}
        max={o.max}
        step={o.step}
        value={o.flip ? k / v : v * k}
        onChange={(n) =>
          changePose((q) => {
            const to = o.flip ? k / n : n / k;
            return o.flip ? { ...q, sx: to, sy: to } : { ...q, [key]: to };
          }, `pose ${key}`)
        }
      />
    );
  };
  return (
    <Panel title={title}>
      {!cell || (!drawing && !camera) ? (
        <>
          <p className="note">
            The layer is empty on this frame. Draw on the stage to start a drawing.
          </p>
          <div className="chips">
            <button type="button" onClick={() => newDrawing("blank")}>
              New drawing
            </button>
          </div>
        </>
      ) : (
        <>
          <Line label={many > 1 ? "Hold each" : "Hold for"}>
            <NumberField
              label="Hold for"
              value={hold}
              min={1}
              max={10000}
              unit={hold === 1 ? "frame" : "frames"}
              onChange={(v) => holdAll(Math.round(v))}
            />
          </Line>
          {pose && (
            <>
              <Line label="Moved by">
                <div className="pair">
                  {field("Moved across", "x")}
                  {field("Moved down", "y")}
                </div>
              </Line>
              <Line label={camera ? "Zoom" : "Size"}>
                <div className="pair">
                  {camera ? (
                    field("Zoom", "sx", { unit: "%", k: 100, min: 5, max: 5000, flip: true })
                  ) : (
                    <>
                      {field("Width", "sx", { unit: "%", k: 100 })}
                      {field("Height", "sy", { unit: "%", k: 100 })}
                    </>
                  )}
                </div>
              </Line>
              <Line label="Turned">{field("Turned", "rot", { unit: "°" })}</Line>
              {!camera && (
                <Line label="Opacity">
                  {field("Opacity", "alpha", { unit: "%", k: 100, min: 0, max: 100 })}
                </Line>
              )}
            </>
          )}
          {cell.tween && (
            <>
              <Line label="In-between">
                <Select
                  label="In-between"
                  value={cell.tween.kind}
                  disabled={camera}
                  options={[
                    ["move", "Move only"],
                    ["morph", "Move and change shape"],
                  ]}
                  onChange={(kind) => setTween({ kind })}
                />
              </Line>
              <Line label="Speed">
                <Select
                  label="Speed"
                  value={cell.tween.ease}
                  options={EASES}
                  onChange={(ease) => setTween({ ease })}
                />
              </Line>
              <Line label="Every">
                <NumberField
                  label="Frames for each in-between"
                  value={cell.tween.step}
                  min={1}
                  max={24}
                  unit={cell.tween.step === 1 ? "frame" : "frames"}
                  onChange={(v) => setTween({ step: Math.round(v) })}
                />
              </Line>
            </>
          )}
          <div className="chips">
            {cell.tween && !camera && (
              <button
                type="button"
                title="Turns the in-betweens into drawings you can edit"
                onClick={bake}
              >
                Make into drawings
              </button>
            )}
            {drawing && isLinked(s.project, drawing.id) && (
              <button
                type="button"
                title="This drawing is shown in other places too"
                onClick={unlink}
              >
                Make separate
              </button>
            )}
            {!camera && (
              <>
                <button
                  type="button"
                  title="Repeats these drawings until the end"
                  onClick={cycleCells}
                >
                  Repeat to end
                </button>
                {chosenCells(s).size > 1 && (
                  <button type="button" onClick={reverseCells}>
                    Reverse
                  </button>
                )}
              </>
            )}
          </div>
        </>
      )}
      {layer && (
        <Line label="Layer opacity">
          <NumberField
            label="Layer opacity"
            value={Math.round(layer.alpha * 100)}
            min={0}
            max={100}
            unit="%"
            onChange={(v) => patchLayer(layer.id, { alpha: v / 100 }, "alpha")}
          />
        </Line>
      )}
      {camera && (
        <div className="chips">
          <button type="button" onClick={() => removeRow(s.active)}>
            Delete camera
          </button>
        </div>
      )}
    </Panel>
  );
}

function SoundPanel() {
  const s = useStore((o) => soundOf(o.project, o.active));
  const fps = useStore((o) => o.project.fps);
  const [name, setName] = useState(s?.name ?? "");
  useEffect(() => setName(s?.name ?? ""), [s?.name]);
  if (!s) return null;
  return (
    <Panel title="Sound">
      <Line label="Name">
        <input
          type="text"
          aria-label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name !== s.name && patchSound(s.id, { name: name.trim() })}
        />
      </Line>
      <Line label="Starts on">
        <NumberField
          label="Starts on frame"
          value={s.start + 1}
          min={1}
          unit={`, ${(s.start / fps).toFixed(2)} s`}
          onChange={(v) => patchSound(s.id, { start: Math.round(v) - 1 }, "sound")}
        />
      </Line>
      <Amount
        label="Volume"
        value={Math.round(s.gain * 100)}
        min={0}
        max={200}
        unit="%"
        onChange={(v) => patchSound(s.id, { gain: v / 100 }, "gain")}
      />
      <p className="note">Move the playhead to hear the sound frame by frame.</p>
      <div className="chips">
        <button type="button" onClick={() => removeRow(s.id)}>
          Delete sound
        </button>
      </div>
    </Panel>
  );
}

function OnionPanel() {
  const o = useStore((s) => s.onion);
  return (
    <Panel
      title="Onion skin"
      side={
        <Check checked={o.on} onChange={(on) => setOnion({ on })}>
          On
        </Check>
      }
    >
      {o.on && (
        <>
          <Line label="Before, after">
            <div className="pair">
              <NumberField
                label="Drawings before"
                value={o.before}
                min={0}
                max={10}
                onChange={(v) => setOnion({ before: Math.round(v) })}
              />
              <NumberField
                label="Drawings after"
                value={o.after}
                min={0}
                max={10}
                onChange={(v) => setOnion({ after: Math.round(v) })}
              />
            </div>
          </Line>
          <Amount
            label="Strength"
            value={Math.round(o.strength * 100)}
            min={5}
            max={100}
            unit="%"
            onChange={(v) => setOnion({ strength: v / 100 })}
          />
          <Check checked={o.tint} onChange={(tint) => setOnion({ tint })}>
            Red before, blue after
          </Check>
        </>
      )}
    </Panel>
  );
}

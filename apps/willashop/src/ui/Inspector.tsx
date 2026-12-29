import { Button } from "@willasuite/ui";
import { AlignCenter, AlignLeft, AlignRight, Bold, Italic } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { ADJUSTMENTS, type Params } from "../engine/adjustments";
import { ctxOf } from "../engine/canvas";
import { luma } from "../engine/color";
import { flatten } from "../engine/compositor";
import { FONTS } from "../engine/content";
import { FILTERS, type FilterType } from "../engine/filters";
import { backdrop } from "../engine/tree";
import {
  BLEND_MODES,
  type BlendMode,
  type DocState,
  type Layer,
  type LayerStyle,
  type ShapeProps,
  type TextProps,
} from "../engine/types";
import {
  addMask,
  applyFilter,
  cancelPreview,
  deleteMask,
  invertMask,
  previewFilter,
  rasterizeLayer,
  setParams,
  setShape,
  setStyle,
  setText,
  toggleMask,
  updateLayer,
} from "../state/actions";
import {
  activeLayer,
  type BrushTool,
  type Options,
  set,
  setBrush,
  setOption,
  type Tool,
  useEditor,
  useSession,
} from "../state/store";
import { CurveEditor } from "./CurveEditor";
import {
  Check,
  Choice,
  ColorWell,
  Field,
  ParamFields,
  Range,
  Segments,
  SizeRange,
} from "./controls";
import { cancelPolygon, closePolygon, finishCrop, setCrop } from "./interactions";
import { toolDef } from "./tools";

const FONT_OPTIONS = FONTS.map((f) => [f.name, f.name] as const);
const SELECT_MODES = [
  ["replace", "New"],
  ["add", "Add"],
  ["subtract", "Subtract"],
  ["intersect", "Overlap"],
] as const;

function Section({
  title,
  children,
  actions,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="section">
      <header className="section-head">
        <h2>{title}</h2>
        {actions}
      </header>
      {children}
    </section>
  );
}

// ---------- Tool ----------

const RATIOS: [string, string, number | null][] = [
  ["free", "Any shape", null],
  ["original", "Same as image", 0],
  ["1", "Square", 1],
  ["4:5", "4 by 5, portrait", 4 / 5],
  ["9:16", "9 by 16, story", 9 / 16],
  ["3:2", "3 by 2, photo", 3 / 2],
  ["4:3", "4 by 3", 4 / 3],
  ["16:9", "16 by 9, wide", 16 / 9],
];

function CropOptions() {
  const crop = useSession((s) => s.crop),
    size = useSession((s) => s.state)!,
    [ratio, setRatio] = useState("free");
  if (!crop) return null;
  return (
    <>
      <Choice
        label="Shape"
        value={ratio}
        options={RATIOS.map(([v, t]) => [v, t] as const)}
        onChange={(v) => {
          setRatio(v);
          const r = RATIOS.find((x) => x[0] === v)![2];
          setCrop({ ratio: r === 0 ? size.width / size.height : r });
        }}
      />
      <Range
        label="Straighten"
        value={crop.angle}
        min={-45}
        max={45}
        step={0.1}
        unit="°"
        neutral={0}
        onChange={(angle) => setCrop({ angle })}
      />
      <p className="note">
        {Math.round(crop.rect.w)} × {Math.round(crop.rect.h)} px. Cropping hides the edges but keeps
        them, so you can bring them back later.
      </p>
      <div className="row">
        <Button onClick={() => finishCrop(false)}>Cancel</Button>
        <Button variant="primary" onClick={() => finishCrop(true)}>
          Crop
        </Button>
      </div>
    </>
  );
}

function BrushOptions({ tool }: { tool: BrushTool }) {
  const b = useEditor((s) => s.brushes[tool]),
    o = useEditor((s) => s.options);
  const pct = (label: string, key: "hardness" | "opacity" | "flow" | "smoothing") => (
    <Range
      label={label}
      value={Math.round(b[key] * 100)}
      min={key === "opacity" || key === "flow" ? 1 : 0}
      max={100}
      unit="%"
      onChange={(v) => setBrush(tool, { [key]: v / 100 })}
    />
  );
  return (
    <>
      {tool === "retouch" && (
        <Choice
          label="Effect"
          value={o.retouch}
          options={[
            ["lighten", "Lighten"],
            ["darken", "Darken"],
            ["saturate", "Boost color"],
            ["desaturate", "Mute color"],
            ["blur", "Blur"],
            ["sharpen", "Sharpen"],
          ]}
          onChange={(v) => setOption("retouch", v)}
        />
      )}
      <SizeRange
        label="Size"
        value={b.size}
        max={1000}
        onChange={(size) => setBrush(tool, { size })}
      />
      {pct("Hardness", "hardness")}
      {tool !== "heal" && (
        <>
          {pct(tool === "retouch" ? "Strength" : "Opacity", "opacity")}
          {pct("Flow", "flow")}
        </>
      )}
      {pct("Smoothing", "smoothing")}
      {tool === "clone" && (
        <Check
          label="Copy from all layers"
          checked={o.sampleAll}
          onChange={(v) => setOption("sampleAll", v)}
        />
      )}
      <Check
        label="Pen pressure changes size"
        checked={b.pressureSize}
        onChange={(pressureSize) => setBrush(tool, { pressureSize })}
      />
      {tool !== "heal" && (
        <Check
          label="Pen pressure changes flow"
          checked={b.pressureOpacity}
          onChange={(pressureOpacity) => setBrush(tool, { pressureOpacity })}
        />
      )}
    </>
  );
}

function ToolOptions({ tool }: { tool: Tool }) {
  const o = useEditor((s) => s.options),
    put =
      <K extends keyof Options>(k: K) =>
      (v: Options[K]) =>
        setOption(k, v);
  const mode = (
    <Segments
      label="Selection mode"
      value={o.selectMode}
      options={SELECT_MODES}
      onChange={put("selectMode")}
    />
  );
  const similar = (
    <>
      <Range
        label="Tolerance"
        value={o.tolerance}
        min={0}
        max={255}
        neutral={24}
        onChange={put("tolerance")}
      />
      <Check label="Connected pixels only" checked={o.contiguous} onChange={put("contiguous")} />
      <Check label="Look at all layers" checked={o.sampleAll} onChange={put("sampleAll")} />
    </>
  );
  switch (tool) {
    case "move":
      return (
        <Check label="Click picks the layer" checked={o.autoSelect} onChange={put("autoSelect")} />
      );
    case "marquee":
      return (
        <>
          <Segments
            label="Shape"
            value={o.marquee}
            options={[
              ["rect", "Rectangle"],
              ["ellipse", "Ellipse"],
            ]}
            onChange={put("marquee")}
          />
          {mode}
        </>
      );
    case "lasso":
      return (
        <>
          <Segments
            label="Kind"
            value={o.lasso}
            options={[
              ["free", "Freehand"],
              ["polygon", "Straight lines"],
            ]}
            onChange={(v) => {
              cancelPolygon();
              setOption("lasso", v);
            }}
          />
          {mode}
          {o.lasso === "polygon" && (
            <div className="row">
              <Button onClick={cancelPolygon}>Cancel</Button>
              <Button onClick={closePolygon}>Close shape</Button>
            </div>
          )}
        </>
      );
    case "wand":
      return (
        <>
          {mode}
          {similar}
        </>
      );
    case "bucket":
      return similar;
    case "crop":
      return <CropOptions />;
    case "brush":
    case "eraser":
    case "clone":
    case "heal":
    case "retouch":
      return <BrushOptions tool={tool} />;
    case "gradient":
      return (
        <>
          <Segments
            label="Kind"
            value={o.gradient}
            options={[
              ["linear", "Straight"],
              ["radial", "Round"],
            ]}
            onChange={put("gradient")}
          />
          <Choice
            label="Fades to"
            value={o.gradientTo}
            options={[
              ["background", "Back color"],
              ["transparent", "Transparent"],
            ]}
            onChange={put("gradientTo")}
          />
          <Check label="Reverse" checked={o.gradientReverse} onChange={put("gradientReverse")} />
        </>
      );
    case "shape":
      return (
        <>
          <Choice
            label="Shape"
            value={o.shape}
            options={[
              ["rect", "Rectangle"],
              ["ellipse", "Ellipse"],
              ["polygon", "Polygon"],
              ["star", "Star"],
              ["line", "Line"],
            ]}
            onChange={put("shape")}
          />
          {o.shape !== "line" && (
            <Check label="Fill" checked={o.shapeFill} onChange={put("shapeFill")} />
          )}
          <Range
            label={o.shape === "line" ? "Thickness" : "Outline"}
            value={o.shapeStroke}
            min={0}
            max={100}
            unit="px"
            onChange={put("shapeStroke")}
          />
          {o.shape === "rect" && (
            <Range
              label="Corner radius"
              value={o.shapeRadius}
              min={0}
              max={300}
              unit="px"
              onChange={put("shapeRadius")}
            />
          )}
          {(o.shape === "polygon" || o.shape === "star") && (
            <Range
              label={o.shape === "star" ? "Points" : "Sides"}
              value={o.shapeSides}
              min={3}
              max={16}
              onChange={put("shapeSides")}
            />
          )}
        </>
      );
    case "text":
      return (
        <>
          <Choice label="Font" value={o.font} options={FONT_OPTIONS} onChange={put("font")} />
          <SizeRange label="Size" value={o.fontSize} max={800} onChange={put("fontSize")} />
        </>
      );
    default:
      return null;
  }
}

// ---------- Layer ----------

/** An outline of how many pixels have each brightness, for the picture under an adjustment layer. */
function useHistogram(d: DocState, layer: Layer): string {
  const below = backdrop(d.layers, layer),
    key = below.map((l) => l.id).join();
  return useMemo(() => {
    const c = flatten(
      { width: d.width, height: d.height, layers: below },
      Math.min(1, 256 / Math.max(d.width, d.height)),
    );
    const px = ctxOf(c).getImageData(0, 0, c.width, c.height).data,
      n = new Float32Array(256);
    for (let i = 0; i < px.length; i += 4)
      if (px[i + 3] > 127) n[Math.round(luma(px[i], px[i + 1], px[i + 2]))]++;
    // A single flat color would otherwise squash everything else.
    const top = [...n].sort((a, b) => b - a)[4] || Math.max(...n) || 1;
    return `M0 256${[...n].map((v, i) => `L${i} ${256 - Math.min(1, v / top) * 236}`).join("")}L256 256Z`;
  }, [key, d.width, d.height, ...below]);
}

function AdjustmentFields({
  layer,
  doc,
}: {
  layer: Extract<Layer, { kind: "adjustment" }>;
  doc: DocState;
}) {
  const def = ADJUSTMENTS[layer.adjustment],
    put = (p: Params) => setParams(layer.id, p);
  const histogram = useHistogram(doc, layer);
  return (
    <>
      {layer.adjustment === "levels" && (
        <svg
          className="histogram"
          viewBox="0 0 256 256"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d={histogram} />
        </svg>
      )}
      {layer.adjustment === "curves" && (
        <CurveEditor params={layer.params} histogram={histogram} onChange={put} />
      )}
      <ParamFields specs={def.specs} params={layer.params} defaults={def.defaults} onChange={put} />
      {!!def.specs.length && (
        <div className="row">
          <Button variant="plain" onClick={() => put({ ...def.defaults })}>
            Reset
          </Button>
        </div>
      )}
    </>
  );
}

function TextFields({ id, t }: { id: string; t: TextProps }) {
  const put = (p: Partial<TextProps>) => setText(id, { ...t, ...p });
  return (
    <>
      <Choice
        label="Font"
        value={t.font}
        options={
          FONT_OPTIONS.some((f) => f[0] === t.font)
            ? FONT_OPTIONS
            : [...FONT_OPTIONS, [t.font, t.font] as const]
        }
        onChange={(font) => put({ font })}
      />
      <SizeRange label="Size" value={t.size} max={800} onChange={(size) => put({ size })} />
      <div className="row tight">
        <ColorWell label="Text color" value={t.color} onChange={(color) => put({ color })} />
        <button
          type="button"
          className="chip"
          aria-pressed={t.bold}
          aria-label="Bold"
          title="Bold"
          onClick={() => put({ bold: !t.bold })}
        >
          <Bold />
        </button>
        <button
          type="button"
          className="chip"
          aria-pressed={t.italic}
          aria-label="Italic"
          title="Italic"
          onClick={() => put({ italic: !t.italic })}
        >
          <Italic />
        </button>
        <Segments
          label="Alignment"
          value={t.align}
          options={[
            ["left", <AlignLeft key="l" />, "Left"],
            ["center", <AlignCenter key="c" />, "Center"],
            ["right", <AlignRight key="r" />, "Right"],
          ]}
          onChange={(align) => put({ align })}
        />
      </div>
      <Range
        label="Line height"
        value={t.lineHeight}
        min={0.6}
        max={3}
        step={0.05}
        neutral={1.2}
        onChange={(lineHeight) => put({ lineHeight })}
      />
      <Range
        label="Letter spacing"
        value={t.spacing}
        min={-20}
        max={100}
        step={0.5}
        unit="px"
        neutral={0}
        onChange={(spacing) => put({ spacing })}
      />
      <div className="row">
        <Button onClick={() => set({ tool: "text", editingText: id })}>Edit text</Button>
        <Button variant="plain" onClick={() => rasterizeLayer(id)}>
          Convert to pixels
        </Button>
      </div>
    </>
  );
}

function ShapeFields({ id, s }: { id: string; s: ShapeProps }) {
  const put = (p: Partial<ShapeProps>) => setShape(id, { ...s, ...p });
  return (
    <>
      {s.shape !== "line" && (
        <Field label="Fill">
          <span className="row tight">
            <Check
              label=""
              checked={!!s.fill}
              onChange={(v) => put({ fill: v ? "#d99a4e" : null })}
            />
            {s.fill && (
              <ColorWell label="Fill color" value={s.fill} onChange={(fill) => put({ fill })} />
            )}
          </span>
        </Field>
      )}
      <Field label={s.shape === "line" ? "Color" : "Outline"}>
        <span className="row tight">
          {s.shape !== "line" && (
            <Check
              label=""
              checked={!!s.stroke}
              onChange={(v) =>
                put({ stroke: v ? "#1c1c1c" : null, strokeWidth: s.strokeWidth || 4 })
              }
            />
          )}
          {s.stroke && (
            <ColorWell
              label="Outline color"
              value={s.stroke}
              onChange={(stroke) => put({ stroke })}
            />
          )}
        </span>
      </Field>
      {s.stroke && (
        <Range
          label="Thickness"
          value={s.strokeWidth}
          min={1}
          max={200}
          unit="px"
          onChange={(strokeWidth) => put({ strokeWidth })}
        />
      )}
      {s.shape === "rect" && (
        <Range
          label="Corner radius"
          value={s.radius}
          min={0}
          max={Math.max(1, Math.round(Math.min(s.w, s.h) / 2))}
          unit="px"
          onChange={(radius) => put({ radius })}
        />
      )}
      {(s.shape === "polygon" || s.shape === "star") && (
        <Range
          label={s.shape === "star" ? "Points" : "Sides"}
          value={s.sides}
          min={3}
          max={16}
          onChange={(sides) => put({ sides })}
        />
      )}
      <div className="row">
        <Button variant="plain" onClick={() => rasterizeLayer(id)}>
          Convert to pixels
        </Button>
      </div>
    </>
  );
}

const STYLE_START: Required<LayerStyle> = {
  shadow: { color: "#000000", opacity: 0.5, angle: 60, distance: 12, blur: 18 },
  glow: { color: "#ffd9a0", opacity: 0.8, blur: 30 },
  outline: { color: "#ffffff", opacity: 1, width: 6 },
  overlay: { color: "#d99a4e", opacity: 1 },
};
const STYLE_NAMES = {
  shadow: "Shadow",
  glow: "Glow",
  outline: "Outline",
  overlay: "Color overlay",
} as const;

function Effects({ layer }: { layer: Layer }) {
  const s = layer.style;
  const toggle = (k: keyof LayerStyle, on: boolean) => {
    const { [k]: _, ...rest } = s;
    setStyle(layer.id, on ? { ...rest, [k]: STYLE_START[k] } : rest);
  };
  const put = (k: keyof LayerStyle, p: object) =>
    setStyle(layer.id, { ...s, [k]: { ...s[k], ...p } });
  return (
    <details className="effects" open={Object.keys(s).length > 0 || undefined}>
      <summary>Effects</summary>
      {(Object.keys(STYLE_NAMES) as (keyof LayerStyle)[]).map((k) => (
        <div key={k} className="effect">
          <div className="row spread">
            <Check label={STYLE_NAMES[k]} checked={!!s[k]} onChange={(v) => toggle(k, v)} />
            {s[k] && (
              <ColorWell
                label={`${STYLE_NAMES[k]} color`}
                value={s[k].color}
                onChange={(color) => put(k, { color })}
              />
            )}
          </div>
          {s[k] && (
            <Range
              label="Opacity"
              value={Math.round(s[k].opacity * 100)}
              min={0}
              max={100}
              unit="%"
              onChange={(v) => put(k, { opacity: v / 100 })}
            />
          )}
          {k === "shadow" && s.shadow && (
            <>
              <Range
                label="Distance"
                value={s.shadow.distance}
                min={0}
                max={200}
                unit="px"
                onChange={(distance) => put(k, { distance })}
              />
              <Range
                label="Angle"
                value={s.shadow.angle}
                min={-180}
                max={180}
                unit="°"
                onChange={(angle) => put(k, { angle })}
              />
            </>
          )}
          {(k === "shadow" || k === "glow") && s[k] && (
            <Range
              label="Blur"
              value={(s[k] as { blur: number }).blur}
              min={0}
              max={200}
              unit="px"
              onChange={(blur) => put(k, { blur })}
            />
          )}
          {k === "outline" && s.outline && (
            <Range
              label="Width"
              value={s.outline.width}
              min={1}
              max={60}
              unit="px"
              onChange={(width) => put(k, { width })}
            />
          )}
        </div>
      ))}
    </details>
  );
}

const GROUP_BLENDS: readonly (readonly [BlendMode | "through", string])[] = [
  ["through", "Pass through"],
  ...BLEND_MODES,
];

function LayerSection() {
  const doc = useSession((s) => s.state)!,
    layer = activeLayer(doc);
  if (!layer)
    return (
      <Section title="No layer picked">
        <p className="note">Click a layer to change its settings.</p>
      </Section>
    );
  const up = (label: string, patch: Partial<Layer>, key?: string) =>
    updateLayer(layer.id, label, patch, key);
  const first = doc.layers.find((l) => l.parent === layer.parent) === layer,
    group = layer.kind === "group";
  return (
    <Section title={layer.kind === "adjustment" ? ADJUSTMENTS[layer.adjustment].label : layer.name}>
      {layer.kind === "adjustment" && <AdjustmentFields key={layer.id} layer={layer} doc={doc} />}
      {layer.kind === "text" && <TextFields id={layer.id} t={layer.text} />}
      {layer.kind === "shape" && <ShapeFields id={layer.id} s={layer.shape} />}
      <Range
        label="Opacity"
        value={Math.round(layer.opacity * 100)}
        min={0}
        max={100}
        unit="%"
        neutral={100}
        onChange={(v) => up("Change opacity", { opacity: v / 100 }, "opacity")}
      />
      {layer.kind !== "adjustment" && (
        <Choice
          label="Blending"
          value={group && layer.through ? "through" : layer.blend}
          options={group ? GROUP_BLENDS : BLEND_MODES}
          onChange={(v) =>
            up(
              "Change blending",
              v === "through" ? { through: true } : { blend: v, ...(group && { through: false }) },
            )
          }
        />
      )}
      {!first && (
        <Check
          label="Clip to the layer below"
          checked={layer.clipped}
          onChange={(clipped) => up(clipped ? "Clip layer" : "Unclip layer", { clipped })}
        />
      )}
      <Check
        label={group ? "Lock group" : "Lock layer"}
        checked={layer.locked}
        onChange={(locked) => up(locked ? "Lock layer" : "Unlock layer", { locked })}
      />
      {layer.kind === "raster" && (
        <Check
          label="Keep transparent areas clear"
          checked={layer.lockAlpha}
          onChange={(lockAlpha) => up("Lock transparency", { lockAlpha })}
        />
      )}
      {layer.mask ? (
        <div className="row wrap">
          <Button onClick={() => toggleMask(layer.id)}>
            {layer.mask.enabled ? "Turn mask off" : "Turn mask on"}
          </Button>
          <Button onClick={invertMask}>Invert mask</Button>
          <Button onClick={deleteMask}>Delete mask</Button>
        </div>
      ) : (
        <div className="row">
          <Button onClick={addMask}>Add mask</Button>
        </div>
      )}
      {layer.kind !== "adjustment" && <Effects layer={layer} />}
    </Section>
  );
}

// ---------- Filter ----------

function FilterSection({ type }: { type: FilterType }) {
  const def = FILTERS[type],
    [params, setP] = useState<Params>(def.defaults),
    [show, setShow] = useState(true);
  const view = useSession((s) => s.view),
    viewport = useEditor((s) => s.viewport),
    busy = useEditor((s) => s.busy);
  useEffect(() => {
    if (show) void previewFilter(type, params);
    else cancelPreview();
  }, [type, params, show, view, viewport]);
  useEffect(() => () => cancelPreview(), []);
  const close = () => set({ dialog: null });
  return (
    <Section title={def.label}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void applyFilter(type, params).then(close);
        }}
      >
        <ParamFields specs={def.specs} params={params} defaults={def.defaults} onChange={setP} />
        <Check label="Preview" checked={show} onChange={setShow} />
        <div className="row">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!!busy}>
            Apply
          </Button>
        </div>
      </form>
    </Section>
  );
}

export function Inspector() {
  const tool = useEditor((s) => s.tool),
    dialog = useEditor((s) => s.dialog),
    def = toolDef(tool);
  return (
    <aside className="inspector" aria-label="Settings">
      {dialog?.type === "filter" ? (
        <FilterSection key={dialog.filter} type={dialog.filter} />
      ) : (
        <>
          <Section title={def.label}>
            <p className="note">{def.hint}</p>
            <ToolOptions tool={tool} />
          </Section>
          {tool !== "crop" && <LayerSection />}
        </>
      )}
    </aside>
  );
}

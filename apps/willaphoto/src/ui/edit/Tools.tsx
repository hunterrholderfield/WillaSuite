import { Button, IconButton, Segmented, Switch } from "@willasuite/ui";
import {
  Brush,
  CircleDashed,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  Plus,
  RectangleHorizontal,
  RectangleVertical,
  RotateCcw,
  RotateCw,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { MAX_MASKS, newMask, startOf } from "../../model/edits";
import { cropOf, largest, mapping, span, stageToUv, upright } from "../../model/geometry";
import type { Edits, LocalAmounts, Mask, Photo, Point, Preset } from "../../model/types";
import { applyPreset, ask, edit, keep, settle, sketch } from "../../state/actions";
import { looksOf } from "../../state/darkroom";
import { allPresets, get, set, useApp } from "../../state/store";
import { mirror, turn } from "../commands";
import { Range, Select } from "../controls";
import { putMask } from "./overlays";

interface Props {
  photo: Photo;
  edits: Edits;
}

/* ---------- crop ---------- */

const ratios = [
  { value: "0", label: "Free" },
  { value: "own", label: "As shot" },
  { value: "1", label: "1 : 1" },
  { value: "1.25", label: "5 : 4" },
  { value: "1.3333", label: "4 : 3" },
  { value: "1.5", label: "3 : 2" },
  { value: "1.6", label: "16 : 10" },
  { value: "1.7778", label: "16 : 9" },
  { value: "2.3333", label: "21 : 9" },
];
const close = (a: number, b: number) => Math.abs(a - b) < 0.002;

export function CropPanel({ photo, edits }: Props) {
  const size = { w: photo.width, h: photo.height },
    up = upright(size, edits),
    own = up.w / up.h,
    { ratio } = edits,
    tall = ratio > 0 && ratio < 1,
    flat = tall ? 1 / ratio : ratio,
    value = !ratio
      ? "0"
      : (ratios.find((r) => Number(r.value) && close(Number(r.value), flat))?.value ??
        (close(ratio, own) ? "own" : "0")),
    shape = (next: number) =>
      edit({ ratio: next, crop: next ? largest(size, edits, next) : cropOf(size, edits) }, "Crop"),
    start = startOf(false);
  return (
    <div className="tool-body">
      <Select
        label="Shape"
        value={value}
        options={ratios}
        onChange={(v) => {
          const n = v === "own" ? own : Number(v);
          shape(tall && v !== "own" && n ? 1 / n : n);
        }}
      />
      <div className="buttons">
        <IconButton
          label="Wide"
          pressed={ratio > 1}
          disabled={!ratio || close(ratio, 1)}
          onClick={() => shape(Math.max(ratio, 1 / ratio))}
        >
          <RectangleHorizontal />
        </IconButton>
        <IconButton
          label="Tall"
          pressed={tall}
          disabled={!ratio || close(ratio, 1)}
          onClick={() => shape(Math.min(ratio, 1 / ratio))}
        >
          <RectangleVertical />
        </IconButton>
        <i />
        <IconButton label="Rotate left" onClick={() => turn(-1)}>
          <RotateCcw />
        </IconButton>
        <IconButton label="Rotate right" onClick={() => turn(1)}>
          <RotateCw />
        </IconButton>
        <IconButton label="Flip left and right" onClick={() => mirror("x")}>
          <FlipHorizontal2 />
        </IconButton>
        <IconButton label="Flip top and bottom" onClick={() => mirror("y")}>
          <FlipVertical2 />
        </IconButton>
      </div>
      <Range
        label="Straighten"
        min={-45}
        max={45}
        step={0.1}
        value={edits.angle}
        text={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}°`}
        onSlide={(angle) => sketch({ angle }, "Straighten")}
      />
      <Range
        label="Lean back or forward"
        value={edits.vertical}
        onSlide={(vertical) => sketch({ vertical }, "Perspective", "vertical")}
      />
      <Range
        label="Lean left or right"
        value={edits.horizontal}
        onSlide={(horizontal) => sketch({ horizontal }, "Perspective", "horizontal")}
      />
      <p className="hint">Drag outside of the crop to turn the photo.</p>
      <Button
        onClick={() =>
          edit(
            {
              crop: null,
              ratio: 0,
              angle: 0,
              vertical: 0,
              horizontal: 0,
              turns: start.turns,
              flipX: false,
              flipY: false,
            },
            "Reset crop",
          )
        }
      >
        Reset crop
      </Button>
    </div>
  );
}

/* ---------- masks ---------- */

/** A place inside the crop, as masks measure it. */
const inCrop = (photo: Photo, edits: Edits, x: number, y: number): Point => {
  const size = { w: photo.width, h: photo.height },
    up = upright(size, edits),
    c = cropOf(size, edits),
    [u, v] = stageToUv(
      mapping(size, edits),
      (c.x + c.w * x - 0.5) * up.w,
      (c.y + c.h * y - 0.5) * up.h,
    ),
    [sx, sy] = span(size);
  return [u * sx, v * sy];
};

const amounts: { key: keyof LocalAmounts; name: string }[] = [
  { key: "exposure", name: "Exposure" },
  { key: "contrast", name: "Contrast" },
  { key: "highlights", name: "Highlights" },
  { key: "shadows", name: "Shadows" },
  { key: "temp", name: "Warmth" },
  { key: "tint", name: "Tint" },
  { key: "saturation", name: "Saturation" },
  { key: "texture", name: "Texture" },
  { key: "clarity", name: "Clarity" },
  { key: "dehaze", name: "Remove haze" },
];

const addMask = (photo: Photo, edits: Edits, kind: Mask["shape"]["kind"]) => {
  if (edits.masks.length >= MAX_MASKS) return;
  let shape: Mask["shape"] = { kind: "brush" };
  if (kind === "linear") {
    const [x0, y0] = inCrop(photo, edits, 0.5, 0.15),
      [x1, y1] = inCrop(photo, edits, 0.5, 0.55);
    shape = { kind, x0, y0, x1, y1 };
  } else if (kind === "radial") {
    const [x, y] = inCrop(photo, edits, 0.5, 0.5),
      [ex, ey] = inCrop(photo, edits, 0.72, 0.5),
      rx = Math.hypot(ex - x, ey - y);
    shape = {
      kind,
      x,
      y,
      rx,
      ry: rx * 0.75,
      angle: (Math.atan2(ey - y, ex - x) * 180) / Math.PI,
      feather: 50,
    };
  }
  const mask = newMask(edits.masks, shape);
  edit({ masks: [...edits.masks, mask] }, "Add mask", "");
  set((s) => ({ mask: mask.id, brush: { ...s.brush, on: false, erase: false } }));
};

function BrushFields() {
  const brush = useApp((s) => s.brush),
    put = (part: Partial<typeof brush>) => set((s) => ({ brush: { ...s.brush, ...part } })),
    none = () => {};
  return (
    <>
      <Segmented
        label="Brush"
        value={brush.erase ? "erase" : "paint"}
        options={[
          { value: "paint", label: "Paint" },
          { value: "erase", label: "Erase" },
        ]}
        onChange={(v) => put({ erase: v === "erase" })}
      />
      <Range
        label="Brush size"
        min={0.5}
        max={50}
        step={0.5}
        rest={8}
        value={brush.size}
        onSlide={(size) => put({ size })}
        onDone={none}
      />
      <Range
        label="Softness"
        min={0}
        rest={60}
        value={brush.feather}
        onSlide={(feather) => put({ feather })}
        onDone={none}
      />
      <Range
        label="Strength"
        min={5}
        rest={60}
        value={brush.flow}
        onSlide={(flow) => put({ flow })}
        onDone={none}
      />
    </>
  );
}

function MaskFields({ mask: m }: { mask: Mask }) {
  const brush = useApp((s) => s.brush),
    picking = useApp((s) => s.picking === "range"),
    { shape, range } = m,
    paint = (on: boolean) => set((s) => ({ brush: { ...s.brush, on } }));
  return (
    <>
      {shape.kind !== "brush" && (
        <Segmented
          label="Change"
          value={brush.on ? "paint" : "shape"}
          options={[
            { value: "shape", label: "Shape" },
            { value: "paint", label: "Brush" },
          ]}
          onChange={(v) => paint(v === "paint")}
        />
      )}
      {(shape.kind === "brush" || brush.on) && <BrushFields />}
      {shape.kind === "radial" && !brush.on && (
        <Range
          label="Softness"
          min={0}
          rest={50}
          value={shape.feather}
          onSlide={(feather) => putMask(m.id, { shape: { ...shape, feather } })}
        />
      )}
      <Select
        label="Limit to"
        value={range.kind}
        options={[
          { value: "none", label: "Everything inside" },
          { value: "light", label: "A brightness" },
          { value: "color", label: "A color" },
        ]}
        onChange={(kind) => {
          if (kind === "color") return set({ picking: "range" });
          putMask(m.id, {
            range: kind === "light" ? { kind, low: 0.5, high: 1, soft: 0.15 } : { kind: "none" },
          });
          settle();
        }}
      />
      {picking && <p className="hint">Click on the color in the photo.</p>}
      {range.kind === "light" && (
        <>
          <Range
            label="From"
            min={0}
            max={100}
            rest={50}
            value={Math.round(range.low * 100)}
            onSlide={(v) =>
              putMask(m.id, { range: { ...range, low: Math.min(v / 100, range.high) } })
            }
          />
          <Range
            label="To"
            min={0}
            max={100}
            rest={100}
            value={Math.round(range.high * 100)}
            onSlide={(v) =>
              putMask(m.id, { range: { ...range, high: Math.max(v / 100, range.low) } })
            }
          />
          <Range
            label="Soft edge"
            min={0}
            max={50}
            rest={15}
            value={Math.round(range.soft * 100)}
            onSlide={(v) => putMask(m.id, { range: { ...range, soft: v / 100 } })}
          />
        </>
      )}
      {range.kind === "color" && (
        <>
          <Range
            label="How alike"
            min={1}
            max={100}
            rest={25}
            value={Math.round(range.reach * 500)}
            onSlide={(v) => putMask(m.id, { range: { ...range, reach: v / 500 } })}
          />
          <Button onClick={() => set({ picking: "range" })}>Pick another color</Button>
        </>
      )}
      <Switch
        label="Turn inside out"
        checked={m.invert}
        onChange={(invert) => {
          putMask(m.id, { invert }, "Invert mask");
          settle();
        }}
      />
      <Switch
        label="Show in red"
        checked={brush.red}
        onChange={(red) => set((s) => ({ brush: { ...s.brush, red } }))}
      />
      <h3>Inside the mask</h3>
      {amounts.map((a) => (
        <Range
          key={a.key}
          label={a.name}
          min={a.key === "exposure" ? -4 : -100}
          max={a.key === "exposure" ? 4 : 100}
          step={a.key === "exposure" ? 0.05 : 1}
          value={m.amounts[a.key]}
          text={a.key === "exposure" ? (v) => `${v > 0 ? "+" : ""}${v.toFixed(2)}` : undefined}
          onSlide={(v) =>
            putMask(m.id, (now) => ({ amounts: { ...now.amounts, [a.key]: v } }), a.name)
          }
        />
      ))}
    </>
  );
}

export const removeMask = (id: number) => {
  edit((e) => ({ masks: e.masks.filter((m) => m.id !== id) }), "Remove mask", "");
  set({ mask: null });
};

export function MaskPanel({ photo, edits }: Props) {
  const chosen = useApp((s) => s.mask),
    mask = edits.masks.find((m) => m.id === chosen),
    full = edits.masks.length >= MAX_MASKS,
    add = (kind: Mask["shape"]["kind"]) => () => addMask(photo, edits, kind);
  return (
    <div className="tool-body">
      <div className="quick three">
        <button type="button" disabled={full} onClick={add("brush")}>
          <Brush aria-hidden="true" />
          Brush
        </button>
        <button type="button" disabled={full} onClick={add("linear")}>
          <RectangleHorizontal aria-hidden="true" />
          Fade
        </button>
        <button type="button" disabled={full} onClick={add("radial")}>
          <CircleDashed aria-hidden="true" />
          Oval
        </button>
      </div>
      {!edits.masks.length && (
        <p className="hint">
          Masks change only part of the photo. Paint it with a brush, fade it from one side, or draw
          an oval.
        </p>
      )}
      <ul className="list">
        {edits.masks.map((m) => (
          <li key={m.id} className={m.id === chosen ? "is-on" : ""}>
            <button
              type="button"
              aria-pressed={m.id === chosen}
              onClick={() => set({ mask: m.id === chosen ? null : m.id, picking: null })}
            >
              {m.name}
            </button>
            <IconButton
              label={m.on ? `Hide ${m.name}` : `Show ${m.name}`}
              onClick={() => {
                putMask(m.id, { on: !m.on }, m.on ? "Hide mask" : "Show mask");
                settle();
              }}
            >
              {m.on ? <Eye /> : <EyeOff />}
            </IconButton>
            <IconButton label={`Remove ${m.name}`} onClick={() => removeMask(m.id)}>
              <Trash2 />
            </IconButton>
          </li>
        ))}
      </ul>
      {mask && <MaskFields key={mask.id} mask={mask} />}
    </div>
  );
}

/* ---------- repairs ---------- */

export const removeHeal = (id: number) => {
  edit((e) => ({ heals: e.heals.filter((h) => h.id !== id) }), "Remove repair", "");
  set({ heal: null });
};

export function HealPanel({ edits }: Props) {
  const spot = useApp((s) => s.spot),
    chosen = useApp((s) => s.heal),
    heal = edits.heals.find((h) => h.id === chosen),
    now = heal
      ? {
          kind: heal.kind,
          size: Number((heal.radius * 200).toFixed(1)),
          feather: heal.feather,
          opacity: heal.opacity,
        }
      : spot,
    put = (part: Partial<typeof spot>) => {
      // The next repair starts with the same settings.
      set((s) => ({ spot: { ...s.spot, ...part } }));
      if (!heal) return;
      const { size, ...rest } = part;
      sketch(
        (e) => ({
          heals: e.heals.map((h) =>
            h.id === heal.id ? { ...h, ...rest, ...(size && { radius: size / 200 }) } : h,
          ),
        }),
        "Repair",
        `heal${heal.id}`,
      );
    };
  return (
    <div className="tool-body">
      <p className="hint">
        Click on dust, spots or anything small to make it disappear. Drag the dashed circle to take
        the new pixels from somewhere else.
      </p>
      <Segmented
        label="Method"
        value={now.kind}
        options={[
          { value: "heal", label: "Blend in" },
          { value: "clone", label: "Copy" },
        ]}
        onChange={(kind) => {
          put({ kind });
          settle();
        }}
      />
      <Range
        label="Size"
        min={0.2}
        max={30}
        step={0.1}
        rest={2}
        value={now.size}
        onSlide={(size) => put({ size })}
      />
      <Range
        label="Softness"
        min={0}
        rest={40}
        value={now.feather}
        onSlide={(feather) => put({ feather })}
      />
      <Range
        label="Opacity"
        min={0}
        rest={100}
        value={now.opacity}
        onSlide={(opacity) => put({ opacity })}
      />
      <div className="row-buttons">
        <Button disabled={!heal} onClick={() => heal && removeHeal(heal.id)}>
          Remove this one
        </Button>
        <Button
          disabled={!edits.heals.length}
          onClick={() => {
            edit({ heals: [] }, "Remove repairs");
            set({ heal: null });
          }}
        >
          Remove all {edits.heals.length || ""}
        </Button>
      </div>
    </div>
  );
}

/* ---------- looks ---------- */

export function LookPanel({ photo }: Props) {
  const presets = useApp(allPresets),
    own = useApp((s) => s.settings.presets),
    [pictures, setPictures] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    looksOf(photo.id, allPresets(get()), (id, url) => {
      if (alive) setPictures((all) => ({ ...all, [id]: url }));
      return alive;
    }).catch(() => {});
    return () => {
      alive = false;
      set({ trying: null });
    };
    // The small pictures show the photo as it was when the panel opened.
  }, [photo.id]);
  const card = (p: Preset) => {
    const mine = own.includes(p);
    return (
      <li key={p.id}>
        <button
          type="button"
          className="look"
          onPointerEnter={() => set({ trying: p.edits })}
          onPointerLeave={() => set({ trying: null })}
          onClick={() => {
            set({ trying: null });
            applyPreset(p, [photo.id]);
          }}
        >
          {pictures[p.id] ? <img src={pictures[p.id]} alt="" /> : <i />}
          <span>{p.name}</span>
        </button>
        {mine && (
          <IconButton
            label={`Delete ${p.name}`}
            onClick={() =>
              keep(
                "presets",
                own.filter((x) => x !== p),
              )
            }
          >
            <Trash2 />
          </IconButton>
        )}
      </li>
    );
  };
  return (
    <div className="tool-body">
      <Button disabled={!photo.edited} onClick={() => ask({ kind: "parts", use: "preset" })}>
        <Plus className="inline" aria-hidden="true" /> Save these edits as a look
      </Button>
      <ul className="looks">{presets.map(card)}</ul>
    </div>
  );
}

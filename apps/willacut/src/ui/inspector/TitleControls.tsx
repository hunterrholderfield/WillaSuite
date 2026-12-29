import { FONTS } from "../../core/factory";
import type { Clip, TitleSpec } from "../../core/types";
import { endGesture } from "../../state/store";
import { Check, ColorField, NumberField, Section, Select, Slider } from "../controls";
import { editTitle } from "./model";

const WEIGHTS: Record<string, [number, number]> = {
  "Bricolage Grotesque Variable": [200, 800],
  "Instrument Sans Variable": [400, 700],
  "Atkinson Hyperlegible Next Variable": [200, 800],
  "Gabarito Variable": [400, 900],
  "Playfair Display Variable": [400, 900],
};
const MOTIONS: [TitleSpec["motion"], string][] = [
  ["none", "None"],
  ["fade", "Fade"],
  ["rise", "Rise"],
  ["slide", "Slide"],
  ["type", "Type on"],
  ["pop", "Pop"],
];

type NumberKey = {
  [K in keyof TitleSpec]: TitleSpec[K] extends number ? K : never;
}[keyof TitleSpec];

/** Every setting of a title. Shows the first clip and changes them all. */
export function TitleControls({ clips }: { clips: Clip[] }) {
  const title = clips[0].title!;
  const patch = (p: Partial<TitleSpec>) => {
    const merge = `title-${Object.keys(p).join()}-${clips[0].id}`;
    for (const c of clips) editTitle(c.id, p, merge);
  };
  /** For choices, where each change is its own undo step. */
  const choose = (p: Partial<TitleSpec>) => {
    patch(p);
    endGesture();
  };
  const number = (
    key: NumberKey,
    label: string,
    o: { min: number; max: number; step?: number; unit?: string; reach?: [number, number] },
  ) => (
    <div className="row still">
      <span className="label">{label}</span>
      <Slider
        label={`${label} slider`}
        value={title[key]}
        min={o.reach?.[0] ?? o.min}
        max={o.reach?.[1] ?? o.max}
        step={o.step}
        onChange={(v) => patch({ [key]: v })}
      />
      <NumberField
        label={label}
        value={title[key]}
        min={o.min}
        max={o.max}
        step={o.step}
        unit={o.unit}
        mixed={clips.some((c) => c.title![key] !== title[key])}
        onChange={(v) => patch({ [key]: v })}
      />
    </div>
  );
  const color = (key: "color" | "strokeColor" | "boxColor", label: string) => (
    <div className="field">
      <span>{label}</span>
      <ColorField label={label} value={title[key]} onChange={(v) => patch({ [key]: v })} />
    </div>
  );
  const weights = WEIGHTS[title.font];
  return (
    <Section title="Text">
      <textarea
        className="title-text"
        aria-label="Title text"
        rows={Math.min(5, title.text.split("\n").length + 1)}
        value={title.text}
        onChange={(e) => patch({ text: e.target.value })}
        onBlur={endGesture}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <div className="field">
        <span>Font</span>
        <Select
          label="Font"
          value={title.font}
          options={FONTS.map((f) => [f.family, f.label])}
          onChange={(font) => {
            const [low, high] = WEIGHTS[font] ?? [400, 400];
            choose({ font, weight: Math.min(high, Math.max(low, title.weight)) });
          }}
        />
      </div>
      {number("size", "Size", { min: 4, max: 2000, unit: "px", reach: [10, 400] })}
      {weights && number("weight", "Weight", { min: weights[0], max: weights[1], step: 10 })}
      {number("letterSpacing", "Spacing", { min: -100, max: 400, unit: "px", reach: [-20, 60] })}
      {number("lineHeight", "Line height", { min: 0.5, max: 4, step: 0.05, reach: [0.7, 2.5] })}
      <div className="field">
        <span>Align</span>
        <Select
          label="Align"
          value={title.align}
          options={[
            ["left", "Left"],
            ["center", "Center"],
            ["right", "Right"],
          ]}
          onChange={(align) => choose({ align })}
        />
      </div>
      {color("color", "Color")}
      <div className="field">
        <span>Style</span>
        <span className="pair">
          <Check checked={title.italic} onChange={(italic) => choose({ italic })}>
            Italic
          </Check>
          <Check checked={title.shadow} onChange={(shadow) => choose({ shadow })}>
            Shadow
          </Check>
        </span>
      </div>
      {number("strokeWidth", "Outline", { min: 0, max: 200, unit: "px", reach: [0, 40] })}
      {title.strokeWidth > 0 && color("strokeColor", "Outline color")}
      <div className="field">
        <span>Box</span>
        <Check checked={title.box} onChange={(box) => choose({ box })}>
          Behind the text
        </Check>
      </div>
      {title.box && (
        <>
          {color("boxColor", "Box color")}
          {number("boxPadding", "Padding", { min: 0, max: 600, unit: "px", reach: [0, 150] })}
          {number("boxRadius", "Corners", { min: 0, max: 600, unit: "px", reach: [0, 100] })}
        </>
      )}
      <div className="field">
        <span>Motion</span>
        <Select
          label="Motion"
          value={title.motion}
          options={MOTIONS}
          onChange={(motion) => choose({ motion })}
        />
      </div>
    </Section>
  );
}

import { Contrast, Pipette, WandSparkles } from "lucide-react";
import { useState } from "react";
import { autoLight } from "../../engine/auto";
import { bands, kelvinAt, tempFor } from "../../model/color";
import { names, same, startOf } from "../../model/edits";
import type { Edits, Photo } from "../../model/types";
import { edit, sketch } from "../../state/actions";
import { set, useApp } from "../../state/store";
import { Fold, Range } from "../controls";
import { CurvePanel } from "./CurvePanel";
import { stageEngine } from "./engine";
import { Wheel } from "./Wheel";

/** Settings that are a single number. */
type Plain = {
  [K in keyof Edits]: Edits[K] extends number ? K : never;
}[keyof Edits];

function Amount({
  of,
  edits,
  start,
  label = names[of] ?? of,
  ...rest
}: {
  of: Plain;
  edits: Edits;
  start: Edits;
  label?: string;
  min?: number;
  max?: number;
  step?: number;
  track?: string;
  text?: (v: number) => string;
}) {
  return (
    <Range
      label={label}
      value={edits[of]}
      rest={start[of]}
      onSlide={(v) => sketch({ [of]: v }, label, of)}
      {...rest}
    />
  );
}

const warm = "linear-gradient(90deg, #4d86d8, #b9bcc2, #e3a93c)";
const tint = "linear-gradient(90deg, #4f9e58, #b9bcc2, #c356ae)";
const lively = "linear-gradient(90deg, #85888e, #a3887d, #d9633f)";
const stops = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}`;

const mixes = [
  { key: "bandHue", name: "Hue" },
  { key: "bandSat", name: "Saturation" },
  { key: "bandLum", name: "Brightness" },
] as const;

function Mixer({ edits }: { edits: Edits }) {
  const [tab, setTab] = useState<(typeof mixes)[number]["key"]>("bandSat"),
    values = edits[tab];
  return (
    <>
      <div className="tabs" role="tablist">
        {mixes.map((m) => (
          <button
            key={m.key}
            type="button"
            role="tab"
            aria-selected={m.key === tab}
            onClick={() => setTab(m.key)}
          >
            {m.name}
            {edits[m.key].some(Boolean) && <i className="dot" />}
          </button>
        ))}
      </div>
      {bands.map((b, i) => (
        <Range
          key={b.name}
          label={b.name}
          value={values[i]}
          track={
            tab === "bandHue"
              ? `linear-gradient(90deg, ${bands[(i + 7) % 8].show}, ${b.show}, ${bands[(i + 1) % 8].show})`
              : tab === "bandSat"
                ? `linear-gradient(90deg, #85888e, ${b.show})`
                : `linear-gradient(90deg, #17181a, ${b.show}, #f3f3f4)`
          }
          onSlide={(v) =>
            sketch(
              (e) => ({ [tab]: e[tab].map((x, n) => (n === i ? v : x)) }),
              "Color mix",
              `${tab}${i}`,
            )
          }
        />
      ))}
    </>
  );
}

export function Adjust({ photo, edits }: { photo: Photo; edits: Edits }) {
  const start = startOf(photo.raw),
    picking = useApp((s) => s.picking === "white"),
    kelvin = useApp((s) => s.kelvin),
    shared = { edits, start },
    changed = (...keys: (keyof Edits)[]) => keys.some((k) => !same(edits[k], start[k]));
  return (
    <>
      <div className="quick">
        <button
          type="button"
          onClick={() => {
            const engine = stageEngine();
            if (engine?.source) edit(autoLight(engine, edits), "Auto");
          }}
        >
          <WandSparkles aria-hidden="true" />
          Auto
        </button>
        <button
          type="button"
          aria-pressed={edits.mono}
          onClick={() => edit({ mono: !edits.mono }, "Black and white")}
        >
          <Contrast aria-hidden="true" />
          Black and white
        </button>
      </div>
      <Fold
        id="light"
        title="Light"
        changed={changed("exposure", "contrast", "highlights", "shadows", "whites", "blacks")}
      >
        <Amount of="exposure" min={-5} max={5} step={0.05} text={stops} {...shared} />
        <Amount of="contrast" {...shared} />
        <Amount of="highlights" {...shared} />
        <Amount of="shadows" {...shared} />
        <Amount of="whites" {...shared} />
        <Amount of="blacks" {...shared} />
      </Fold>
      <Fold
        id="color"
        title="Color"
        changed={changed("temp", "tint", "vibrance", "saturation")}
        actions={
          <button
            type="button"
            className="tool"
            title="Pick something that should be gray"
            aria-label="Pick something that should be gray"
            aria-pressed={picking}
            onClick={() => set({ picking: picking ? null : "white" })}
          >
            <Pipette aria-hidden="true" />
          </button>
        }
      >
        <Amount of="temp" track={warm} {...shared} />
        {photo.raw && kelvin > 0 && (
          <label className="kelvin">
            Temperature
            <input
              key={kelvinAt(kelvin, edits.temp)}
              type="text"
              inputMode="numeric"
              aria-label="Temperature in kelvin"
              defaultValue={kelvinAt(kelvin, edits.temp)}
              onBlur={(e) => {
                const k = Number.parseInt(e.target.value, 10);
                if (k >= 1700 && k <= 25000 && k !== kelvinAt(kelvin, edits.temp))
                  edit({ temp: tempFor(kelvin, k) }, "Warmth");
                else e.target.value = String(kelvinAt(kelvin, edits.temp));
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
            K
          </label>
        )}
        <Amount of="tint" track={tint} {...shared} />
        <Amount of="vibrance" track={lively} {...shared} />
        <Amount of="saturation" track={lively} {...shared} />
      </Fold>
      <Fold
        id="presence"
        title="Texture and haze"
        changed={changed("texture", "clarity", "dehaze")}
      >
        <Amount of="texture" {...shared} />
        <Amount of="clarity" {...shared} />
        <Amount of="dehaze" label="Remove haze" {...shared} />
      </Fold>
      <Fold id="curves" title="Curves" changed={changed("curves")}>
        <CurvePanel edits={edits} />
      </Fold>
      <Fold id="mix" title="Color mix" changed={changed("bandHue", "bandSat", "bandLum")}>
        <Mixer edits={edits} />
      </Fold>
      <Fold
        id="grade"
        title="Color grading"
        changed={changed(
          "gradeShadows",
          "gradeMids",
          "gradeHighlights",
          "gradeAll",
          "gradeBalance",
        )}
      >
        <Wheel name="Shadows" at="gradeShadows" edits={edits} />
        <Wheel name="Middle" at="gradeMids" edits={edits} />
        <Wheel name="Highlights" at="gradeHighlights" edits={edits} />
        <Wheel name="Everything" at="gradeAll" edits={edits} />
        <Amount of="gradeBalance" label="Balance" {...shared} />
      </Fold>
      <Fold
        id="detail"
        title="Sharpness and noise"
        changed={changed("sharpen", "sharpenRadius", "sharpenEdges", "noise", "noiseColor")}
      >
        <Amount of="sharpen" label="Sharpen" min={0} {...shared} />
        <Amount
          of="sharpenRadius"
          label="Radius"
          min={0.5}
          max={3}
          step={0.1}
          text={(v) => v.toFixed(1)}
          {...shared}
        />
        <Amount of="sharpenEdges" label="Only edges" min={0} {...shared} />
        <Amount of="noise" label="Remove noise" min={0} {...shared} />
        <Amount of="noiseColor" label="Remove color specks" min={0} {...shared} />
        <p className="hint">Zoom in to judge these.</p>
      </Fold>
      <Fold
        id="effects"
        title="Vignette and grain"
        changed={changed("vignette", "vignetteSize", "vignetteFeather", "grain", "grainSize")}
      >
        <Amount of="vignette" {...shared} />
        <Amount of="vignetteSize" label="Size" min={0} {...shared} />
        <Amount of="vignetteFeather" label="Softness" min={0} {...shared} />
        <Amount of="grain" min={0} {...shared} />
        <Amount of="grainSize" label="Grain size" min={0} {...shared} />
      </Fold>
      <Fold
        id="lens"
        title="Lens"
        changed={changed("distortion", "fringeRed", "fringeBlue", "lensShade")}
      >
        <Amount of="distortion" label="Straighten bent lines" {...shared} />
        <Amount of="lensShade" label="Brighten corners" {...shared} />
        <Amount of="fringeRed" label="Red and cyan edges" {...shared} />
        <Amount of="fringeBlue" label="Blue and yellow edges" {...shared} />
      </Fold>
    </>
  );
}

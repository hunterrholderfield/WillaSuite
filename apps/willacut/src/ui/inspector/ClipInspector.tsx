import type { BlendMode, Clip, PropKey } from "../../core/types";
import { patchClips, resetValue } from "../../state/actions";
import { endGesture, set, useSequence } from "../../state/store";
import { ColorField, IconButton, NumberField, Section, Select } from "../controls";
import { AnimRow } from "./AnimRow";
import { EffectStack } from "./EffectStack";
import { asOneStep, pickClips } from "./model";
import { TitleControls } from "./TitleControls";

const BLENDS: [BlendMode, string][] = [
  ["normal", "Normal"],
  ["multiply", "Multiply"],
  ["screen", "Screen"],
  ["overlay", "Overlay"],
  ["darken", "Darken"],
  ["lighten", "Lighten"],
  ["add", "Add"],
  ["softlight", "Soft light"],
  ["difference", "Difference"],
];
const KIND = {
  media: "Clip",
  title: "Title",
  solid: "Solid color",
  adjust: "Adjustment layer",
};

const Reset = ({ clips, keys, what }: { clips: Clip[]; keys: PropKey[]; what: string }) => (
  <IconButton
    icon="reset"
    label={`Reset ${what}`}
    disabled={clips.every((c) =>
      keys.every(
        (k) =>
          !c.props[k].keys.length &&
          c.props[k].value === (k === "scale" || k === "opacity" ? 100 : 0),
      ),
    )}
    onClick={() =>
      asOneStep(() => {
        for (const k of keys)
          resetValue(
            clips.map((c) => c.id),
            k,
          );
      })
    }
  />
);

function Fades({ clips }: { clips: Clip[] }) {
  const ids = clips.map((c) => c.id);
  const longest = Math.min(...clips.map((c) => c.length));
  const field = (key: "fadeIn" | "fadeOut", label: string) => (
    <NumberField
      label={label}
      value={clips[0][key]}
      min={0}
      max={longest}
      unit="f"
      mixed={clips.some((c) => c[key] !== clips[0][key])}
      onChange={(v) => patchClips(ids, { [key]: Math.round(v) }, `${key}-${ids[0]}`)}
    />
  );
  return (
    <div className="field">
      <span>Fade in, out</span>
      <span className="pair">
        {field("fadeIn", "Fade in")}
        {field("fadeOut", "Fade out")}
      </span>
    </div>
  );
}

function Name({ clips }: { clips: Clip[] }) {
  const [clip] = clips;
  const ids = clips.map((c) => c.id);
  const save = (e: { currentTarget: HTMLInputElement }) => {
    const name = e.currentTarget.value.trim();
    if (name && name !== clip.name) patchClips(ids, { name });
    else e.currentTarget.value = clip.name;
  };
  return (
    <div className="clip-name">
      <input
        key={clip.id + clip.name}
        type="text"
        aria-label="Clip name"
        defaultValue={clip.name}
        spellCheck={false}
        onBlur={save}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") e.currentTarget.value = clip.name;
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
      />
      <IconButton
        icon={clip.enabled ? "eye" : "hidden"}
        label={clip.enabled ? "Turn clip off" : "Turn clip on"}
        onClick={() => patchClips(ids, { enabled: !clip.enabled })}
      />
    </div>
  );
}

export function ClipInspector({ selection }: { selection: string[] }) {
  const seq = useSequence();
  const { video, audio } = pickClips(seq, selection);
  const all = [...video, ...audio];
  if (!all.length) return null;
  const locked = [...seq.video, ...seq.audio].some(
    (t) => t.locked && t.clips.some((c) => all.includes(c)),
  );
  // A shot and its own sound are one thing to the person looking at them.
  const things = new Set(all.map((c) => c.linkId ?? c.id)).size;
  const media = all.filter((c) => c.kind === "media" && c.mediaId);
  const titles = video.filter((c) => c.title);
  const solids = video.filter((c) => c.kind === "solid");
  const drawn = video.filter((c) => c.kind !== "adjust");
  const row = (clips: Clip[], path: PropKey, label: string, o: object = {}) => (
    <AnimRow
      key={path}
      label={label}
      targets={clips.map((clip) => ({ clip, path }))}
      reset={path === "scale" || path === "opacity" ? 100 : 0}
      {...o}
    />
  );
  const percent = { min: 0, max: 100, unit: "%", slider: true };
  return (
    <div className="scroll">
      <Name clips={all} />
      <p className="note under">
        {things > 1 ? `${things} clips selected. Changes go to all of them.` : KIND[all[0].kind]}
        {locked && " The track is locked. Unlock it to make changes."}
      </p>
      <div inert={locked} className={locked ? "locked" : undefined}>
        {titles.length > 0 && <TitleControls key={titles[0].id} clips={titles} />}
        {solids.length > 0 && (
          <Section title="Fill">
            <div className="field">
              <span>Color</span>
              <ColorField
                label="Fill color"
                value={solids[0].color}
                onChange={(color) =>
                  patchClips(
                    solids.map((c) => c.id),
                    { color },
                    `color-${solids[0].id}`,
                  )
                }
              />
            </div>
          </Section>
        )}
        {drawn.length > 0 && (
          <>
            <Section
              title="Transform"
              actions={
                <Reset clips={drawn} keys={["x", "y", "scale", "rotation"]} what="transform" />
              }
            >
              {row(drawn, "x", "Position X", { unit: "px" })}
              {row(drawn, "y", "Position Y", { unit: "px" })}
              {row(drawn, "scale", "Scale", {
                min: 0,
                max: 5000,
                unit: "%",
                slider: true,
                reach: [0, 300],
              })}
              {row(drawn, "rotation", "Rotation", {
                unit: "°",
                slider: true,
                reach: [-180, 180],
              })}
            </Section>
            <Section
              title="Crop"
              actions={
                <Reset clips={drawn} keys={["cropL", "cropT", "cropR", "cropB"]} what="crop" />
              }
            >
              {row(drawn, "cropL", "Left", percent)}
              {row(drawn, "cropT", "Top", percent)}
              {row(drawn, "cropR", "Right", percent)}
              {row(drawn, "cropB", "Bottom", percent)}
            </Section>
          </>
        )}
        {video.length > 0 && (
          <Section
            title="Opacity"
            actions={<Reset clips={video} keys={["opacity"]} what="opacity" />}
          >
            {row(video, "opacity", "Opacity", percent)}
            <div className="field">
              <span>Blend</span>
              <Select
                label="Blend"
                value={video[0].blend}
                options={BLENDS}
                onChange={(blend) =>
                  patchClips(
                    video.map((c) => c.id),
                    { blend },
                  )
                }
              />
            </div>
            <Fades clips={video} />
          </Section>
        )}
        {audio.length > 0 && (
          <Section
            title="Sound"
            actions={<Reset clips={audio} keys={["volume", "pan"]} what="sound" />}
          >
            {row(audio, "volume", "Volume", {
              min: -60,
              max: 24,
              step: 0.5,
              unit: "dB",
              slider: true,
              reach: [-60, 12],
            })}
            {row(audio, "pan", "Pan", { min: -100, max: 100, slider: true })}
            <Fades clips={audio} />
          </Section>
        )}
        {media.length > 0 && (
          <Section title="Speed">
            <div className="field">
              <span>
                {Math.round(media[0].speed * 10000) / 100}%{media[0].reverse && ", reversed"}
              </span>
              <button
                type="button"
                className="small-button"
                onClick={() => {
                  endGesture();
                  set({ dialog: "speed" });
                }}
              >
                Change speed
              </button>
            </div>
          </Section>
        )}
        {video.length > 0 && (
          <EffectStack
            key={`v${video[0].id}`}
            clips={video}
            title={audio.length ? "Picture effects" : "Effects"}
          />
        )}
        {audio.length > 0 && (
          <EffectStack
            key={`a${audio[0].id}`}
            clips={audio}
            title={video.length ? "Sound effects" : "Effects"}
          />
        )}
      </div>
    </div>
  );
}

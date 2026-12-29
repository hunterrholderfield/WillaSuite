import { sample } from "../../core/time";
import type { Clip, Ease } from "../../core/types";
import {
  type AnimPath,
  jumpToKeyframe,
  resetValue,
  setEase,
  setValue,
  toggleAnimated,
  toggleKeyframe,
} from "../../state/actions";
import { endGesture, useStore } from "../../state/store";
import { Icon, NumberField, Select, Slider } from "../controls";
import { animated, asOneStep } from "./model";

export interface Target {
  clip: Clip;
  path: AnimPath;
}

const EASES: [Ease, string][] = [
  ["linear", "Linear"],
  ["smooth", "Smooth"],
  ["in", "Starts slowly"],
  ["out", "Ends slowly"],
  ["hold", "Jumps"],
];

/** A number that can have keyframes. The first target is the one shown, and changes go to all. */
export function AnimRow(p: {
  label: string;
  targets: Target[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  slider?: boolean;
  /** Where the slider ends, when that is less than the number allows. */
  reach?: [number, number];
  /** Double-click on the slider goes back to this. */
  reset?: number;
}) {
  const { targets, label } = p;
  const { clip, path } = targets[0];
  const number = animated(clip, path);
  const at = (t: Target, frame: number) => {
    const a = animated(t.clip, t.path);
    return a ? sample(a, frame - t.clip.start) : 0;
  };
  // These give plain values, so a row is drawn again only when its own number changes.
  const value = useStore((s) => at(targets[0], s.frame));
  const mixed = useStore((s) => targets.some((t) => at(t, s.frame) !== at(targets[0], s.frame)));
  const onKey = useStore((s) => number?.keys.some((k) => k.t === s.frame - clip.start) ?? false);
  const keyId = useStore((s) => {
    const before = number?.keys.filter((k) => k.t <= s.frame - clip.start);
    return before?.[before.length - 1]?.id ?? number?.keys[0]?.id ?? null;
  });
  if (!number) return null;

  const change = (v: number) => {
    for (const t of targets) setValue([t.clip.id], t.path, v, `${path}-${clip.id}`);
  };
  const reset = () =>
    asOneStep(() => {
      for (const t of targets) resetValue([t.clip.id], t.path);
    });
  const keyframe = () =>
    asOneStep(() => {
      for (const t of targets) {
        const has = animated(t.clip, t.path)?.keys.some(
          (k) => k.t === useStore.getState().frame - t.clip.start,
        );
        if (Boolean(has) === onKey) toggleKeyframe(t.clip.id, t.path);
      }
    });
  const { keys } = number;
  const moving = keys.length > 0;
  const current = keys.find((k) => k.id === keyId);
  const [low, high] = p.reach ?? [p.min ?? 0, p.max ?? 100];
  return (
    <>
      <div className={moving ? "row moving" : "row"}>
        <button
          type="button"
          className="label"
          title={`${label}. Double-click to reset.`}
          onDoubleClick={reset}
          onKeyDown={(e) => {
            if (e.key === "Delete" || e.key === "Backspace") {
              e.stopPropagation();
              reset();
            }
          }}
        >
          {label}
        </button>
        {p.slider ? (
          <Slider
            label={`${label} slider`}
            value={value}
            min={low}
            max={high}
            step={p.step}
            reset={p.reset}
            onChange={change}
          />
        ) : (
          <span />
        )}
        <NumberField
          label={label}
          value={value}
          min={p.min}
          max={p.max}
          step={p.step}
          unit={p.unit}
          mixed={mixed}
          onChange={change}
        />
        <span className="keyframes">
          {moving && (
            <button
              type="button"
              aria-label={`${label}: previous keyframe`}
              title="Previous keyframe"
              onClick={() => jumpToKeyframe(clip.id, path, -1)}
            >
              <Icon name="prev" />
            </button>
          )}
          <button
            type="button"
            className={onKey ? "diamond on" : "diamond"}
            aria-label={onKey ? `${label}: remove keyframe` : `${label}: add keyframe`}
            title={onKey ? "Remove keyframe" : "Add keyframe"}
            onClick={keyframe}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 3.2 12.8 8 8 12.8 3.2 8z" />
            </svg>
          </button>
          {moving && (
            <button
              type="button"
              aria-label={`${label}: next keyframe`}
              title="Next keyframe"
              onClick={() => jumpToKeyframe(clip.id, path, 1)}
            >
              <Icon name="next" />
            </button>
          )}
        </span>
      </div>
      {moving && current && (
        <div className="row-ease">
          <span>To the next keyframe</span>
          <Select
            label={`${label}: motion to the next keyframe`}
            value={current.ease}
            options={EASES}
            disabled={current === keys[keys.length - 1]}
            onChange={(ease) => setEase(clip.id, path, current.id, ease)}
          />
          <button
            type="button"
            className="link"
            title="Remove all keyframes and keep this value"
            onClick={() =>
              asOneStep(() => {
                for (const t of targets)
                  if (animated(t.clip, t.path)?.keys.length) toggleAnimated(t.clip.id, t.path);
                endGesture();
              })
            }
          >
            Clear
          </button>
        </div>
      )}
    </>
  );
}

import { Button, Dialog } from "@willasuite/ui";
import { useState } from "react";
import { setSpeed } from "../state/actions";
import { set, useSequence, useStore } from "../state/store";
import { Check, NumberField, TimeField } from "./controls";
import { pickClips } from "./inspector/model";

const MIN = 5;
const MAX = 2000;

export function SpeedDialog() {
  const seq = useSequence();
  const selection = useStore((s) => s.selection);
  const { video, audio } = pickClips(seq, selection);
  const clips = [...video, ...audio].filter((c) => c.kind === "media" && c.mediaId);
  const first = clips.at(0);
  const [percent, setPercent] = useState((first?.speed ?? 1) * 100);
  const [reverse, setReverse] = useState(first?.reverse ?? false);
  const [ripple, setRipple] = useState(true);
  const close = () => set({ dialog: null });

  if (!first)
    return (
      <Dialog
        open
        title="Speed"
        onClose={close}
        footer={
          <Button variant="primary" onClick={close}>
            Close
          </Button>
        }
      >
        <p>Select a video or sound clip in the timeline first.</p>
      </Dialog>
    );

  /** Frames of the clip at normal speed. */
  const natural = first.length * first.speed;
  const apply = () => {
    setSpeed(
      clips.map((c) => c.id),
      percent / 100,
      reverse,
      ripple,
    );
    close();
  };
  return (
    <Dialog
      open
      title="Speed"
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={apply}>
            Apply
          </Button>
        </>
      }
    >
      <div className="export-form">
        <div className="field">
          <span>Speed</span>
          <NumberField
            label="Speed"
            value={percent}
            min={MIN}
            max={MAX}
            unit="%"
            onChange={setPercent}
          />
        </div>
        <fieldset className="presets">
          <legend className="sr">Common speeds</legend>
          {[25, 50, 100, 150, 200, 400].map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={Math.abs(percent - v) < 0.01}
              onClick={() => setPercent(v)}
            >
              {v}%
            </button>
          ))}
        </fieldset>
        <div className="field">
          <span>New length</span>
          <TimeField
            label="New length"
            rate={seq.rate}
            frame={Math.max(1, Math.round((natural * 100) / percent))}
            onChange={(f) =>
              setPercent(Math.min(MAX, Math.max(MIN, (natural * 100) / Math.max(1, f))))
            }
          />
        </div>
        <Check checked={reverse} onChange={setReverse}>
          Play backwards
        </Check>
        <Check checked={ripple} onChange={setRipple}>
          Move later clips to fit the new length
        </Check>
      </div>
    </Dialog>
  );
}

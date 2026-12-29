import { Willa } from "@willasuite/mascot";
import { Button, Dialog } from "@willasuite/ui";
import { useState } from "react";
import { RATES } from "../core/time";
import type { Rate } from "../core/types";
import { discardRecovery, newProject, openProject, relink } from "../state/document";
import { edit, set, useSequence, useStore } from "../state/store";
import { pause } from "../state/transport";
import { keyLabel, NumberField, Select } from "./controls";
import { ExportDialog } from "./ExportDialog";
import { SpeedDialog } from "./SpeedDialog";
import { HELP } from "./shortcuts";
import { zoomToFit } from "./timeline/view";

const close = () => set({ dialog: null });

/** Unsaved work found from last time. */
export interface Rescue {
  name: string;
  restore: () => Promise<void>;
}

export function Dialogs({ rescue, onRescued }: { rescue: Rescue | null; onRescued: () => void }) {
  const dialog = useStore((s) => s.dialog);
  switch (dialog) {
    case "welcome":
      return <Welcome rescue={rescue} onRescued={onRescued} />;
    case "sequence":
      return <SequenceDialog />;
    case "export":
      return <ExportDialog />;
    case "speed":
      return <SpeedDialog />;
    case "relink":
      return <Relink />;
    case "help":
      return <Help />;
    default:
      return null;
  }
}

const STARTS = [
  { name: "Match my footage", hint: "Takes the size and speed of your first video" },
  { name: "Wide", hint: "1920 × 1080", shape: { width: 1920, height: 1080 } },
  { name: "Tall", hint: "1080 × 1920", shape: { width: 1080, height: 1920 } },
  { name: "Square", hint: "1080 × 1080", shape: { width: 1080, height: 1080 } },
];

function Welcome({ rescue, onRescued }: { rescue: Rescue | null; onRescued: () => void }) {
  return (
    <Dialog open title="WillaCut" onClose={close}>
      <div className="welcome">
        <Willa variant="willacut" size={148} animated badge />
        <div className="starts">
          {rescue && (
            <div className="rescue">
              <button type="button" onClick={() => void rescue.restore().then(onRescued)}>
                <b>Restore unsaved work</b>
                <small>{rescue.name}, from last time</small>
              </button>
              <button
                type="button"
                className="link"
                onClick={() => void discardRecovery().then(onRescued)}
              >
                Discard
              </button>
            </div>
          )}
          {STARTS.map((s) => (
            <button key={s.name} type="button" onClick={() => void newProject(s.shape)}>
              <b>{s.name}</b>
              <small>{s.hint}</small>
            </button>
          ))}
          <button type="button" onClick={() => void openProject()}>
            <b>Open a project</b>
            <small>Continue a .willacut file</small>
          </button>
        </div>
      </div>
    </Dialog>
  );
}

const SIZES: [string, string][] = [
  ["1920x1080", "Full HD, 1920 × 1080"],
  ["3840x2160", "4K, 3840 × 2160"],
  ["2560x1440", "2560 × 1440"],
  ["1280x720", "HD, 1280 × 720"],
  ["1080x1920", "Vertical, 1080 × 1920"],
  ["1080x1080", "Square, 1080 × 1080"],
  ["1080x1350", "Portrait, 1080 × 1350"],
];

const even = (v: number) => Math.round(v / 2) * 2;

function SequenceDialog() {
  const seq = useSequence();
  const [name, setName] = useState(seq.name);
  const [width, setWidth] = useState(seq.width);
  const [height, setHeight] = useState(seq.height);
  const [rate, setRate] = useState(seq.rate.join("/"));
  const filled =
    [...seq.video, ...seq.audio].some((t) => t.clips.length) || seq.captions.length > 0;
  const size = `${width}x${height}`;
  const known = RATES.some((r) => r.rate.join("/") === rate);
  return (
    <Dialog
      open
      title="Sequence settings"
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => {
              pause();
              edit((_p, s) => {
                s.name = name.trim() || s.name;
                s.width = even(width);
                s.height = even(height);
                s.match = "nothing";
                if (!filled) s.rate = rate.split("/").map(Number) as Rate;
              });
              close();
              zoomToFit();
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
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="line">
          <span>Size</span>
          <Select
            label="Size"
            value={SIZES.some(([id]) => id === size) ? size : "custom"}
            options={[...SIZES, ["custom", "Custom"]]}
            onChange={(v) => {
              if (v === "custom") return;
              const [w, h] = v.split("x").map(Number);
              setWidth(w);
              setHeight(h);
            }}
          />
        </div>
        <div className="line">
          <span>Width and height</span>
          <span className="pair">
            <NumberField
              label="Width"
              value={width}
              min={16}
              max={8192}
              step={2}
              unit="px"
              onChange={(v) => setWidth(Math.round(v))}
            />
            <NumberField
              label="Height"
              value={height}
              min={16}
              max={8192}
              step={2}
              unit="px"
              onChange={(v) => setHeight(Math.round(v))}
            />
          </span>
        </div>
        <div className="line">
          <span>Frames per second</span>
          <Select
            label="Frames per second"
            value={rate}
            disabled={filled}
            options={[
              ...RATES.map((r): [string, string] => [r.rate.join("/"), r.label]),
              ...(known ? [] : [[rate, String(seq.rate[0] / seq.rate[1])] as [string, string]]),
            ]}
            onChange={setRate}
          />
        </div>
        {filled && (
          <p className="note">
            The frame rate can only change while the sequence is empty, because every cut is placed
            on its frames.
          </p>
        )}
      </div>
    </Dialog>
  );
}

function Relink() {
  const offline = useStore((s) => s.offline);
  const media = useStore((s) => s.project.media);
  const unreadable = useStore((s) => s.unreadable);
  const missing = media.filter((m) => offline.includes(m.id));
  return (
    <Dialog
      open
      title={missing.length ? "Find missing files" : "All files found"}
      onClose={close}
      footer={<Button onClick={close}>{missing.length ? "Later" : "Done"}</Button>}
    >
      {missing.length > 0 && (
        <>
          <p className="note">
            These files were moved or renamed, are on a drive that is not connected, or cannot be
            opened on this computer. Your edits are safe. Pick one file, or select several at once
            to match them by name.
          </p>
          <ul className="missing">
            {missing.map((m) => (
              <li key={m.id}>
                <span>
                  <b>{m.name}</b>
                  <small title={m.path ?? undefined}>{m.path ?? "Added in a browser"}</small>
                  {unreadable[m.id] && <small className="why">{unreadable[m.id]}</small>}
                </span>
                <Button onClick={() => void relink(m)}>Find</Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}

function Help() {
  return (
    <Dialog open title="Shortcuts" onClose={close}>
      <div className="help">
        {HELP.map((group) => (
          <section key={group.title}>
            <h3>{group.title}</h3>
            <dl>
              {group.keys.map(([keys, does]) => (
                <div key={keys}>
                  <dt>
                    {keyLabel(keys)
                      .split(" ")
                      .map((k) => (
                        <kbd key={k}>{k}</kbd>
                      ))}
                  </dt>
                  <dd>{does}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}

import "./effects.css";
import { laneValue, type Track, trackById } from "../../model/types";
import { clearLane, lanePoints, laneTargets, removePoint, setPoint } from "../../state/mix";
import { get, useStore } from "../../state/store";
import { TextField, ValueField } from "../mix/controls";
import {
  busesOf,
  ColorPicker,
  InputSelect,
  LaneSelect,
  OutputSelect,
  PanFader,
  Sends,
  TrackName,
  TrackSwitches,
  trackColor,
  VolumeFader,
} from "../mix/parts";
import { formatTime, parseTime } from "../time/format";
import { EffectRack } from "./EffectRack";

/** The settings of the selected track or the main output. */
export function TrackInspector() {
  const chosen = useStore((s) => s.track),
    track = useStore((s) => trackById(s.project, s.track)),
    buses = useStore((s) => busesOf(s.project).length > 0);
  if (chosen === "main")
    return (
      <section className="fx-inspect" aria-label="Main output">
        <h3 className="fx-title">Main output</h3>
        <EffectRack owner="main" />
      </section>
    );
  if (!track) return null;
  return (
    <section
      className="fx-inspect"
      aria-label={track.kind === "bus" ? "Bus" : "Track"}
      style={trackColor(track.color)}
    >
      <div className="fx-top">
        <TrackName track={track} />
        <TrackSwitches track={track} />
      </div>
      <ColorPicker track={track} />
      <div className="fx-level">
        <span>Volume</span>
        <VolumeFader track={track} direction="right" />
      </div>
      <div className="fx-level">
        <span>Pan</span>
        <PanFader track={track} />
      </div>
      {track.kind === "audio" && (
        <>
          <div className="fx-choice">
            <span aria-hidden="true">Records from</span>
            <InputSelect track={track} />
          </div>
          <div className="fx-choice">
            <span aria-hidden="true">Output</span>
            <OutputSelect track={track} />
          </div>
          {buses && (
            <section aria-label="Sends">
              <h3>Sends</h3>
              <Sends track={track} />
            </section>
          )}
        </>
      )}
      <EffectRack key={track.id} owner={track.id} />
      <Automation track={track} />
    </section>
  );
}

/** The points of the lane that the timeline shows, as a list that can be typed in. */
function Automation({ track }: { track: Track }) {
  const shown = useStore((s) => s.shownLanes[track.id]),
    project = useStore((s) => s.project),
    format = useStore((s) => s.timeFormat),
    lane = laneTargets(track).find((t) => t.target === shown),
    points = lane ? lanePoints(track, lane.target) : [];
  return (
    <section className="fx-lane" aria-label="Automation">
      <h3>Automation</h3>
      <LaneSelect track={track} />
      {lane && (
        <>
          {points.length > 0 && (
            <ul>
              {points.map((p, i) => (
                <li key={`${i}/${points.length}`}>
                  <TextField
                    className="mx-value"
                    label={`Time of point ${i + 1}`}
                    text={formatTime(p.at, project, format, true)}
                    onText={(text) => {
                      const at = parseTime(text, project, format);
                      if (at !== null)
                        setPoint(track.id, lane.target, { at, value: p.value }, p.at);
                    }}
                  />
                  <ValueField
                    spec={lane.spec}
                    label={`Value of point ${i + 1}`}
                    value={p.value}
                    onChange={(value) => setPoint(track.id, lane.target, { at: p.at, value }, p.at)}
                  />
                  <button
                    type="button"
                    className="mx-tiny"
                    aria-label={`Remove point ${i + 1}`}
                    title="Remove"
                    onClick={() => removePoint(track.id, lane.target, p.at)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="fx-buttons">
            <button
              type="button"
              className="w-button"
              onClick={() => {
                const at = get().mixCursor;
                setPoint(track.id, lane.target, {
                  at,
                  value: points.length ? laneValue(points, at) : lane.value,
                });
              }}
            >
              Add at cursor
            </button>
            {points.length > 0 && (
              <button
                type="button"
                className="w-button"
                onClick={() => clearLane(track.id, lane.target)}
              >
                Clear
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

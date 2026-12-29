import { type KeyboardEvent, memo, type PointerEvent, useRef } from "react";
import type { Track } from "../../model/types";
import { moveTrack } from "../../state/mix";
import { beginGesture, cancelGesture, endGesture, get, set, useStore } from "../../state/store";
import { LevelMeter } from "../meter/LevelMeter";
import { Popover } from "./controls";
import {
  ColorPicker,
  InputSelect,
  LaneSelect,
  nameOf,
  OutputSelect,
  PanFader,
  TrackName,
  TrackSwitches,
  trackColor,
  VolumeFader,
} from "./parts";
import { followPointer } from "./pointer";

/** The left end of a row: everything about the track that is needed while arranging. */
export const TrackHeader = memo(function TrackHeader({
  track,
  index,
  height,
}: {
  track: Track;
  index: number;
  height: number;
}) {
  const chosen = useStore((s) => s.track === track.id),
    // A drag that ends on the number must not also open the colors.
    dragged = useRef(false);
  const drag = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const start = e.clientY,
      from = index;
    dragged.current = false;
    followPointer(e, {
      move: (m) => {
        if (!dragged.current && Math.abs(m.clientY - start) < 5) return;
        dragged.current = true;
        beginGesture();
        moveTrack(track.id, from + Math.round((m.clientY - start) / get().trackHeight));
      },
      end: () => endGesture("Move track"),
      cancel: cancelGesture,
    });
  };
  const keys = (e: KeyboardEvent) => {
    const by = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    moveTrack(track.id, index + by);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: focus moving into the header selects it for the keyboard too.
    <div
      className="mx-head"
      data-chosen={chosen || undefined}
      style={{ ...trackColor(track.color), height }}
      onPointerDown={() => set({ track: track.id })}
      onFocus={() => {
        if (get().track !== track.id) set({ track: track.id });
      }}
    >
      <div
        className="mx-grip-box"
        onClickCapture={(e) => {
          if (dragged.current) e.stopPropagation();
          dragged.current = false;
        }}
      >
        <Popover
          className="mx-grip"
          label={`${nameOf(track)}: drag or use the up and down keys to move, click for colors`}
          button={index + 1}
          onPointerDown={drag}
          onKeyDown={keys}
        >
          {() => <ColorPicker track={track} />}
        </Popover>
      </div>
      <div className="mx-head-main">
        <div className="mx-head-row">
          <TrackName track={track} />
          <TrackSwitches track={track} />
        </div>
        {height >= 60 && (
          <div className="mx-head-row mx-head-levels">
            <VolumeFader track={track} direction="right" />
            <PanFader track={track} />
          </div>
        )}
        {height >= 84 && (
          <div className="mx-head-row mx-head-routes">
            {track.kind === "audio" && <InputSelect track={track} />}
            <OutputSelect track={track} />
            <LaneSelect track={track} />
          </div>
        )}
      </div>
      <LevelMeter id={track.id} />
    </div>
  );
});

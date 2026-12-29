import "./mix.css";
import { useCallback, useEffect, useRef } from "react";
import { clamp } from "../../model/types";
import { addBus, addTrack } from "../../state/mix";
import { get, set, useStore } from "../../state/store";
import { record } from "../../state/transport";
import { Playhead } from "../time/Playhead";
import { Ruler } from "../time/Ruler";
import { Icon } from "./icons";
import { Lanes, type OnDropFiles } from "./Lanes";
import { Overview } from "./Overview";
import { TrackHeader } from "./TrackHeader";

const HEIGHTS = [44, 60, 88, 120, 168, 232];
const resizeRows = (by: number) => {
  const now = HEIGHTS.findLastIndex((h) => h <= get().trackHeight);
  set({ trackHeight: HEIGHTS[clamp(now + by, 0, HEIGHTS.length - 1)] });
};

/** Tracks from top to bottom, time from left to right. Fills its parent. */
export function TimelineView({ onDropFiles }: { onDropFiles?: OnDropFiles }) {
  const tracks = useStore((s) => s.project.tracks),
    height = useStore((s) => s.trackHeight),
    chosen = useStore((s) => s.track),
    empty = useStore(
      (s) => s.transport !== "recording" && s.project.tracks.every((t) => !t.clips.length),
    ),
    scroller = useRef<HTMLDivElement>(null),
    top = useRef({ current: 0, redraw: () => {} }),
    onScroll = useCallback(() => {
      top.current.current = scroller.current?.scrollTop ?? 0;
      top.current.redraw();
    }, []);
  // The selected track stays in view when it is chosen with the keyboard or somewhere else.
  const row = tracks.findIndex((t) => t.id === chosen);
  useEffect(() => {
    const el = scroller.current;
    if (!el || row < 0) return;
    const y = row * height;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + height > el.scrollTop + el.clientHeight)
      el.scrollTop = y + height - el.clientHeight;
  }, [row, height]);
  return (
    <section className="mx-timeline" aria-label="Timeline">
      <div className="mx-corner">
        <button type="button" className="mx-tool" onClick={() => addTrack()}>
          <Icon name="plus" /> Track
        </button>
        <button type="button" className="mx-tool" onClick={addBus}>
          <Icon name="bus" /> Bus
        </button>
        <span />
        <button
          type="button"
          className="mx-tool"
          aria-label="Shorter tracks"
          title="Shorter tracks"
          disabled={height <= HEIGHTS[0]}
          onClick={() => resizeRows(-1)}
        >
          <Icon name="shorter" />
        </button>
        <button
          type="button"
          className="mx-tool"
          aria-label="Taller tracks"
          title="Taller tracks"
          disabled={height >= HEIGHTS[HEIGHTS.length - 1]}
          onClick={() => resizeRows(1)}
        >
          <Icon name="taller" />
        </button>
      </div>
      <Ruler where="mix" height={42} />
      <div className="mx-rows" ref={scroller} onScroll={onScroll}>
        <div className="mx-heads">
          {tracks.map((t, i) => (
            <TrackHeader key={t.id} track={t} index={i} height={height} />
          ))}
        </div>
        <div className="mx-stage">
          <Lanes top={top.current} onDropFiles={onDropFiles} />
          <Playhead where="mix" />
          {empty && (
            <div className="mx-empty">
              <h2>{tracks.length ? "Nothing here yet" : "No tracks yet"}</h2>
              <p>Drop audio files here, or record something new.</p>
              <button type="button" className="w-button" onClick={() => void record()}>
                <i className="mx-dot" /> Record
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="mx-foot" />
      <Overview />
    </section>
  );
}

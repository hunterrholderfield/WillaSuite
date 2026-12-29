import { IconButton } from "@willasuite/ui";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { clamp } from "../../model/types";
import { useStore } from "../../state/store";
import { bandGain, cropAudio, fadeAudio, healBand, silenceAudio } from "../../state/wave";
import { setPreview, usePreview } from "./preview";
import { hertz } from "./Spectrum";

const LOWEST = -48;
const HIGHEST = 24;
/** The angle of the knob's pointer. 0 dB is straight up although there is more room below it. */
const turn = (db: number) => (db < 0 ? (db / -LOWEST) * 135 : (db / HIGHEST) * 135);

/** What people most often do with a selection, right where it is. */
export function QuickBar() {
  const sel = useStore((s) => s.waveSel),
    band = useStore((s) => s.band),
    zoom = useStore((s) => s.waveZoom),
    width = useStore((s) => s.axisWidth),
    busy = useStore((s) => !!s.busy),
    bar = useRef<HTMLDivElement>(null),
    [size, setSize] = useState(0),
    a = Math.max(0, (sel.from - zoom.from) / zoom.per),
    b = Math.min(width, (sel.to - zoom.from) / zoom.per),
    shown = sel.to > sel.from && b >= 0 && a <= width && !busy;
  // The buttons, and so the width, depend on these.
  useLayoutEffect(() => setSize(bar.current?.offsetWidth ?? 0), [shown, band]);
  if (!shown) return null;
  return (
    <div
      ref={bar}
      className="wv-bar"
      role="toolbar"
      aria-label="Change the selection"
      style={{
        left: clamp((a + b - size) / 2, 8, Math.max(8, width - size - 8)),
        visibility: size ? "visible" : "hidden",
      }}
    >
      {band && (
        <span className="wv-band">
          {hertz(band.low)} to {hertz(band.high)}
        </span>
      )}
      <Knob />
      {band ? (
        <>
          <Action label="Lower these frequencies by 12 dB" onClick={() => void bandGain(-12)}>
            <path d="M4 7h4l3 9h2l3-9h4M12 3v6m-2.5-2.5L12 9l2.5-2.5" />
          </Action>
          <Action label="Heal: fill with the sound around it" onClick={() => void healBand()}>
            <rect x="2.5" y="8" width="19" height="8" rx="4" transform="rotate(-45 12 12)" />
            <path d="M12 10.4v3.2M10.4 12h3.2" />
          </Action>
        </>
      ) : (
        <>
          <Action label="Fade in" onClick={() => fadeAudio("in", "smooth")}>
            <path d="M3 18C11 18 12 6 21 6v12Z" />
          </Action>
          <Action label="Fade out" onClick={() => fadeAudio("out", "smooth")}>
            <path d="M21 18C13 18 12 6 3 6v12Z" />
          </Action>
          <Action label="Keep only the selection" onClick={cropAudio}>
            <path d="M8 4H5v16h3M16 4h3v16h-3M9 12h1.5L12 9l1.5 6 1-3h.5" />
          </Action>
          <Action label="Silence the selection" onClick={silenceAudio}>
            <path d="M3 12h3M18 12h3M9 12h6" />
            <path d="M6 7v10M18 7v10" opacity=".4" />
          </Action>
        </>
      )}
    </div>
  );
}

function Action({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <IconButton label={label} onClick={onClick}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {children}
      </svg>
    </IconButton>
  );
}

/** Drag up or down, or use the arrow keys and Enter. The change is previewed until it is let go. */
function Knob() {
  const db = usePreview((s) => s.db) ?? 0,
    text = `${db > 0 ? "+" : ""}${db.toFixed(1)} dB`;
  useEffect(() => () => setPreview(null), []);
  const change = (to: number) => setPreview(clamp(Math.round(to * 10) / 10, LOWEST, HIGHEST));
  const apply = () => {
    const chosen = usePreview.getState().db;
    setPreview(null);
    if (chosen) void bandGain(chosen);
  };
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget,
      stop = new AbortController(),
      on = { signal: stop.signal };
    let { clientX: x, clientY: y } = e,
      value = db;
    el.setPointerCapture(e.pointerId);
    el.addEventListener(
      "pointermove",
      (m: globalThis.PointerEvent) => {
        // Up and right both turn it up. Shift is for small steps.
        value = clamp(
          value + (m.clientX - x + y - m.clientY) * (m.shiftKey ? 0.02 : 0.15),
          LOWEST,
          HIGHEST,
        );
        ({ clientX: x, clientY: y } = m);
        change(value);
      },
      on,
    );
    el.addEventListener(
      "pointerup",
      () => {
        stop.abort();
        apply();
      },
      on,
    );
    el.addEventListener(
      "pointercancel",
      () => {
        stop.abort();
        setPreview(null);
      },
      on,
    );
  };
  const keys = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 1;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") change(db + step);
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") change(db - step);
    else if (e.key === "Enter") apply();
    else if (e.key === "Escape" && db) setPreview(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div
      className="wv-knob"
      role="slider"
      tabIndex={0}
      aria-label="Volume of the selection. Enter applies it."
      aria-valuemin={LOWEST}
      aria-valuemax={HIGHEST}
      aria-valuenow={db}
      aria-valuetext={text}
      title="Drag up or down to change the volume"
      onPointerDown={drag}
      onKeyDown={keys}
    >
      <svg viewBox="0 0 28 28" aria-hidden="true">
        <circle cx="14" cy="14" r="9.5" />
        <path d="M14 5v6" transform={`rotate(${turn(db)} 14 14)`} />
      </svg>
      <span>{text}</span>
    </div>
  );
}

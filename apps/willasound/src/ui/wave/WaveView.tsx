import "./wave.css";
import { Button, IconButton } from "@willasuite/ui";
import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from "react";
import { clamp, dbToGain, soundById } from "../../model/types";
import { get, set, useStore } from "../../state/store";
import { useCanvas } from "../time/canvas";
import { Playhead } from "../time/Playhead";
import { Ruler } from "../time/Ruler";
import { arrowKeys, dragSelection, edgeAt, setSelection } from "../time/select";
import { setZoom, useAxisWheel, zoomAt, zoomOf, zoomToFit } from "../time/zoom";
import { drawWave, laneBox, levelMarks } from "./draw";
import { onEnergy } from "./energy";
import { Overview } from "./Overview";
import { usePreview } from "./preview";
import { QuickBar } from "./QuickBar";
import { Spectrum, SpectrumScale } from "./Spectrum";

/** Survives switching views, so coming back does not lose the place. */
let fitted: string | null = null;
let share = 0.5;

export function WaveView() {
  const sound = useStore((s) => soundById(s.project, s.open));
  if (sound) return <Editor key={sound.id} id={sound.id} />;
  return (
    <section className="wv-empty" aria-label="Sound editor">
      <h2>No sound is open</h2>
      <p>Double-click a clip on the timeline to edit its sound here, or import a file.</p>
      <Button onClick={() => set({ view: "timeline" })}>Go to the timeline</Button>
    </section>
  );
}

const useSound = () => useStore((s) => soundById(s.project, s.open));
/** How strongly the waveform can be magnified. */
const TALLEST = 128;
const magnify = (factor: number) =>
  set({ waveGain: clamp(Number((get().waveGain * factor).toFixed(3)), 1, TALLEST) });

function Editor({ id }: { id: string }) {
  const spectrum = useStore((s) => s.spectrum),
    length = useSound()?.length ?? 0,
    axis = useRef<HTMLDivElement>(null),
    [split, setSplit] = useState(share),
    [dragging, setDragging] = useState(false);
  useEffect(() => {
    const el = axis.current;
    if (!el) return;
    const measure = () => {
      if (!el.clientWidth) return;
      set({ axisWidth: el.clientWidth });
      if (fitted !== id) {
        fitted = id;
        zoomToFit("wave");
      } else setZoom("wave", zoomOf("wave"));
    };
    measure();
    const size = new ResizeObserver(measure);
    size.observe(el);
    return () => size.disconnect();
  }, [id]);
  // A sound that got shorter can leave the view past its end.
  useEffect(() => setZoom("wave", zoomOf("wave")), [length]);
  const resize = (value: number) => {
    share = clamp(value, 0.15, 0.85);
    setSplit(share);
  };
  return (
    <section
      className="wv"
      aria-label="Sound editor"
      data-spectrum={spectrum || undefined}
      style={{ "--wave": `${1 - split}fr`, "--spectrum": `${split}fr` } as CSSProperties}
    >
      <Overview />
      <IconButton
        className="wv-corner"
        label="Show the whole sound"
        onClick={() => zoomToFit("wave")}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 5v14M20 5v14M8 12h8M10.5 9 7.5 12l3 3M13.5 9l3 3-3 3" />
        </svg>
      </IconButton>
      <Ruler where="wave" height={28} />
      <div className="wv-heights">
        <button
          type="button"
          aria-label="Show the waveform smaller"
          title="Show the waveform smaller"
          onClick={() => magnify(1 / 1.5)}
        >
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2 6h8" />
          </svg>
        </button>
        <button
          type="button"
          aria-label="Show the waveform taller"
          title="Show the waveform taller"
          onClick={() => magnify(1.5)}
        >
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2 6h8M6 2v8" />
          </svg>
        </button>
      </div>
      <Wave onDrag={setDragging} axis={axis} />
      <LevelScale />
      {spectrum && (
        <>
          <Divider value={split} onChange={resize} />
          <Spectrum onDrag={setDragging} />
          <SpectrumScale />
        </>
      )}
      <div className="wv-over">
        <Playhead where="wave" />
        {!dragging && <QuickBar />}
      </div>
    </section>
  );
}

/** Which channel a press selects: near the outer edge of a stereo sound only the closest one. */
const channelsAt = (y: number, height: number): [boolean, boolean] => {
  const zone = Math.min(28, height * 0.12);
  return [y <= height - zone, y >= zone];
};

function Wave({
  onDrag,
  axis,
}: {
  onDrag: (dragging: boolean) => void;
  axis: React.RefObject<HTMLDivElement | null>;
}) {
  const sound = useSound();
  useAxisWheel(axis, "wave");
  const { ref, redraw } = useCanvas(
    (ctx, width, height, dpr) => {
      const s = get(),
        open = soundById(s.project, s.open),
        { db } = usePreview.getState();
      if (!open) return;
      const { from, to } = s.waveSel,
        range = to > from ? { from, to } : { from: 0, to: open.length },
        preview = db === null || s.band ? null : { ...range, gain: dbToGain(db) };
      drawWave(ctx, s, open, preview, width, height, dpr);
    },
    (s, old) =>
      s.waveZoom !== old.waveZoom ||
      s.waveGain !== old.waveGain ||
      s.waveChannels !== old.waveChannels ||
      s.project.sounds !== old.project.sounds,
  );
  useEffect(() => {
    const stops = [onEnergy(redraw), usePreview.subscribe(redraw)];
    return () => {
      for (const stop of stops) stop();
    };
  }, [redraw]);
  if (!sound) return null;
  const stereo = sound.channels === 2;
  const press = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const box = e.currentTarget.getBoundingClientRect(),
      x = e.clientX - box.left;
    if (stereo && !e.shiftKey && !edgeAt("wave", x))
      set({ waveChannels: channelsAt(e.clientY - box.top, box.height) });
    // Selecting in the waveform is about time, so it takes in all frequencies again.
    if (!e.shiftKey && !edgeAt("wave", x)) set({ band: null });
    dragSelection("wave", e, { move: () => onDrag(true), end: () => onDrag(false) });
  };
  const hover = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect(),
      [left, right] = channelsAt(e.clientY - box.top, box.height);
    e.currentTarget.style.cursor = edgeAt("wave", e.clientX - box.left)
      ? "ew-resize"
      : stereo && !right
        ? "n-resize"
        : stereo && !left
          ? "s-resize"
          : "text";
  };
  return (
    <div className="wv-wave" id="wv-wave">
      <div
        ref={axis}
        className="wv-surface"
        role="application"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys work here
        tabIndex={0}
        aria-label={`Waveform of ${sound.name}. Left and right arrows move the cursor, with Shift they select. Up and down arrows zoom.`}
        onPointerDown={press}
        onPointerMove={hover}
        onDoubleClick={() => {
          const { from, per } = get().waveZoom,
            to = Math.min(sound.length, Math.round(from + per * get().axisWidth));
          setSelection("wave", { from: Math.round(from), to });
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || arrowKeys("wave", e)) return;
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          const { from, per } = get().waveZoom,
            at = (get().waveCursor - from) / per,
            inside = at >= 0 && at <= get().axisWidth;
          zoomAt("wave", e.key === "ArrowUp" ? 1.4 : 1 / 1.4, inside ? at : undefined);
        }}
      >
        <canvas ref={ref} />
        <Selected />
      </div>
      {stereo && <ChannelTags />}
    </div>
  );
}

function Selected() {
  const sel = useStore((s) => s.waveSel),
    zoom = useStore((s) => s.waveZoom),
    width = useStore((s) => s.axisWidth),
    [left, right] = useStore((s) => s.waveChannels),
    stereo = useSound()?.channels === 2,
    a = Math.max(-4, (sel.from - zoom.from) / zoom.per),
    b = Math.min(width + 4, (sel.to - zoom.from) / zoom.per);
  if (sel.to <= sel.from || b < 0 || a > width) return null;
  const single = stereo && left !== right;
  return (
    <div
      className="wv-selected"
      style={{
        left: a,
        width: Math.max(1, b - a),
        top: single && right ? "50%" : 0,
        bottom: single && left ? "50%" : 0,
      }}
    />
  );
}

function ChannelTags() {
  const on = useStore((s) => s.waveChannels);
  return (["Left", "Right"] as const).map((name, c) => {
    const only = on[c] && !on[1 - c];
    return (
      <button
        key={name}
        type="button"
        className="wv-channel"
        style={{ top: `calc(${c * 50}% + 6px)` }}
        aria-pressed={on[c]}
        title={only ? "Edit both channels" : `Edit only the ${name.toLowerCase()} channel`}
        aria-label={only ? "Edit both channels" : `Edit only the ${name.toLowerCase()} channel`}
        onClick={() => set({ waveChannels: only ? [true, true] : [c === 0, c === 1] })}
      >
        {name[0]}
      </button>
    );
  });
}

/** Levels beside the waveform. The wheel magnifies it, a double-click shows it at normal height again. */
function LevelScale() {
  const box = useRef<HTMLDivElement>(null),
    gain = useStore((s) => s.waveGain),
    channels = useSound()?.channels ?? 1,
    [height, setHeight] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const size = new ResizeObserver(() => setHeight(el.clientHeight));
    size.observe(el);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      magnify(Math.exp(-clamp(e.deltaY, -240, 240) * 0.002));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      size.disconnect();
      el.removeEventListener("wheel", wheel);
    };
  }, []);
  return (
    <div
      ref={box}
      className="wv-scale"
      aria-hidden="true"
      title="Turn the wheel to make the waveform taller, double-click for normal height"
      onDoubleClick={() => set({ waveGain: 1 })}
    >
      {Array.from({ length: channels }, (_, c) => {
        const { mid, half } = laneBox(c, channels, height);
        return levelMarks(half, gain).flatMap(({ db, y }) =>
          [-1, 1].map((side) => (
            <span key={`${c}${db}${side}`} style={{ top: mid + side * y }}>
              {db === 0 ? "0 dB" : db}
            </span>
          )),
        );
      })}
    </div>
  );
}

function Divider({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const drag = (e: PointerEvent<HTMLHRElement>) => {
    const el = e.currentTarget,
      above = el.parentElement?.querySelector(".wv-wave")?.getBoundingClientRect(),
      below = el.parentElement?.querySelector(".wv-spectrum")?.getBoundingClientRect();
    if (e.button !== 0 || !above || !below) return;
    const move = (m: globalThis.PointerEvent) =>
      onChange((below.bottom - m.clientY) / (below.bottom - above.top));
    el.setPointerCapture(e.pointerId);
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", () => el.removeEventListener("pointermove", move), {
      once: true,
    });
  };
  return (
    <hr
      className="wv-divider"
      tabIndex={0}
      aria-label="Height of the spectrum"
      aria-orientation="horizontal"
      aria-valuemin={15}
      aria-valuemax={85}
      aria-valuenow={Math.round(value * 100)}
      onPointerDown={drag}
      onDoubleClick={() => onChange(0.5)}
      onKeyDown={(e) => {
        const by = e.key === "ArrowUp" ? 0.05 : e.key === "ArrowDown" ? -0.05 : 0;
        if (!by) return;
        e.preventDefault();
        onChange(value + by);
      }}
    />
  );
}

import { type PointerEvent as RPointerEvent, useEffect, useRef, useState } from "react";
import { cutTargets, splitAtPlayhead } from "../../state/actions";
import { get, useStore } from "../../state/store";
import { scrub } from "./interact";
import { revealPlayhead, setView, useView } from "./view";

/** One half of the scissors. The other half is its mirror image. The pivot is at 0,0. */
const BLADE = "M-1.3-1.2 1.5-1 2 .6 0 12.6C-.9 8.6-1.4 3.6-1.3-1.2z";
const ARM = "M.2 0C.4-2.4 1.4-3.6 2.6-4.6";

const cutting = () => {
  const ids = cutTargets();
  return ids.length ? { frame: get().frame, ids } : null;
};

/**
 * The playhead, with a small pair of scissors where it meets the ruler. It moves by itself, without
 * React, so that playing does not redraw anything else.
 */
export function Playhead() {
  const ref = useRef<HTMLDivElement>(null);
  const [armed, setArmed] = useState(false);
  const [snips, setSnips] = useState(0);
  /** Whether there is anything to cut here. */
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let wait = 0;
    const move = () => {
      const { frame, zoom, scrollX } = get();
      const x = Math.round(frame * zoom - scrollX);
      if (!ref.current) return;
      ref.current.style.translate = `${x}px 0`;
      ref.current.hidden = x < -12 || x > useView.getState().width + 12;
    };
    const look = () => {
      wait = 0;
      setReady(cutTargets().length > 0);
    };
    move();
    look();
    const stop = useStore.subscribe((s, b) => {
      if (s.frame !== b.frame) revealPlayhead();
      if (s.frame !== b.frame || s.zoom !== b.zoom || s.scrollX !== b.scrollX) move();
      // Looking for something to cut a few times a second is enough, also while playing.
      if (s.frame !== b.frame || s.project !== b.project || s.selection !== b.selection)
        wait ||= window.setTimeout(look, 120);
    });
    const resized = useView.subscribe((v, b) => {
      if (v.width !== b.width) move();
    });
    return () => {
      clearTimeout(wait);
      stop();
      resized();
    };
  }, []);

  // The line through the clips follows while the pointer rests on the scissors.
  useEffect(() => {
    if (!armed) return;
    const show = () => setView({ cutting: cutting() });
    show();
    const stop = useStore.subscribe((s, b) => {
      if (s.frame !== b.frame || s.project !== b.project || s.selection !== b.selection) show();
    });
    return () => {
      stop();
      setView({ cutting: null });
    };
  }, [armed]);

  const snip = () => {
    splitAtPlayhead();
    setSnips((n) => n + 1);
  };
  const press = (e: RPointerEvent) => {
    if (e.button !== 0) return;
    const { clientX } = e;
    // The scissors sit on the playhead, so dragging them still moves it.
    const move = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - clientX) < 4) return;
      done();
      setArmed(false);
      scrub(e);
    };
    const up = (ev: PointerEvent) => {
      done();
      if (ref.current?.contains(ev.target as Node)) snip();
    };
    const done = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", done);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", done);
  };

  return (
    <div className="tl-playhead" ref={ref}>
      <i />
      <button
        type="button"
        className={ready ? "" : "idle"}
        aria-label="Cut at the playhead"
        title={ready ? "Cut here" : "Nothing to cut here"}
        onPointerEnter={() => setArmed(true)}
        onPointerLeave={() => setArmed(false)}
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && setArmed(true)}
        onBlur={() => setArmed(false)}
        onPointerDown={press}
        // Pointer presses are handled above. This one comes from the keyboard.
        onClick={(e) => e.detail === 0 && snip()}
      >
        <svg key={snips} viewBox="-11 -13 22 27" aria-hidden="true" data-snip={snips > 0}>
          <rect className="plate" x="-10" y="-12.5" width="20" height="12" rx="4" />
          {[1, -1].map((side) => (
            <g key={side} className={side > 0 ? "half" : "half other"}>
              <path className="blade" d={BLADE} transform={side < 0 ? "scale(-1 1)" : undefined} />
              <g transform={side < 0 ? "scale(-1 1)" : undefined}>
                <path className="arm" d={ARM} />
                <ellipse className="ring" cx="4.4" cy="-7.6" rx="2.7" ry="3.5" />
              </g>
            </g>
          ))}
          <circle className="pin" r="0.9" />
        </svg>
      </button>
    </div>
  );
}

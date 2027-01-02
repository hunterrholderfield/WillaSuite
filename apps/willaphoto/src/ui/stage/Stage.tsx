import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Engine, type Options } from "../../engine/engine";
import type { Source } from "../../engine/source";
import { host, words } from "../../host";
import type { Size } from "../../model/geometry";
import type { Edits, Photo } from "../../model/types";
import { PREVIEW, sourceOf } from "../../state/darkroom";
import type { Look } from "../../state/store";
import { drag } from "./drag";
import { panBy, type Space, spaceOf, viewOf, zoomAt } from "./space";

export interface StageProps {
  photo: Photo;
  edits: Edits;
  look: Look;
  onLook: (look: Look) => void;
  /** Shows the whole photo, so that the crop can move over it. */
  cropping?: boolean;
  margin?: number;
  options?: Options;
  /** Another version, on the left of this share of the width. */
  versus?: { edits: Edits; at: number } | null;
  /** Called after drawing, once things calm down. */
  onDrawn?: (engine: Engine) => void;
  /** Tools on top of the photo. They get every click. */
  children?: (space: Space, engine: Engine | null) => ReactNode;
}

const keyOf = (p: Photo) => `${p.path}|${p.modified}`;

export function Stage(props: StageProps) {
  const { photo, edits, look, onLook, cropping = false, margin = 22, options, versus } = props,
    frame = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    engine = useRef<Engine | null>(null),
    [area, setArea] = useState<Size>({ w: 0, h: 0 }),
    [ratio, setRatio] = useState(window.devicePixelRatio || 1),
    [loaded, setLoaded] = useState<{ key: string; source: Source } | null>(null),
    [broken, setBroken] = useState<string | null>(null),
    [unread, setTrouble] = useState<string | null>(null),
    trouble = broken ?? unread,
    [panning, setPanning] = useState(false),
    [round, setRound] = useState(0),
    key = keyOf(photo),
    here = loaded?.key === key ? loaded.source : null,
    size = here
      ? { w: here.fullWidth, h: here.fullHeight }
      : { w: photo.width || 3, h: photo.height || 2 },
    space = spaceOf(size, edits, area, look, ratio, cropping, margin);

  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => {
        setArea({ w: el.clientWidth, h: el.clientHeight });
        setRatio(window.devicePixelRatio || 1);
      },
      watch = new ResizeObserver(measure);
    watch.observe(el);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const farewell = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    // A canvas keeps its graphics context for life, so an engine can only go away with it.
    clearTimeout(farewell.current);
    try {
      if (engine.current?.canvas !== el) engine.current = new Engine(el);
    } catch (e) {
      setBroken(words(e));
      return;
    }
    // The system can take the graphics card away, for example after sleep.
    const lost = () => {
      engine.current = null;
      setLoaded(null);
      setRound((n) => n + 1);
    };
    el.addEventListener("webglcontextlost", lost);
    return () => {
      el.removeEventListener("webglcontextlost", lost);
      const old = engine.current;
      farewell.current = setTimeout(() => {
        old?.free();
        if (engine.current === old) engine.current = null;
      });
    };
  }, [round]);

  const load = useCallback(
    (edge: number, alive: () => boolean) =>
      sourceOf(photo, edge).then((source) => {
        if (!alive() || !engine.current) return;
        engine.current.load(source);
        setTrouble(null);
        setLoaded({ key: keyOf(photo), source });
      }),
    [photo],
  );

  useEffect(() => {
    let alive = true;
    setTrouble(null);
    load(PREVIEW, () => alive).catch((e) => alive && setTrouble(words(e)));
    return () => {
      alive = false;
    };
  }, [key, round]);

  // Seen up close, the small copy is not sharp enough.
  const most = engine.current ? engine.current.maxEdge : 0,
    full = Math.max(size.w, size.h),
    needed = here ? Math.min(full * Math.min(1, space.zoom * ratio), most) : 0,
    more = !!here && needed > Math.max(here.width, here.height) * 1.08;
  useEffect(() => {
    if (!more) return;
    let alive = true;
    const timer = setTimeout(() => load(full > most ? most : 0, () => alive).catch(() => {}), 120);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [more, key]);

  const latest = useRef(props);
  latest.current = props;
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!here || !el || !area.w) return;
    const view = viewOf(space, ratio),
      draw = requestAnimationFrame(() => {
        const e = engine.current;
        if (!e || e.source !== here) return;
        if (el.width !== view.w) el.width = view.w;
        if (el.height !== view.h) el.height = view.h;
        if (versus) {
          const at = Math.round(view.w * versus.at);
          if (at > 0) e.show(versus.edits, view, { until: at });
          if (at < view.w) e.show(edits, view, { ...options, from: at });
        } else e.show(edits, view, options);
      }),
      calm = setTimeout(() => {
        const e = engine.current;
        if (e && e.source === here) latest.current.onDrawn?.(e);
      }, 90);
    return () => {
      cancelAnimationFrame(draw);
      clearTimeout(calm);
    };
  });

  // React listens to the wheel passively, which would also scroll the page.
  const now = useRef({ space, area, ratio, onLook, look });
  now.current = { space, area, ratio, onLook, look };
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const { space, area, ratio, onLook } = now.current,
        r = el.getBoundingClientRect(),
        lines = e.deltaMode ? 30 : 1,
        by = Math.exp(
          -Math.max(-120, Math.min(120, e.deltaY * lines)) * (e.ctrlKey ? 0.01 : 0.003),
        );
      onLook(
        zoomAt(space, area, ratio, space.zoom * ratio * by, e.clientX - r.left, e.clientY - r.top),
      );
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  // Holding the space bar moves the photo instead of using a tool.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
        if (e.code !== "Space" || (e.target as HTMLElement).closest?.("input,textarea,button"))
          return;
        e.preventDefault();
        setPanning(e.type === "keydown");
      },
      stop = () => setPanning(false);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      window.removeEventListener("blur", stop);
    };
  }, []);

  const tools = props.children?.(space, here ? engine.current : null),
    zoomed = space.zoom > space.fit * 1.001,
    { box } = space;
  return (
    <div
      ref={frame}
      className={`stage ${panning ? "is-panning" : ""} ${zoomed ? "is-zoomed" : ""}`}
      data-testid="stage"
      onPointerDown={(e) => {
        const tool = !!tools && !panning;
        if (e.button === 1 || (e.button === 0 && !tool)) {
          e.preventDefault();
          const start = { space, area };
          const r = e.currentTarget.getBoundingClientRect(),
            x = e.clientX - r.left,
            y = e.clientY - r.top,
            left = e.button === 0;
          drag(e, {
            move: (dx, dy) => {
              if (start.space.zoom > start.space.fit * 1.001)
                onLook(panBy(start.space, start.area, ratio, dx, dy));
            },
            end: (moved) => {
              if (moved || !left || panning) return;
              onLook(zoomed ? { zoom: 0, x: 0.5, y: 0.5 } : zoomAt(space, area, ratio, 1, x, y));
            },
          });
        }
      }}
    >
      {!here && !trouble && (
        <img
          className="stage-wait"
          src={host.thumb(photo)}
          alt=""
          draggable={false}
          style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
        />
      )}
      <canvas
        key={round}
        ref={canvas}
        style={{
          left: box.x,
          top: box.y,
          width: box.w,
          height: box.h,
          visibility: here && !trouble ? "visible" : "hidden",
        }}
      />
      {trouble ? (
        <p className="stage-trouble" role="alert">
          {trouble}
        </p>
      ) : (
        tools && <div className="stage-tools">{tools}</div>
      )}
    </div>
  );
}

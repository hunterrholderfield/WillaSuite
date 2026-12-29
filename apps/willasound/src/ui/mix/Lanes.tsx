import { type DragEvent, type KeyboardEvent, type PointerEvent, useEffect, useRef } from "react";
import { type Clip, clamp, type Id, trackById } from "../../model/types";
import {
  copyInPlace,
  deleteClips,
  deleteRange,
  moveClips,
  nudge,
  placeSound,
  removePoint,
  setClip,
  setPoint,
  settleClips,
  slipClip,
  trimClip,
} from "../../state/mix";
import {
  beginGesture,
  cancelGesture,
  endGesture,
  get,
  type State,
  set,
  useStore,
} from "../../state/store";
import { seek } from "../../state/transport";
import { useCanvas } from "../time/canvas";
import { formatTime } from "../time/format";
import { gridStep } from "../time/ruler";
import { arrowKeys, dragSelection, positionAt, setSelection } from "../time/select";
import { snapTo } from "../time/snap";
import { pan, reveal, useAxisWheel } from "../time/zoom";
import { drawTimeline, type Overlay } from "./draw";
import {
  atOf,
  type ClipZone,
  clipBox,
  clipsWithin,
  type Hit,
  hitTest,
  type LaneView,
  type Scene,
  waveBox,
  xOf,
} from "./geometry";
import { formatDb, formatValue, quantize } from "./levels";
import { followPointer } from "./pointer";

/** Set by whoever starts dragging a sound from a list. The value is the sound's id. */
export const SOUND_TYPE = "application/x-willasound-sound";
export type OnDropFiles = (files: File[], trackId: Id | null, at: number) => void;

const CURSORS: Record<ClipZone, string> = {
  body: "grab",
  start: "ew-resize",
  end: "ew-resize",
  fadeIn: "pointer",
  fadeOut: "pointer",
  gain: "ns-resize",
};
const cursorFor = (h: Hit) =>
  h.kind === "clip"
    ? CURSORS[h.zone]
    : h.kind === "point"
      ? "move"
      : h.kind === "lane"
        ? "copy"
        : "";
const findClip = (id: Id): { clip: Clip; row: number } | null => {
  const { tracks } = get().project;
  for (let row = 0; row < tracks.length; row++) {
    const clip = tracks[row].clips.find((c) => c.id === id);
    if (clip) return { clip, row };
  }
  return null;
};

/** The clips of all tracks, on one canvas as large as what is visible. `top` is how far the rows are scrolled. */
export function Lanes({
  top,
  onDropFiles,
}: {
  top: { current: number; redraw: () => void };
  onDropFiles?: OnDropFiles;
}) {
  const overlay = useRef<Overlay>({ hover: null, box: null, drop: null, badge: null }),
    /** The clip that Shift-click extends from. */
    anchor = useRef<Id | null>(null),
    addedAt = useRef(0),
    status = useStore(describe),
    recording = useStore((s) => s.transport === "recording");
  const scene = (): Scene => {
    const s = get(),
      el = ref.current;
    return {
      project: s.project,
      mixZoom: s.mixZoom,
      trackHeight: s.trackHeight,
      shownLanes: s.shownLanes,
      clips: s.clips,
      track: s.track,
      mixSel: s.mixSel,
      timeFormat: s.timeFormat,
      top: top.current,
      width: el?.clientWidth ?? 0,
      height: el?.clientHeight ?? 0,
    };
  };
  const { ref, redraw } = useCanvas(
    (ctx, _w, _h, dpr) => drawTimeline(ctx, scene(), overlay.current, dpr),
    changed,
  );
  useAxisWheel(ref, "mix");
  useEffect(() => {
    top.redraw = redraw;
    const el = ref.current;
    if (!el) return;
    const size = new ResizeObserver(() => {
      if (el.clientWidth) set({ axisWidth: el.clientWidth });
    });
    size.observe(el);
    return () => size.disconnect();
  }, [top, redraw, ref]);
  useEffect(() => {
    if (!recording) return;
    let frame = 0;
    const tick = () => {
      redraw();
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [recording, redraw]);

  const show = (patch: Partial<Overlay>) => {
    overlay.current = { ...overlay.current, ...patch };
    redraw();
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /**
   * Follows the pointer until it is released. `move` runs once the pointer has really moved, and again
   * while the view scrolls because the pointer is past its side. Escape takes everything back.
   */
  const follow = (
    e: PointerEvent<HTMLElement>,
    on: {
      begin?: () => void;
      move: (at: { x: number; y: number }, m: globalThis.PointerEvent) => void;
      end?: () => void;
      click?: () => void;
      /** The undo step. Without one, the drag does not change the session. */
      label?: string;
    },
  ) => {
    const start = local(e),
      before = { clips: get().clips, mixSel: get().mixSel };
    let last: globalThis.PointerEvent | null = null,
      moving = false,
      frame = 0;
    const done = () => {
      cancelAnimationFrame(frame);
      show({ box: null, badge: null });
    };
    const step = () => {
      if (!last) return;
      // Undo during a drag takes the drag back, and the pointer has nothing left to move.
      if (on.label && !get().gesture) {
        release();
        done();
      } else on.move(local(last), last);
    };
    const scroll = () => {
      frame = requestAnimationFrame(scroll);
      const x = last ? local(last).x : 0,
        out = x < 0 ? x : Math.max(0, x - get().axisWidth);
      if (!out) return;
      pan("mix", clamp(out / 4, -40, 40));
      step();
    };
    const release = followPointer(e, {
      move: (m) => {
        const p = local(m);
        if (!moving && Math.hypot(p.x - start.x, p.y - start.y) < 3) return;
        last = m;
        if (!moving) {
          moving = true;
          if (on.label) beginGesture();
          on.begin?.();
          frame = requestAnimationFrame(scroll);
        }
        step();
      },
      end: () => {
        if (moving) {
          on.end?.();
          if (on.label) endGesture(on.label);
        } else on.click?.();
        done();
      },
      cancel: () => {
        if (moving && on.label) cancelGesture();
        if (moving) set(before);
        done();
      },
    });
  };

  const snap = (at: number, skip: Id[], free: boolean) =>
    free ? Math.round(at) : snapTo(get().project, at, get().mixZoom.per, [], skip);
  const time = (samples: number) => formatTime(samples, get().project, get().timeFormat, true);

  const dragBody = (e: PointerEvent<HTMLElement>, hit: Extract<Hit, { kind: "clip" }>) => {
    const { clip, row } = hit,
      toggling = e.ctrlKey || e.metaKey,
      was = get().clips.includes(clip.id),
      at0 = atOf(scene(), local(e).x),
      row0 = Math.floor((local(e).y + top.current) / get().trackHeight),
      copying = e.altKey && !e.shiftKey,
      slipping = e.altKey && e.shiftKey;
    if (e.shiftKey && !e.altKey) {
      const from = anchor.current ? findClip(anchor.current) : null;
      if (from) {
        const rows: [number, number] = [Math.min(from.row, row), Math.max(from.row, row)],
          ends = [from.clip, clip].flatMap((c) => [c.start, c.start + c.length]),
          all = clipsWithin(scene(), rows, Math.min(...ends), Math.max(...ends));
        set({ clips: [...new Set([...get().clips, ...all.map((c) => c.id)])] });
      } else set({ clips: [...new Set([...get().clips, clip.id])] });
    } else {
      anchor.current = clip.id;
      if (!was) set({ clips: toggling ? [...get().clips, clip.id] : [clip.id] });
    }
    let ids = get().clips,
      held = clip.id;
    follow(e, {
      label: copying ? "Copy clips" : slipping ? "Slip clip" : "Move clips",
      begin: () => {
        if (!copying) return;
        // The copies come back in the order of the tracks, like the originals.
        const order = get().project.tracks.flatMap((t) =>
          t.clips.filter((c) => ids.includes(c.id)).map((c) => c.id),
        );
        ids = copyInPlace(ids);
        held = ids[order.indexOf(clip.id)];
      },
      move: ({ x, y }, m) => {
        const now = findClip(held);
        if (!now) return;
        const by = atOf(scene(), x) - at0;
        if (slipping) {
          // The offset goes down as the sound inside moves right.
          return slipClip(held, now.clip.offset - (clip.offset - by));
        }
        const wish = clip.start + by,
          free = m.altKey && !copying,
          a = snap(wish, ids, free),
          b = snap(wish + clip.length, ids, free) - clip.length,
          // Either end can catch. The one that moves the clip least wins, unless it did not catch at all.
          offA = Math.abs(a - Math.round(wish)),
          offB = Math.abs(b - Math.round(wish)),
          to = offB && (!offA || offB < offA) ? b : a;
        moveClips(
          ids,
          to - now.clip.start,
          row + Math.floor((y + top.current) / get().trackHeight) - row0 - now.row,
        );
        const moved = findClip(held);
        if (moved) show({ badge: { x, y, text: time(moved.clip.start) } });
      },
      end: () => {
        if (!slipping) settleClips(ids);
        const moved = findClip(held);
        if (moved) set({ track: get().project.tracks[moved.row].id });
      },
      click: () => {
        if (toggling && was) set({ clips: get().clips.filter((c) => c !== clip.id) });
        else if (!toggling && !e.shiftKey) {
          set({ clips: [clip.id] });
          if (get().transport === "stopped") {
            const to = Math.max(0, Math.round(at0));
            setSelection("mix", { from: to, to });
            seek(to);
          }
        }
      },
    });
  };

  const dragZone = (e: PointerEvent<HTMLElement>, hit: Extract<Hit, { kind: "clip" }>) => {
    const { clip, zone, row } = hit;
    anchor.current = clip.id;
    if (!get().clips.includes(clip.id)) set({ clips: [clip.id] });
    const only = [clip.id];
    if (zone === "start" || zone === "end")
      follow(e, {
        label: "Trim clip",
        move: ({ x, y }, m) => {
          trimClip(clip.id, zone, snap(atOf(scene(), x), only, m.altKey));
          const c = findClip(clip.id)?.clip;
          if (c)
            show({ badge: { x, y, text: time(zone === "start" ? c.start : c.start + c.length) } });
        },
        end: () => settleClips(only),
      });
    else if (zone === "gain") {
      let gain = clip.gain,
        last = local(e).y;
      const per = 36 / waveBox(clipBox(scene(), row, clip)).h;
      follow(e, {
        label: "Change clip volume",
        move: ({ x, y }, m) => {
          gain = clamp(gain + (last - y) * per * (m.shiftKey ? 0.1 : 1), -48, 24);
          last = y;
          const to = Math.round(gain * 10) / 10;
          setClip({ gain: to }, only);
          show({ badge: { x, y, text: `${formatDb(to)} dB` } });
        },
      });
    } else if (zone !== "body")
      follow(e, {
        label: "Change fade",
        move: ({ x, y }) => {
          const at = atOf(scene(), x),
            length = Math.max(
              0,
              zone === "fadeIn" ? at - clip.start : clip.start + clip.length - at,
            );
          setClip({ [zone]: { ...clip[zone], length } }, only);
          const c = findClip(clip.id)?.clip;
          if (c)
            show({
              badge: { x, y, text: `Fade ${(c[zone].length / get().project.rate).toFixed(2)} s` },
            });
        },
      });
  };

  const dragPoint = (e: PointerEvent<HTMLElement>, track: Id, lane: LaneView, at: number) => {
    const others = lane.points.filter((p) => p.at !== at),
      low = Math.max(0, ...others.filter((p) => p.at < at).map((p) => p.at + 1)),
      high = Math.min(Infinity, ...others.filter((p) => p.at > at).map((p) => p.at - 1));
    let was = at;
    follow(e, {
      label: "Move automation point",
      move: ({ x, y }, m) => {
        // Shift keeps the time and only changes the value.
        const to = m.shiftKey ? at : clamp(snap(atOf(scene(), x), [], m.altKey), low, high),
          value = quantize(lane.spec, lane.valueAt(y));
        setPoint(track, lane.target, { at: to, value }, was);
        was = to;
        show({ badge: { x, y, text: formatValue(lane.spec, value) } });
      },
    });
  };

  const drawBox = (e: PointerEvent<HTMLElement>) => {
    const start = local(e),
      at0 = atOf(scene(), start.x),
      y0 = start.y + top.current,
      kept = get().clips;
    follow(e, {
      move: ({ x, y }) => {
        const s = scene(),
          x0 = xOf(s, at0),
          h = get().trackHeight,
          ys = [y0, y + top.current].sort((a, b) => a - b),
          ats = [at0, atOf(s, x)].sort((a, b) => a - b),
          found = clipsWithin(s, [Math.floor(ys[0] / h), Math.floor(ys[1] / h)], ats[0], ats[1]);
        set({ clips: [...new Set([...kept, ...found.map((c) => c.id)])] });
        show({
          box: {
            x: Math.min(x0, x),
            y: ys[0] - top.current,
            w: Math.abs(x - x0),
            h: ys[1] - ys[0],
          },
        });
      },
    });
  };

  const press = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const p = local(e),
      hit = hitTest(scene(), p.x, p.y);
    if (hit.track) set({ track: hit.track.id });
    if (hit.kind === "point") dragPoint(e, hit.track.id, hit.lane, hit.point.at);
    else if (hit.kind === "lane") {
      const at = Math.max(0, Math.round(atOf(scene(), p.x)));
      addedAt.current = performance.now();
      setPoint(hit.track.id, hit.lane.target, {
        at,
        value: quantize(hit.lane.spec, hit.lane.valueAt(p.y)),
      });
      dragPoint(e, hit.track.id, hit.lane, at);
    } else if (hit.kind === "clip")
      hit.zone === "body" || e.ctrlKey || e.metaKey || e.shiftKey
        ? dragBody(e, hit)
        : dragZone(e, hit);
    else if (e.ctrlKey || e.metaKey || e.shiftKey) drawBox(e);
    else {
      set({ clips: [] });
      dragSelection("mix", e);
    }
  };
  const hover = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.buttons) return;
    const p = local(e),
      hit = hitTest(scene(), p.x, p.y),
      id = hit.kind === "clip" ? hit.clip.id : null;
    e.currentTarget.style.cursor = cursorFor(hit);
    if (id !== overlay.current.hover) show({ hover: id });
  };
  const open = (e: { clientX: number; clientY: number }) => {
    const p = local(e),
      hit = hitTest(scene(), p.x, p.y);
    if (hit.kind === "clip") set({ open: hit.clip.sound, view: "wave" });
    // The second press of a double-click lands on the point that the first one made.
    else if (hit.kind === "point" && performance.now() - addedAt.current > 600)
      removePoint(hit.track.id, hit.lane.target, hit.point.at);
  };

  const keys = (e: KeyboardEvent<HTMLCanvasElement>) => {
    const s = get(),
      row = s.project.tracks.findIndex((t) => t.id === s.track),
      vertical = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0,
      sideways = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (e.altKey && (vertical || sideways)) {
      if (!s.clips.length) return;
      if (vertical) {
        beginGesture();
        moveClips(s.clips, 0, vertical);
        settleClips(s.clips);
        endGesture("Move clips");
      } else
        nudge(
          sideways *
            (e.shiftKey
              ? Math.max(1, s.mixZoom.per)
              : gridStep(s.project, s.timeFormat, s.mixZoom.per)),
        );
    } else if (vertical) {
      const next = s.project.tracks[clamp(row + vertical, 0, s.project.tracks.length - 1)];
      if (next) set({ track: next.id });
    } else if (e.key === "PageUp" || e.key === "PageDown") {
      const row = [...(trackById(s.project, s.track)?.clips ?? [])].sort(
          (a, b) => a.start - b.start,
        ),
        now = row.findIndex((c) => s.clips.includes(c.id)),
        to =
          e.key === "PageDown"
            ? now < 0
              ? row.find((c) => c.start >= s.mixCursor)
              : row[now + 1]
            : now < 0
              ? row.findLast((c) => c.start < s.mixCursor)
              : row[now - 1];
      if (to) {
        set({ clips: e.shiftKey ? [...new Set([...s.clips, to.id])] : [to.id] });
        if (s.transport === "stopped") seek(to.start);
        reveal("mix", to.start);
      }
    } else if (e.key === "Enter") {
      const here = trackById(s.project, s.track)?.clips.findLast(
        (c) => c.start <= s.mixCursor && c.start + c.length > s.mixCursor,
      );
      if (!here) return;
      if (e.shiftKey) set({ clips: [...new Set([...s.clips, here.id])] });
      else if (s.clips.length === 1 && s.clips[0] === here.id)
        set({ open: here.sound, view: "wave" });
      else set({ clips: [here.id] });
    } else if ((e.key === "Delete" || e.key === "Backspace") && !e.ctrlKey && !e.metaKey) {
      if (s.clips.length) deleteClips(e.shiftKey);
      else if (s.mixSel.to > s.mixSel.from) deleteRange(e.shiftKey);
      else return;
    } else if (e.key === "Escape") {
      set({ clips: [] });
      setSelection("mix", { from: s.mixCursor, to: s.mixCursor });
    } else if (!arrowKeys("mix", e)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const dropAt = (e: DragEvent) => {
    const types = e.dataTransfer.types;
    if (!types.includes("Files") && !types.includes(SOUND_TYPE)) return null;
    const p = local(e),
      s = scene(),
      row = Math.floor((p.y + s.top) / s.trackHeight),
      track = s.project.tracks[row];
    return {
      row: track?.kind === "audio" ? row : s.project.tracks.length,
      track: track?.kind === "audio" ? track.id : null,
      at: positionAt("mix", p.x, e.altKey),
    };
  };
  return (
    <>
      {/* biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: it handles its own keys, like an application. */}
      <canvas
        ref={ref}
        id="mix-lanes"
        className="mx-canvas"
        role="application"
        tabIndex={0}
        aria-label="Clips on the timeline"
        aria-describedby="mix-lanes-help mix-lanes-status"
        onPointerDown={press}
        onPointerMove={hover}
        onPointerLeave={() => overlay.current.hover && show({ hover: null })}
        onDoubleClick={open}
        onKeyDown={keys}
        onDragOver={(e) => {
          const to = dropAt(e);
          if (!to) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          show({ drop: to });
        }}
        onDragLeave={() => show({ drop: null })}
        onDrop={(e) => {
          const to = dropAt(e);
          show({ drop: null });
          if (!to) return;
          e.preventDefault();
          const sound = e.dataTransfer.getData(SOUND_TYPE);
          if (sound) placeSound(sound, to.track, to.at);
          else if (e.dataTransfer.files.length)
            onDropFiles?.([...e.dataTransfer.files], to.track, to.at);
        }}
      />
      <p id="mix-lanes-help" className="mx-hidden">
        Up and down choose a track, left and right move the cursor, Page Up and Page Down go from
        clip to clip, Enter selects the clip at the cursor and opens it when pressed again. Hold Alt
        with the arrow keys to move clips.
      </p>
      <p id="mix-lanes-status" className="mx-hidden" aria-live="polite">
        {status}
      </p>
    </>
  );
}

const changed = (s: State, old: State) =>
  s.project !== old.project ||
  s.mixZoom !== old.mixZoom ||
  s.trackHeight !== old.trackHeight ||
  s.shownLanes !== old.shownLanes ||
  s.clips !== old.clips ||
  s.track !== old.track ||
  s.mixSel !== old.mixSel ||
  s.timeFormat !== old.timeFormat;

/** What a screen reader says about the selection. */
const describe = (s: State): string => {
  if (s.gesture) return "";
  if (s.clips.length > 1) return `${s.clips.length} clips selected`;
  for (const t of s.project.tracks)
    for (const c of t.clips)
      if (c.id === s.clips[0])
        return `${c.name} on ${t.name}, starts at ${formatTime(c.start, s.project, s.timeFormat, true)}`;
  return trackById(s.project, s.track)?.name ?? "";
};

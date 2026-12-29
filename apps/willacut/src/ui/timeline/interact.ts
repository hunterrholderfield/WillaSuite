import type { PointerEvent as RPointerEvent } from "react";
import {
  animatedOf,
  handles,
  locate,
  locateAll,
  moveClips,
  roll,
  slide,
  slip,
  tracksOf,
  trimEdge,
  withLinks,
} from "../../core/edit";
import { clipEnd, sourceSpan, timecode, transitionSpan } from "../../core/time";
import type { Clip, Rate } from "../../core/types";
import {
  cutsOf,
  cutTargets,
  moveTransition,
  patchTransition,
  selectClips,
  selectTransition,
  splitClips,
} from "../../state/actions";
import { activeSequence, edit, endGesture, get, set, setFrame, type Tool } from "../../state/store";
import { clipsBetween } from "./draw";
import { laneAt } from "./drop";
import { type Hit, hitTest, lineOf, lineValue, rowAt, trackIn } from "./hit";
import { commit, present, type Recipe } from "./preview";
import { autoscroll, lane } from "./scroll";
import { NOTHING, scrollTo, setView, snapped, snapTargets, view } from "./view";

const sequence = () => activeSequence(get().project);

/** Timecode without leading zeros: "12:05", "-1:04:00". */
export const short = (rate: Rate, frames: number) =>
  timecode(rate, frames).replace(/^(-?)(?:00:){1,2}0?/, "$1");
const signed = (rate: Rate, frames: number) => (frames < 0 ? "" : "+") + short(rate, frames);

interface Follow {
  move: (e: PointerEvent, dx: number, dy: number) => void;
  /** Runs once the pointer is released, unless the drag was cancelled. */
  up: (moved: boolean, e: PointerEvent) => void;
  cancel?: () => void;
  /** Scrolls when held near an edge. `dx` and `dy` include the distance scrolled. */
  scroll?: boolean;
}

/** Follows a pointer until it is released. Escape cancels. */
export function follow(start: RPointerEvent | PointerEvent, on: Follow) {
  const { clientX, clientY, pointerId } = start;
  const from = { x: get().scrollX, y: lane.box?.scrollTop ?? 0 };
  let moved = false;
  let last: PointerEvent | null = null;
  let frame = 0;
  const step = () => {
    frame = 0;
    if (!last) return;
    const dx = last.clientX - clientX + (on.scroll ? get().scrollX - from.x : 0);
    const dy = last.clientY - clientY + (on.scroll ? (lane.box?.scrollTop ?? 0) - from.y : 0);
    on.move(last, dx, dy);
    if (on.scroll) autoscroll(last.clientX, last.clientY, step);
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    if (!moved && Math.hypot(e.clientX - clientX, e.clientY - clientY) < 3) return;
    moved = true;
    last = e;
    frame ||= requestAnimationFrame(step);
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    autoscroll(null);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("keyup", key, true);
  };
  const up = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    if (moved) {
      last = e;
      step();
    }
    stop();
    on.up(moved, e);
    endGesture();
  };
  const cancel = () => {
    stop();
    if (moved) on.cancel?.();
    setView(NOTHING);
    endGesture();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (e.type === "keydown") cancel();
    } else if (moved && last && ["Control", "Meta", "Alt"].includes(e.key)) {
      // Pressing a modifier changes what the drag does without waiting for the next move.
      const down = e.type === "keydown";
      if (e.key === "Alt") e.preventDefault();
      last = new PointerEvent("pointermove", {
        clientX: last.clientX,
        clientY: last.clientY,
        pointerId,
        ctrlKey: e.key === "Alt" ? last.ctrlKey : down,
        altKey: e.key === "Alt" ? down : last.altKey,
        shiftKey: last.shiftKey,
      });
      step();
    }
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
  window.addEventListener("keyup", key, true);
}

const frames = (px: number) => px / get().zoom;
const undoLive = (before: ReturnType<typeof get>) =>
  set({ project: before.project, past: before.past, future: before.future });

export function hitAt(e: { clientX: number; clientY: number }): Hit {
  const at = lane.point(e.clientX, e.clientY);
  return hitTest(sequence(), view().layout, at.x, at.y);
}
const frameAt = (e: { clientX: number }) =>
  Math.max(0, Math.round((get().scrollX + lane.point(e.clientX, 0).x) / get().zoom));

/** The frame a click with the cut tool would cut at, pulled to the playhead and to other cuts. */
function cutFrame(e: { clientX: number }) {
  const { d, at } = snapped(snapTargets(sequence()), [frameAt(e)], 0);
  return at ?? frameAt(e) + d;
}
function cutAt(e: PointerEvent | RPointerEvent) {
  const hit = hitAt(e);
  const frame = cutFrame(e);
  if (e.shiftKey) return { frame, ids: cutTargets(frame, true) };
  if (hit.on !== "clip") return null;
  const seq = sequence();
  const group = get().linked ? withLinks(seq, [hit.id]) : [hit.id];
  const ids = locateAll(seq, group)
    .filter((x) => !x.track.locked && x.clip.start < frame && clipEnd(x.clip) > frame)
    .map((x) => x.clip.id);
  return { frame, ids };
}

/** Follows the pointer when no button is down: cursor, handles and the cut line. */
export function hover(e: PointerEvent | RPointerEvent | null) {
  const v = view();
  const cut = e && get().tool === "cut" ? cutAt(e) : null;
  const hit = e && !cut ? hitAt(e) : null;
  const same =
    hit === v.hover ||
    (hit?.on === v.hover?.on &&
      (hit as { id?: string } | null)?.id === (v.hover as { id?: string } | null)?.id &&
      (hit as { part?: string } | null)?.part === (v.hover as { part?: string } | null)?.part);
  if (!same) setView({ hover: hit });
  if (cut?.frame !== v.cutting?.frame || cut?.ids.join() !== v.cutting?.ids.join())
    setView({ cutting: cut });
}

const locked = (id: string | null) => tracksOf(sequence()).find((t) => t.id === id)?.locked;

export function cursorFor(tool: Tool, hit: Hit | null): string {
  if (tool === "hand") return "grab";
  if (tool === "cut") return "crosshair";
  if (!hit || hit.on === "empty") return "default";
  if (locked(hit.trackId)) return "not-allowed";
  if (hit.on === "transition") return hit.part === "body" ? "default" : "ew-resize";
  if (hit.part === "line") return "ns-resize";
  if (hit.part === "key") return "pointer";
  if (hit.part === "fadeIn" || hit.part === "fadeOut") return "ew-resize";
  if (tool === "slip" || tool === "slide") return "ew-resize";
  if (hit.part === "start") return tool === "roll" ? "col-resize" : "w-resize";
  if (hit.part === "end") return tool === "roll" ? "col-resize" : "e-resize";
  return "default";
}

export function press(e: RPointerEvent) {
  if (e.button === 1 || get().tool === "hand") {
    e.preventDefault();
    return pan(e);
  }
  if (e.button !== 0) return;
  const { tool } = get();
  if (tool === "cut") {
    const cut = cutAt(e);
    if (cut) splitClips(cut.ids, cut.frame);
    setView({ cutting: null });
    return;
  }
  const hit = hitAt(e);
  if (hit.on === "empty") return marquee(e);
  if (hit.on === "transition") return dragTransition(e, hit);
  if (locked(hit.trackId)) return selectClips([hit.id], e.shiftKey);
  if (tool === "slip" || tool === "slide") return dragSlip(e, hit.id, tool);
  if (hit.part === "start" || hit.part === "end") return dragEdge(e, hit.id, hit.part, tool);
  if (hit.part === "fadeIn" || hit.part === "fadeOut") return dragFade(e, hit.id, hit.part);
  if (hit.part === "key") return dragKeys(e, hit.id, hit.keys ?? []);
  if (hit.part === "line") return dragLine(e, hit.id);
  dragClips(e, hit.id);
}

export function pan(e: RPointerEvent) {
  const from = get().scrollX;
  const top = lane.box?.scrollTop ?? 0;
  document.documentElement.classList.add("panning");
  const stop = () => document.documentElement.classList.remove("panning");
  follow(e, {
    move: (_e, dx, dy) => {
      scrollTo(from - dx);
      if (lane.box) lane.box.scrollTop = top - dy;
    },
    up: stop,
    cancel: stop,
  });
}

function marquee(e: RPointerEvent) {
  const before = e.shiftKey ? get().selection : [];
  if (!e.shiftKey) set({ selection: [], transition: null, keys: [] });
  const at = lane.point(e.clientX, e.clientY);
  const x0 = at.x + get().scrollX;
  const y0 = at.y;
  follow(e, {
    scroll: true,
    move: (_e, dx, dy) => {
      const [x1, y1] = [x0 + dx, y0 + dy];
      const seq = sequence();
      const [from, to] = [frames(Math.min(x0, x1)), frames(Math.max(x0, x1))];
      const [top, bottom] = [Math.min(y0, y1), Math.max(y0, y1)];
      const hit = view().layout.rows.flatMap((row) => {
        const track = trackIn(seq, row);
        if (!track || track.locked || row.top > bottom || row.top + row.height < top) return [];
        return clipsBetween(track, from, to).map((c) => c.id);
      });
      const now = get().selection;
      const next = [...new Set([...before, ...(get().linked ? withLinks(seq, hit) : hit)])];
      if (next.length !== now.length || next.some((id, i) => id !== now[i]))
        set({ selection: next });
      setView({ marquee: { x0, y0, x1, y1 } });
    },
    up: () => setView(NOTHING),
    cancel: () => set({ selection: before }),
  });
}

/** Selects a pressed clip, unless it is part of a selection that may be about to move. */
function pressClip(e: RPointerEvent, id: string): boolean {
  const was = get().selection.includes(id);
  if (e.shiftKey) selectClips([id], true);
  else if (!was) selectClips([id]);
  return was;
}

function dragClips(e: RPointerEvent, id: string) {
  const was = pressClip(e, id);
  const ids = get().selection;
  if (!ids.includes(id)) return;
  const seq = sequence();
  const moving = locateAll(seq, ids).filter((x) => !x.track.locked);
  const grabbed = locate(seq, id)!;
  const { kind } = grabbed.track;
  const index = seq[kind].indexOf(grabbed.track);
  const start = Math.min(...moving.map((x) => x.clip.start));
  const end = Math.max(...moving.map((x) => clipEnd(x.clip)));
  const points = [...new Set([start, end, grabbed.clip.start, clipEnd(grabbed.clip)])];
  const others = snapTargets(seq, ids);
  const all = snapTargets(seq);
  let recipe: Recipe | null = null;
  follow(e, {
    scroll: true,
    move: (ev, dx) => {
      const copy = ev.altKey;
      const mode = ev.ctrlKey || ev.metaKey ? "insert" : "overwrite";
      const { d, at } = snapped(copy ? all : others, points, Math.round(frames(dx)));
      const by = Math.max(-start, d);
      const to = laneAt(lane.point(ev.clientX, ev.clientY).y);
      const lanes = to.kind === kind ? to.index - index : 0;
      const move = { by, [kind]: lanes, mode, copy } as const;
      recipe = (p, s) => {
        const landed = moveClips(p, s, ids, move);
        // A locked track in the way: the clips stay on their own tracks.
        return landed.length || !lanes ? landed : moveClips(p, s, ids, { ...move, [kind]: 0 });
      };
      present(recipe, {
        snapAt: at,
        tip: {
          x: ev.clientX,
          y: ev.clientY,
          text: signed(seq.rate, by),
          detail: [copy && "Copy", mode === "insert" && "Insert"].filter(Boolean).join(", "),
        },
      });
    },
    up: (moved) => {
      if (moved && recipe) {
        const landed = commit(recipe);
        set({ selection: landed, transition: null, keys: [] });
      } else if (was && !e.shiftKey) selectClips([id]);
    },
  });
}

function dragEdge(e: RPointerEvent, id: string, edge: "start" | "end", tool: Tool) {
  if (!get().selection.includes(id)) selectClips([id], e.shiftKey);
  const seq = sequence();
  const at = locate(seq, id)!;
  const { linked } = get();
  const from = edge === "start" ? at.clip.start : clipEnd(at.clip);
  const other = at.track.clips.find((c) =>
    edge === "start" ? clipEnd(c) === from : c.start === from,
  );
  const rolling = tool === "roll" && other;
  const ripple = tool === "ripple";
  const group = linked ? withLinks(seq, [id]) : [id];
  const targets = snapTargets(seq, other ? [...group, ...withLinks(seq, [other.id])] : group);
  let recipe: Recipe | null = null;
  follow(e, {
    scroll: true,
    move: (ev, dx) => {
      const { d, at: snap } = snapped(targets, [from], Math.round(frames(dx)));
      let by = 0;
      recipe = (p, s) => {
        if (rolling) {
          const [left, right] = edge === "start" ? [other.id, id] : [id, other.id];
          by = roll(p, s, left, right, d, linked);
        } else by = trimEdge(p, s, id, edge, d, { ripple, linked });
        return [];
      };
      const after = present(recipe);
      const clip = locate(after, id)?.clip;
      setView({
        snapAt: by === d ? snap : null,
        tip: {
          x: ev.clientX,
          y: ev.clientY,
          text: signed(seq.rate, by),
          detail: `${short(seq.rate, clip?.length ?? 0)} long${by === d ? "" : `, ${why(at.clip, edge, d)}`}`,
        },
      });
    },
    up: (moved) => {
      if (moved && recipe) commit(recipe);
    },
  });
}

/** Why an edge would not go any further. */
function why(clip: Clip, edge: "start" | "end", d: number): string {
  const { head, tail } = handles(get().project, sequence(), clip);
  if (edge === "start" && d < 0 && -d > head) return "start of file";
  if (edge === "end" && d > tail) return clip.reverse ? "start of file" : "end of file";
  return "no room";
}

function dragSlip(e: RPointerEvent, id: string, tool: "slip" | "slide") {
  if (!get().selection.includes(id)) selectClips([id], e.shiftKey);
  const seq = sequence();
  const ids = get().selection.includes(id) ? get().selection : [id];
  const clip = locate(seq, id)!.clip;
  const targets = snapTargets(seq, ids);
  let recipe: Recipe | null = null;
  follow(e, {
    scroll: tool === "slide",
    move: (ev, dx) => {
      let by = 0;
      // Dragging the picture to the right brings in what came before it.
      const wanted = Math.round(frames(dx));
      const { d, at } =
        tool === "slide"
          ? snapped(targets, [clip.start, clipEnd(clip)], wanted)
          : { d: clip.reverse ? wanted : -wanted, at: null };
      recipe = (p, s) => {
        by = (tool === "slide" ? slide : slip)(p, s, ids, d);
        return [];
      };
      const after = present(recipe);
      const now = locate(after, id)!.clip;
      const [low, high] = sourceSpan(after, now).map((s) =>
        short(seq.rate, (s * seq.rate[0]) / seq.rate[1]),
      );
      setView({
        snapAt: by === d ? at : null,
        tip: {
          x: ev.clientX,
          y: ev.clientY,
          text: signed(seq.rate, by),
          detail: tool === "slip" ? `file ${low} to ${high}` : undefined,
        },
      });
    },
    up: (moved) => {
      if (moved && recipe) commit(recipe);
    },
  });
}

function dragFade(e: RPointerEvent, id: string, side: "fadeIn" | "fadeOut") {
  const seq = sequence();
  if (!get().selection.includes(id)) selectClips([id]);
  const { clip } = locate(seq, id)!;
  const from = clip[side];
  const other = side === "fadeIn" ? clip.fadeOut : clip.fadeIn;
  let recipe: Recipe | null = null;
  follow(e, {
    move: (ev, dx) => {
      const d = Math.round(frames(side === "fadeIn" ? dx : -dx));
      const length = Math.max(0, Math.min(clip.length - other, from + d));
      recipe = (_p, s) => {
        const c = locate(s, id)?.clip;
        if (c) c[side] = length;
        return [];
      };
      present(recipe, {
        tip: {
          x: ev.clientX,
          y: ev.clientY,
          text: short(seq.rate, length),
          detail: side === "fadeIn" ? "fade in" : "fade out",
        },
      });
    },
    up: (moved) => {
      if (moved && recipe) commit(recipe);
    },
  });
}

/** Level changes go straight into the document, so that they can be heard and seen while dragging. */
function dragLine(e: RPointerEvent, id: string) {
  const before = get();
  const seq = sequence();
  if (!before.selection.includes(id)) selectClips([id], e.shiftKey);
  const at = locate(seq, id)!;
  const row = view().layout.rows.find((r) => r.id === at.track.id)!;
  const audio = at.track.kind === "audio";
  const grab = lineValue(row, lane.point(e.clientX, e.clientY).y);
  const [low, high] = audio ? [-60, 12] : [0, 100];
  const line = lineOf(at.track, at.clip);
  const limit = (v: number) => Math.max(low, Math.min(high, Math.round(v * 10) / 10));
  follow(e, {
    move: (ev) => {
      const y = lane.point(ev.clientX, ev.clientY).y;
      let d = lineValue(row, y) - grab;
      if (!line.keys.length && Math.abs(line.value + d - (audio ? 0 : 100)) < (audio ? 0.6 : 2))
        d = (audio ? 0 : 100) - line.value;
      edit((_p, s) => {
        const now = locate(s, id);
        if (!now) return;
        const a = lineOf(now.track, now.clip);
        if (a.keys.length)
          a.keys.forEach((k, i) => {
            k.v = limit(line.keys[i].v + d);
          });
        else a.value = limit(line.value + d);
      }, "level");
      const value = limit((line.keys[0]?.v ?? line.value) + d);
      const text = !audio ? `${Math.round(value)}%` : value <= -60 ? "Silent" : `${value} dB`;
      setView({
        tip: {
          x: ev.clientX,
          y: ev.clientY,
          text: line.keys.length ? `${d > 0 ? "+" : ""}${Math.round(d * 10) / 10}` : text,
          detail: line.keys.length ? "all keyframes" : audio ? "volume" : "opacity",
        },
      });
    },
    up: () => setView(NOTHING),
    cancel: () => undoLive(before),
  });
}

function dragKeys(e: RPointerEvent, id: string, keyIds: string[]) {
  const before = get();
  const seq = sequence();
  const at = locate(seq, id)!;
  const row = view().layout.rows.find((r) => r.id === at.track.id)!;
  const picked = new Set(e.shiftKey ? [...before.keys, ...keyIds] : keyIds);
  set({ keys: [...picked] });
  const numbers = animatedOf(at.clip).filter((a) => a.keys.some((k) => picked.has(k.id)));
  const line = lineOf(at.track, at.clip);
  const pressed = numbers.flatMap((a) => a.keys).find((k) => k.id === keyIds[0])!;
  const onLine = line.keys.includes(pressed) && keyIds.length === 1;
  // Keyframes stay between their neighbors, so the order never changes.
  let low = -Infinity;
  let high = Infinity;
  for (const { keys } of numbers)
    keys.forEach((k, i) => {
      if (!picked.has(k.id)) return;
      const [prev, next] = [keys[i - 1], keys[i + 1]];
      if (prev && !picked.has(prev.id)) low = Math.max(low, prev.t + 1 - k.t);
      if (next && !picked.has(next.id)) high = Math.min(high, next.t - 1 - k.t);
      low = Math.max(low, Math.min(0, -k.t));
      high = Math.min(high, Math.max(0, at.clip.length - 1 - k.t));
    });
  follow(e, {
    move: (ev, dx, dy) => {
      const d = Math.max(low, Math.min(high, Math.round(frames(dx))));
      const v =
        onLine && Math.abs(dy) > 3
          ? lineValue(row, lane.point(ev.clientX, ev.clientY).y)
          : pressed.v;
      edit((_p, s) => {
        const clip = locate(s, id)?.clip;
        if (!clip) return;
        const now = animatedOf(clip);
        animatedOf(at.clip).forEach((a, n) => {
          a.keys.forEach((k, i) => {
            if (!picked.has(k.id)) return;
            now[n].keys[i].t = k.t + d;
            if (onLine && k.id === pressed.id) now[n].keys[i].v = v;
          });
        });
      }, "keys");
      setView({
        tip: {
          x: ev.clientX,
          y: ev.clientY,
          text: signed(seq.rate, d),
          detail: onLine ? (at.track.kind === "audio" ? `${v} dB` : `${v}%`) : undefined,
        },
      });
    },
    up: (moved) => {
      setView(NOTHING);
      if (!moved) setFrame(at.clip.start + pressed.t);
    },
    cancel: () => undoLive(before),
  });
}

function dragTransition(e: RPointerEvent, hit: Extract<Hit, { on: "transition" }>) {
  selectTransition(hit.id);
  const seq = sequence();
  const track = tracksOf(seq).find((t) => t.id === hit.trackId)!;
  const tr = track.transitions.find((t) => t.id === hit.id)!;
  if (track.locked) return;
  if (hit.part === "body") {
    let to: ReturnType<typeof cutsOf>[number] | null = null;
    follow(e, {
      scroll: true,
      move: (ev) => {
        const frame = frameAt(ev);
        to = cutsOf(track).reduce((a, b) =>
          Math.abs(b.frame - frame) < Math.abs(a.frame - frame) ? b : a,
        );
        setView({ dropOn: { trackId: track.id, frame: to.frame } });
      },
      up: (moved) => {
        setView(NOTHING);
        if (moved && to) moveTransition(tr.id, to);
      },
    });
    return;
  }
  const before = get();
  const both = tr.left !== null && tr.right !== null;
  const span = transitionSpan(track, tr)!;
  follow(e, {
    move: (ev, dx) => {
      const out = frames(hit.part === "end" ? dx : -dx) * (both ? 2 : 1);
      // Every step starts from the first length, because a transition is cut to what fits.
      undoLive({ ...before, past: get().past, future: get().future });
      patchTransition(tr.id, { length: span[1] - span[0] + out }, "transition");
      const now = tracksOf(sequence())
        .flatMap((t) => t.transitions)
        .find((t) => t.id === tr.id);
      setView({
        tip: {
          x: ev.clientX,
          y: ev.clientY,
          text: short(seq.rate, now?.length ?? 0),
          detail: "long",
        },
      });
    },
    up: () => setView(NOTHING),
    cancel: () => undoLive(before),
  });
}

/** Scrubs while the pointer is held on the ruler. Shift pulls the playhead to cuts and markers. */
export function scrub(e: RPointerEvent) {
  const targets = snapTargets(sequence(), [], false);
  const go = (ev: PointerEvent | RPointerEvent) => {
    const { at } = ev.shiftKey ? snapped(targets, [frameAt(ev)], 0) : { at: null };
    setFrame(at ?? frameAt(ev));
  };
  set({ shuttle: 0, viewer: "sequence" });
  go(e);
  follow(e, { scroll: true, move: go, up: () => {} });
}

export const rowUnder = (e: { clientY: number }) =>
  rowAt(view().layout, lane.point(0, e.clientY).y);

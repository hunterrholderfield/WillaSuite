import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { isEmpty, locateAll } from "../core/edit";
import { sequenceLength, timecode } from "../core/time";
import { cutTargets, selectClips } from "../state/actions";
import { setDropTarget } from "../state/drag";
import { activeSequence, get, useSequence, useStore } from "../state/store";
import { openClipMenu, openFile } from "./timeline/clipMenu";
import { drawTracks } from "./timeline/draw";
import { dropTarget } from "./timeline/drop";
import { Headers } from "./timeline/Headers";
import { cursorFor, hitAt, hover, press } from "./timeline/interact";
import { Playhead } from "./timeline/Playhead";
import { ContextMenu, Prompt, Tip } from "./timeline/Popups";
import { Ruler } from "./timeline/Ruler";
import { Scrollbar } from "./timeline/Scrollbar";
import { lane } from "./timeline/scroll";
import { Toolbar } from "./timeline/Toolbar";
import { useDrawing } from "./timeline/useDrawing";
import { scrollTo, setView, useView, view, zoomTo, zoomToFit } from "./timeline/view";

export function Timeline() {
  const body = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    lane.box = body.current;
    lane.field = field.current;
    const size = () => {
      if (!field.current || !body.current) return;
      setView({ width: field.current.clientWidth, height: body.current.clientHeight });
    };
    size();
    const watch = new ResizeObserver(size);
    watch.observe(body.current!);
    watch.observe(field.current!);
    return () => watch.disconnect();
  }, []);

  useEffect(() => setDropTarget(dropTarget), []);

  // The first clip gets a zoom that shows all of it, wherever it was added from.
  useEffect(
    () =>
      useStore.subscribe((s, before) => {
        if (s.project === before.project) return;
        const [seq, old] = [activeSequence(s.project), activeSequence(before.project)];
        if (seq.id === old.id && isEmpty(old) && !isEmpty(seq)) zoomToFit();
      }),
    [],
  );

  return (
    <section className="timeline" aria-label="Timeline">
      <Toolbar />
      <div className="tl-main">
        <div className="tl-corner" />
        <Ruler />
        <div className="tl-body" ref={body}>
          <Headers />
          <Lanes field={field} />
        </div>
        <div className="tl-corner" />
        <Scrollbar />
        <div className="tl-over">
          <Playhead />
        </div>
        <Invitation />
      </div>
      <ContextMenu />
      <Prompt />
      <Tip />
    </section>
  );
}

function Lanes({ field }: { field: React.RefObject<HTMLDivElement | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const height = useView((v) => v.layout.height);
  const tool = useStore((s) => s.tool);
  const cursor = useView((v) => cursorFor(tool, v.hover));
  useDrawing(canvas, drawTracks);

  // React listens to the wheel passively, which would let the page zoom.
  useEffect(() => {
    const el = field.current?.closest(".tl-main");
    if (!el) return;
    const wheel = (e: Event) => {
      const w = e as WheelEvent;
      const unit = w.deltaMode === 1 ? 18 : w.deltaMode === 2 ? view().width : 1;
      const [dx, dy] = [w.deltaX * unit, w.deltaY * unit];
      if (w.ctrlKey || w.metaKey) {
        w.preventDefault();
        const step = Math.max(-120, Math.min(120, dy));
        zoomTo(get().zoom * Math.exp(-step / 300), Math.max(0, lane.point(w.clientX, 0).x));
        return;
      }
      const box = lane.box;
      const tall = box && box.scrollHeight > box.clientHeight + 1;
      if (!w.shiftKey && Math.abs(dy) >= Math.abs(dx) && tall && box.contains(w.target as Node))
        return;
      w.preventDefault();
      scrollTo(get().scrollX + (Math.abs(dx) > Math.abs(dy) ? dx : dy));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [field]);

  const menuAt = (x: number, y: number, e: { clientX: number; clientY: number }) => {
    const frame = (lane.point(e.clientX, 0).x + get().scrollX) / get().zoom;
    openClipMenu(x, y, hitAt(e), frame);
  };
  return (
    <div
      className="tl-field"
      ref={field}
      role="application"
      aria-label="Clips"
      aria-describedby="tl-status"
      aria-keyshortcuts="Enter ContextMenu"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: Clips are selected and opened from here with the keyboard.
      tabIndex={0}
      style={{ height, cursor }}
      onFocus={(e) =>
        e.currentTarget.classList.toggle("ring", e.currentTarget.matches(":focus-visible"))
      }
      onPointerDown={(e) => {
        e.currentTarget.classList.remove("ring");
        press(e);
      }}
      onPointerMove={(e) => !e.buttons && hover(e)}
      onPointerLeave={() => hover(null)}
      onDoubleClick={(e) => {
        const hit = hitAt(e);
        if (get().tool === "select" && hit.on === "clip" && hit.part !== "key") openFile(hit.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        // The menu key reports no useful position, so it opens at the playhead instead.
        if (e.button === 2) menuAt(e.clientX, e.clientY, e);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.stopPropagation();
          const all = cutTargets(get().frame, true);
          // Each press picks the next clip under the playhead.
          const now = all.findIndex((id) => get().selection.includes(id));
          if (all.length) selectClips([all[(now + 1) % all.length]]);
        }
        if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
          e.preventDefault();
          e.stopPropagation();
          const id = get().selection[0];
          const at = locateAll(activeSequence(get().project), [id])[0];
          const box = e.currentTarget.getBoundingClientRect();
          const row = view().layout.rows.find((r) => r.id === at?.track.id);
          const x = at ? at.clip.start * get().zoom - get().scrollX : 40;
          openClipMenu(
            box.left + Math.max(10, Math.min(view().width - 10, x + 10)),
            box.top + (row ? row.top + 20 : 40),
            at
              ? { on: "clip", id, trackId: at.track.id, part: "body" }
              : { on: "empty", trackId: null },
            get().frame,
          );
        }
      }}
    >
      <canvas ref={canvas} style={{ height }} />
      <Status />
    </div>
  );
}

/** Says what is selected, for screen readers. */
function Status() {
  const selection = useStore((s) => s.selection);
  const seq = useSequence();
  const text = useMemo(() => {
    const at = locateAll(seq, selection);
    if (!at.length) return "Nothing selected. Press Enter to select a clip at the playhead.";
    if (at.length > 2) return `${at.length} clips selected.`;
    return at
      .map(
        ({ clip, track }) =>
          `${clip.name} on ${track.name}, starts ${timecode(seq.rate, clip.start)}, lasts ${timecode(seq.rate, clip.length)}.`,
      )
      .join(" ");
  }, [seq, selection]);
  return (
    <span id="tl-status" className="sr" aria-live="polite">
      {text}
    </span>
  );
}

function Invitation() {
  const empty = useStore((s) => {
    const seq = activeSequence(s.project);
    return isEmpty(seq) && sequenceLength(seq) === 0;
  });
  const dragging = useView((v) => v.preview !== null);
  if (!empty || dragging) return null;
  return (
    <div className="tl-empty">
      <p>Drop a video here to start</p>
      <span>The sequence takes on its size and frame rate.</span>
    </div>
  );
}

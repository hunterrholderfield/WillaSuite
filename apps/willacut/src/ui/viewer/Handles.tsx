import { type PointerEvent as RPointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { clipEnd, sample } from "../../core/time";
import type { Clip, MediaRef, PropKey, Sequence } from "../../core/types";
import { selectClips, setValue } from "../../state/actions";
import { useSequence, useStore } from "../../state/store";
import { startDrag } from "../controls";
import { editTitle } from "../inspector/model";
import { clipAt, corners, fullCorners, middle, type Point, snapAxis } from "./geometry";

const REACH = 7;
const near = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const points = (shape: Point[]) => shape.map((p) => p.join(",")).join(" ");

/** Outline and handles over the picture. `k` is screen px for each sequence px. */
export function Handles({ k, crop }: { k: number; crop: boolean }) {
  const seq = useSequence();
  const media = useStore((s) => s.project.media);
  const selection = useStore((s) => s.selection);
  const safe = useStore((s) => s.safeAreas);
  // Handles rest while playing, so this does not run for every frame.
  const frame = useStore((s) => (s.shuttle ? -1 : s.frame));
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [editing, setEditing] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);

  const picked = useMemo(
    () =>
      frame < 0
        ? []
        : seq.video.flatMap((t) =>
            t.muted || t.locked
              ? []
              : t.clips.filter(
                  (c) =>
                    c.kind !== "adjust" &&
                    selection.includes(c.id) &&
                    frame >= c.start &&
                    frame < clipEnd(c),
                ),
          ),
    [seq, selection, frame],
  );

  if (frame < 0) return null;
  const toScreen = (shape: Point[]) => shape.map(([x, y]): Point => [x * k, y * k]);
  const toPicture = (e: { clientX: number; clientY: number }): Point => {
    const box = svg.current!.getBoundingClientRect();
    return [(e.clientX - box.left) / k, (e.clientY - box.top) / k];
  };
  const value = (c: Clip, key: PropKey) => sample(c.props[key], frame - c.start);
  const only = picked.length === 1 ? picked[0] : null;

  const move = (e: RPointerEvent, clips: Clip[]) => {
    const from = clips.map((c) => ({ c, x: value(c, "x"), y: value(c, "y") }));
    const shape = clips.flatMap((c) => corners(seq, c, frame, media));
    const margin = safe ? [0.05, 0.95] : [];
    const xs = [0, 0.5, 1, ...margin].map((n) => n * seq.width);
    const ys = [0, 0.5, 1, ...margin].map((n) => n * seq.height);
    startDrag(
      e,
      (ev, sx, sy) => {
        let dx = sx / k;
        let dy = sy / k;
        if (ev.shiftKey) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        const free = ev.ctrlKey || ev.metaKey;
        const hitX = free
          ? null
          : snapAxis(
              shape.map((p) => p[0] + dx),
              xs,
              REACH / k,
            );
        const hitY = free
          ? null
          : snapAxis(
              shape.map((p) => p[1] + dy),
              ys,
              REACH / k,
            );
        dx += hitX?.by ?? 0;
        dy += hitY?.by ?? 0;
        setGuides({ x: hitX?.line, y: hitY?.line });
        for (const f of from) {
          setValue([f.c.id], "x", Math.round((f.x + dx) * 10) / 10, "viewer-move");
          setValue([f.c.id], "y", Math.round((f.y + dy) * 10) / 10, "viewer-move");
        }
      },
      () => setGuides({}),
    );
  };

  const scale = (e: RPointerEvent, clip: Clip, corner: number) => {
    e.stopPropagation();
    const center: Point = [seq.width / 2 + value(clip, "x"), seq.height / 2 + value(clip, "y")];
    const start = value(clip, "scale");
    const at = corners(seq, clip, frame, media)[corner];
    const first = toPicture(e);
    const reach = Math.hypot(first[0] - center[0], first[1] - center[1]) || 1;
    startDrag(
      e,
      (ev) => {
        const p = toPicture(ev);
        let ratio = Math.hypot(p[0] - center[0], p[1] - center[1]) / reach;
        const guide: { x?: number; y?: number } = {};
        if (!ev.ctrlKey && !ev.metaKey) {
          // Meets the edges of the picture when the dragged corner comes close to one.
          let best = REACH / k;
          for (const [axis, size] of [
            [0, seq.width],
            [1, seq.height],
          ] as const) {
            const arm = at[axis] - center[axis];
            if (Math.abs(arm) < 1) continue;
            for (const line of [0, size]) {
              const want = (line - center[axis]) / arm;
              const off = Math.abs(center[axis] + arm * ratio - line);
              if (want <= 0 || off >= best) continue;
              best = off;
              ratio = want;
              guide.x = axis === 0 ? line : undefined;
              guide.y = axis === 1 ? line : undefined;
            }
          }
        }
        setGuides(guide);
        setValue(
          [clip.id],
          "scale",
          Math.max(1, Math.round(start * ratio * 10) / 10),
          "viewer-scale",
        );
      },
      () => setGuides({}),
    );
  };

  const rotate = (e: RPointerEvent, clip: Clip) => {
    e.stopPropagation();
    const center: Point = [seq.width / 2 + value(clip, "x"), seq.height / 2 + value(clip, "y")];
    const angle = (p: Point) => (Math.atan2(p[1] - center[1], p[0] - center[0]) * 180) / Math.PI;
    const start = value(clip, "rotation");
    let last = angle(toPicture(e));
    let turned = 0;
    startDrag(e, (ev) => {
      const now = angle(toPicture(ev));
      // Keeps counting past half a turn.
      turned += ((now - last + 540) % 360) - 180;
      last = now;
      let next = start + turned;
      const quarter = Math.round(next / 90) * 90;
      if (ev.shiftKey) next = Math.round(next / 15) * 15;
      else if (!ev.ctrlKey && !ev.metaKey && Math.abs(next - quarter) < 2) next = quarter;
      setValue([clip.id], "rotation", Math.round(next * 10) / 10, "viewer-rotate");
    });
  };

  const cropSide = (e: RPointerEvent, clip: Clip, side: number) => {
    e.stopPropagation();
    const full = fullCorners(seq, clip, frame, media);
    const across = side === 0 || side === 2;
    // Along the clip's own width or height, which can be turned.
    const [a, b] = across ? [full[0], full[1]] : [full[0], full[3]];
    const dir: Point = [b[0] - a[0], b[1] - a[1]];
    const size = dir[0] ** 2 + dir[1] ** 2 || 1;
    const keys = ["cropL", "cropT", "cropR", "cropB"] as const;
    const start = value(clip, keys[side]);
    const max = 99 - value(clip, keys[(side + 2) % 4]);
    startDrag(e, (_ev, sx, sy) => {
      const by = ((sx * dir[0] + sy * dir[1]) / k / size) * 100 * (side < 2 ? 1 : -1);
      const v = Math.min(max, Math.max(0, start + by));
      setValue([clip.id], keys[side], Math.round(v * 10) / 10, "viewer-crop");
    });
  };

  const press = (e: RPointerEvent) => {
    if (e.button) return;
    const hit = clipAt(seq, frame, media, toPicture(e), 4 / k);
    const already = hit && picked.some((c) => c.id === hit.id);
    if (!hit) {
      if (!e.shiftKey) selectClips([]);
      return;
    }
    if (already && !e.shiftKey) return move(e, picked);
    selectClips([hit.id], e.shiftKey);
    // A full picture is easy to move by accident, so it has to be selected first.
    if (hit.kind === "title" && !e.shiftKey) move(e, [hit]);
  };

  const nudge = (e: React.KeyboardEvent, clips: Clip[]) => {
    const step = e.shiftKey ? 10 : 1;
    const by = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    for (const c of clips) {
      setValue([c.id], "x", value(c, "x") + by[0], "viewer-nudge");
      setValue([c.id], "y", value(c, "y") + by[1], "viewer-nudge");
    }
  };

  const shape = only && toScreen(corners(seq, only, frame, media));
  const target = editing ? (picked.find((c) => c.id === editing && c.title) ?? null) : null;
  const w = seq.width * k;
  const h = seq.height * k;

  return (
    <>
      <svg
        ref={svg}
        className={`handles${crop ? " cropping" : ""}`}
        width={w}
        height={h}
        onPointerDown={press}
        // Stops the picture from taking focus, which would turn arrow keys from steps into nudges.
        onMouseDown={(e) => {
          e.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur();
        }}
        onDoubleClick={(e) => {
          const hit = clipAt(seq, frame, media, toPicture(e), 4 / k);
          if (hit?.kind !== "title") return;
          selectClips([hit.id]);
          setEditing(hit.id);
        }}
      >
        <title>Picture</title>
        <rect width={w} height={h} className="hit" />
        {picked.map((c) => (
          // biome-ignore lint/a11y/useSemanticElements: An outline in a drawing cannot be a button.
          <polygon
            key={c.id}
            className="outline"
            points={points(toScreen(corners(seq, c, frame, media)))}
            tabIndex={0}
            role="button"
            aria-label={`Position of ${c.name}. Arrow keys move it.`}
            onKeyDown={(e) => {
              if (e.key === "Enter" && c.kind === "title") {
                e.preventDefault();
                e.stopPropagation();
                setEditing(c.id);
              } else nudge(e, picked);
            }}
          />
        ))}
        {guides.x !== undefined && (
          <line className="guide" x1={guides.x * k} x2={guides.x * k} y1={0} y2={h} />
        )}
        {guides.y !== undefined && (
          <line className="guide" y1={guides.y * k} y2={guides.y * k} x1={0} x2={w} />
        )}
        {only && shape && shape.length === 4 && !crop && !target && (
          <>
            <Turn shape={shape} onPointerDown={(e) => rotate(e, only)} />
            {shape.map(([x, y], i) => (
              <rect
                key={i}
                className="grip"
                style={{ cursor: resizeCursor(shape, i) }}
                x={x - 4.5}
                y={y - 4.5}
                width={9}
                height={9}
                rx={1.5}
                onPointerDown={(e) => scale(e, only, i)}
              />
            ))}
          </>
        )}
        {only && shape && shape.length === 4 && crop && (
          <>
            <polygon
              className="uncropped"
              points={points(toScreen(fullCorners(seq, only, frame, media)))}
            />
            {[3, 0, 1, 2].map((from, side) => {
              // Sides in the order left, top, right, bottom.
              const a = shape[from];
              const b = shape[(from + 1) % 4];
              const [x, y] = near(a, b);
              const turn = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
              return (
                <rect
                  key={side}
                  className="grip"
                  style={{ cursor: side % 2 ? "ns-resize" : "ew-resize" }}
                  x={x - 12}
                  y={y - 3}
                  width={24}
                  height={6}
                  rx={3}
                  transform={`rotate(${turn} ${x} ${y})`}
                  onPointerDown={(e) => cropSide(e, only, side)}
                />
              );
            })}
          </>
        )}
      </svg>
      {target && (
        <TextEditor
          clip={target}
          seq={seq}
          media={media}
          frame={frame}
          k={k}
          onDone={() => setEditing(null)}
        />
      )}
    </>
  );
}

function resizeCursor(shape: Point[], i: number) {
  const c = middle(shape);
  const angle = (Math.atan2(shape[i][1] - c[1], shape[i][0] - c[0]) * 180) / Math.PI;
  return ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][
    Math.round((((angle % 180) + 180) % 180) / 45) % 4
  ];
}

/** The round handle that turns a clip. Goes inside the shape when there is no room above it. */
function Turn(p: { shape: Point[]; onPointerDown: (e: RPointerEvent) => void }) {
  const top = near(p.shape[0], p.shape[1]);
  const c = middle(p.shape);
  const length = Math.hypot(top[0] - c[0], top[1] - c[1]) || 1;
  const up: Point = [(top[0] - c[0]) / length, (top[1] - c[1]) / length];
  const by = top[1] + up[1] * 22 < 0 ? -22 : 22;
  const end: Point = [top[0] + up[0] * by, top[1] + up[1] * by];
  return (
    <>
      <line className="stem" x1={top[0]} y1={top[1]} x2={end[0]} y2={end[1]} />
      <circle
        className="grip turn"
        cx={end[0]}
        cy={end[1]}
        r={5.5}
        onPointerDown={p.onPointerDown}
      />
    </>
  );
}

/** Covers a title with a text box of the same font and size while it is being typed. */
function TextEditor(p: {
  clip: Clip;
  seq: Sequence;
  media: MediaRef[];
  frame: number;
  k: number;
  onDone: () => void;
}) {
  const { clip, seq, frame, k } = p;
  const ref = useRef<HTMLTextAreaElement>(null);
  const title = clip.title!;
  const [text, setText] = useState(title.text);
  useEffect(() => ref.current?.select(), []);
  const shape = corners(seq, clip, frame, p.media);
  if (shape.length < 4) return null;
  const [a, b, , d] = shape;
  const width = Math.hypot(b[0] - a[0], b[1] - a[1]) * k;
  const height = Math.hypot(d[0] - a[0], d[1] - a[1]) * k;
  const size = Math.max(9, title.size * (sample(clip.props.scale, frame - clip.start) / 100) * k);
  const [x, y] = middle(shape);
  // Dark text on a light sheet and the other way round, whatever the title's own colors are.
  const rgb = [1, 3, 5].map((i) => Number.parseInt(title.color.slice(i, i + 2), 16) || 0);
  const light = rgb[0] * 0.3 + rgb[1] * 0.6 + rgb[2] * 0.1 > 120;
  return (
    <textarea
      ref={ref}
      className="title-edit"
      aria-label="Title text"
      spellCheck={false}
      value={text}
      style={{
        left: x * k,
        top: y * k,
        minWidth: width + 24,
        minHeight: height,
        rotate: `${(Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI}deg`,
        fontFamily: `"${title.font}"`,
        fontWeight: title.weight,
        fontStyle: title.italic ? "italic" : undefined,
        fontSize: size,
        lineHeight: Math.max(1, title.lineHeight),
        letterSpacing: (title.letterSpacing / title.size) * size,
        textAlign: title.align,
        color: title.color.slice(0, 7),
        background: light ? "#242327" : "#f4ebdc",
      }}
      rows={text.split("\n").length}
      onChange={(e) => {
        setText(e.target.value);
        editTitle(clip.id, { text: e.target.value });
      }}
      onBlur={p.onDone}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey)))
          e.currentTarget.blur();
      }}
    />
  );
}

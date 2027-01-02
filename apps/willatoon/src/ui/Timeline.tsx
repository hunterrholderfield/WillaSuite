import { memo, useEffect, useMemo, useRef, useState } from "react";
import { endOf, numbers, setHold, slide } from "../core/timeline";
import type { Cell, Drawing, Layer, Project, Sound, Swatch, Track } from "../core/types";
import { media } from "../engine/media";
import { drawThumb } from "../engine/render";
import {
  addCamera,
  addLayer,
  changeHold,
  currentCell,
  keyHere,
  moveLayer,
  newDrawing,
  patchLayer,
  patchSound,
  setLength,
  setOnion,
  setRange,
  setTween,
} from "../state/actions";
import { importMedia } from "../state/document";
import { goTo, jump, loopOf, togglePlay } from "../state/playback";
import { edit, get, set, setPrefs, trackOf, useStore } from "../state/store";
import { Icon, IconButton, Menu, startDrag } from "./controls";

const HEAD = 212;
const ROW = 42;

export function Timeline() {
  const [fw, setFw] = useState(() => Number(localStorage.getItem("willatoon-frame")) || 20);
  const zoom = (v: number) => {
    setFw(v);
    localStorage.setItem("willatoon-frame", String(v));
  };
  const project = useStore((s) => s.project);
  const active = useStore((s) => s.active);
  const cells = useStore((s) => s.cells);
  const scroll = useRef<HTMLDivElement>(null);
  const uses = useMemo(() => {
    const n: Record<string, number> = {};
    for (const l of project.layers)
      for (const c of l.cells) if (c.drawing) n[c.drawing] = (n[c.drawing] ?? 0) + 1;
    return n;
  }, [project.layers]);

  // Keeps the playhead in view while playing and when stepping.
  useEffect(
    () =>
      useStore.subscribe((s, old) => {
        const el = scroll.current;
        if (!el || s.frame === old.frame) return;
        const x = s.frame * fw;
        const room = el.clientWidth - HEAD;
        if (x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 40);
        else if (x + fw > el.scrollLeft + room)
          el.scrollLeft = s.playing ? x - 40 : x + fw - room + 60;
      }),
    [fw],
  );

  const width = (project.length + 24) * fw;
  return (
    <section className="lower" aria-label="Timeline">
      <Transport fw={fw} setFw={zoom} />
      <div className="tracks" ref={scroll}>
        <div
          className="grid"
          style={{ width: HEAD + width, "--fw": `${fw}px` } as React.CSSProperties}
        >
          <Ruler fw={fw} project={project} />
          {project.camera && (
            <Row
              id={project.camera.id}
              active={active === project.camera.id}
              head={
                <>
                  <span className="grip">
                    <Icon name="camera" />
                  </span>
                  <span className="name">Camera</span>
                  <IconButton
                    icon={project.camera.on ? "eye" : "hidden"}
                    label={project.camera.on ? "Turn the camera off" : "Turn the camera on"}
                    onClick={() =>
                      edit((p) => {
                        if (p.camera) p.camera.on = !p.camera.on;
                      })
                    }
                  />
                </>
              }
            >
              <Cells
                track={project.camera}
                length={project.length}
                fw={fw}
                chosen={active === project.camera.id ? cells : NONE}
                camera
              />
            </Row>
          )}
          {project.layers.map((l, i) => (
            <Row
              key={l.id}
              id={l.id}
              active={active === l.id}
              dim={!l.visible}
              head={<LayerHead layer={l} index={i} last={i === project.layers.length - 1} />}
            >
              <Cells
                track={l}
                length={project.length}
                fw={fw}
                chosen={active === l.id ? cells : NONE}
                drawings={project.drawings}
                swatches={project.swatches}
                ratio={project.width / project.height}
                uses={uses}
              />
            </Row>
          ))}
          {project.sounds.map((s) => (
            <Row
              key={s.id}
              id={s.id}
              active={active === s.id}
              dim={s.muted}
              head={
                <>
                  <span className="grip">
                    <Icon name="sound" />
                  </span>
                  <span className="name">{s.name}</span>
                  <IconButton
                    icon={s.muted ? "mute" : "sound"}
                    label={s.muted ? "Turn this sound on" : "Turn this sound off"}
                    onClick={() => patchSound(s.id, { muted: !s.muted })}
                  />
                </>
              }
            >
              <Wave sound={s} fps={project.fps} fw={fw} />
            </Row>
          ))}
          <Playhead fw={fw} />
        </div>
      </div>
    </section>
  );
}
const NONE: string[] = [];

/* ---- Buttons above the tracks ---- */

function Transport({ fw, setFw }: { fw: number; setFw: (v: number) => void }) {
  const playing = useStore((s) => s.playing);
  const loop = useStore((s) => s.loop);
  const onion = useStore((s) => s.onion.on);
  const hold = useStore((s) => s.hold);
  const tween = useStore((s) => !!currentCell(s)?.tween);
  const drawable = useStore((s) => s.project.layers.some((l) => l.id === s.active));
  const camera = useStore((s) => s.project.camera?.id === s.active);
  return (
    <div className="transport">
      <Clock />
      <div className="group">
        <IconButton
          icon="first"
          label="Go to the start"
          keys="Home"
          onClick={() => goTo(loopOf(get().project)[0])}
        />
        <IconButton icon="prev" label="Previous drawing" keys="," onClick={() => jump(-1)} />
        <button
          type="button"
          className="play"
          aria-label={playing ? "Pause" : "Play"}
          title={`${playing ? "Pause" : "Play"} (Space)`}
          onClick={togglePlay}
        >
          <Icon name={playing ? "pause" : "play"} />
        </button>
        <IconButton icon="next" label="Next drawing" keys="." onClick={() => jump(1)} />
        <IconButton icon="loop" label="Loop" on={loop} onClick={() => setPrefs({ loop: !loop })} />
      </div>
      <div className="group words">
        <button
          type="button"
          className="new"
          disabled={!drawable}
          title="New empty drawing (N)"
          onClick={() => newDrawing("blank")}
        >
          <Icon name="sheet" />
          <span>New drawing</span>
        </button>
        <button
          type="button"
          disabled={!drawable}
          title="New drawing that starts as a copy (D)"
          onClick={() => newDrawing("copy")}
        >
          <Icon name="copy" />
          <span>Copy</span>
        </button>
        <label className="hold" title="How many frames a new drawing is held for">
          Hold
          <select value={hold} onChange={(e) => setPrefs({ hold: Number(e.target.value) })}>
            {[1, 2, 3, 4, 6, 8, 12].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <IconButton
          icon="minus"
          label="Hold one frame less"
          keys="-"
          onClick={() => changeHold(-1)}
        />
        <IconButton
          icon="plus"
          label="Hold one frame more"
          keys="+"
          onClick={() => changeHold(1)}
        />
      </div>
      <div className="group words">
        <button
          type="button"
          disabled={!drawable && !camera}
          title="Add a key here, so the drawing can move (K)"
          onClick={keyHere}
        >
          <b className="key" />
          <span>Key</span>
        </button>
        <button
          type="button"
          aria-pressed={tween}
          disabled={!drawable && !camera}
          title="Let WillaToon make the frames up to the next key or drawing (T)"
          onClick={() => setTween(tween ? null : {})}
        >
          <Icon name="tween" />
          <span>In-between</span>
        </button>
        <button
          type="button"
          aria-pressed={onion}
          title="See the drawings before and after (O)"
          onClick={() => setOnion({ on: !onion })}
        >
          <Icon name="onion" />
          <span>Onion skin</span>
        </button>
      </div>
      <div className="group end">
        <Menu
          label="Add"
          items={[
            { label: "Drawing layer", run: () => addLayer() },
            { label: "Camera", run: addCamera },
            { label: "Sound or pictures", run: () => void importMedia() },
          ]}
        />
        <input
          type="range"
          aria-label="Timeline zoom"
          min={6}
          max={64}
          value={fw}
          onChange={(e) => setFw(Number(e.target.value))}
        />
      </div>
    </div>
  );
}

function Clock() {
  const frame = useStore((s) => s.frame);
  const fps = useStore((s) => s.project.fps);
  const length = useStore((s) => s.project.length);
  return (
    <div className="clock">
      <b>{frame + 1}</b>
      <span>
        of {length}
        <br />
        {(frame / fps).toFixed(2)} s
      </span>
    </div>
  );
}

/* ---- Ruler ---- */

const frameAt = (e: { clientX: number }, el: Element, fw: number) =>
  (e.clientX - el.getBoundingClientRect().left) / fw;

function Ruler({ fw, project }: { fw: number; project: Project }) {
  const ref = useRef<HTMLDivElement>(null);
  const [from, to] = loopOf(project);
  const gap = [1, 2, 5, 10, 20, 50, 100].find((n) => n * fw >= 42) ?? 200;
  const marks: number[] = [];
  for (let f = 0; f < project.length + 24; f += gap) marks.push(f);
  const drag = (run: (f: number) => void) => (e: React.PointerEvent) => {
    if (e.button) return;
    e.stopPropagation();
    const el = ref.current as HTMLDivElement;
    startDrag(e, (ev) => run(frameAt(ev, el, fw)));
  };
  return (
    <div className="ruler">
      <div className="corner" style={{ width: HEAD }}>
        {project.layers.length === 1 ? "1 layer" : `${project.layers.length} layers`}
      </div>
      <div
        className="ticks"
        ref={ref}
        onPointerDown={(e) => {
          if (e.button) return;
          const el = e.currentTarget;
          goTo(Math.floor(frameAt(e, el, fw)), true);
          startDrag(e, (ev) => goTo(Math.floor(frameAt(ev, el, fw)), true));
        }}
      >
        {marks.map((f) => (
          <span key={f} style={{ left: f * fw }}>
            {f + 1}
          </span>
        ))}
        <div className="loop" style={{ left: from * fw, width: (to - from) * fw }}>
          <i
            className="from"
            title="Drag to choose where the loop starts"
            onPointerDown={drag((f) => setRange([Math.round(f), loopOf(get().project)[1]]))}
          />
          <i
            className="to"
            title="Drag to choose where the loop ends"
            onPointerDown={drag((f) => setRange([loopOf(get().project)[0], Math.round(f)]))}
          />
        </div>
        <button
          type="button"
          className="finish"
          style={{ left: project.length * fw }}
          aria-label={`End of the animation, frame ${project.length}`}
          title="Drag to make the animation longer or shorter"
          onPointerDown={(e) => {
            const base = get().project;
            drag((f) => setLength(f, base))(e);
          }}
          onKeyDown={(e) => {
            const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
            if (!d) return;
            e.stopPropagation();
            setLength(project.length + d);
          }}
        />
      </div>
    </div>
  );
}

function Playhead({ fw }: { fw: number }) {
  const frame = useStore((s) => s.frame);
  return (
    <div className="playhead" style={{ left: HEAD + frame * fw, width: fw }}>
      <b />
    </div>
  );
}

/* ---- Rows ---- */

function Row(p: {
  id: string;
  active: boolean;
  dim?: boolean;
  head: React.ReactNode;
  children: React.ReactNode;
}) {
  const choose = () => {
    if (get().active !== p.id) set({ active: p.id, cells: [], shapes: [] });
  };
  return (
    <div className={`row${p.active ? " active" : ""}${p.dim ? " dim" : ""}`} data-row={p.id}>
      <div className="head" style={{ width: HEAD }} onPointerDown={choose}>
        {p.head}
      </div>
      {p.children}
    </div>
  );
}

function LayerHead({ layer, index, last }: { layer: Layer; index: number; last: boolean }) {
  const [naming, setNaming] = useState(false);
  const rename = (name: string) => {
    setNaming(false);
    if (name.trim() && name !== layer.name) patchLayer(layer.id, { name: name.trim() });
  };
  return (
    <>
      <button
        type="button"
        className="grip"
        aria-label={`Move ${layer.name} up or down`}
        title="Drag to change the order"
        onPointerDown={(e) => {
          let at = index;
          const list = e.currentTarget.closest(".grid");
          startDrag(e, (ev) => {
            const rows = [...(list?.querySelectorAll("[data-row]") ?? [])];
            const over = rows.find((r) => {
              const b = r.getBoundingClientRect();
              return ev.clientY >= b.top && ev.clientY < b.bottom;
            });
            const to = get().project.layers.findIndex(
              (l) => l.id === over?.getAttribute("data-row"),
            );
            if (to >= 0 && to !== at) {
              moveLayer(layer.id, to);
              at = to;
            }
          });
        }}
        onKeyDown={(e) => {
          const d = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
          if (!d) return;
          e.preventDefault();
          e.stopPropagation();
          moveLayer(layer.id, index + d);
        }}
      >
        ⠿
      </button>
      {naming ? (
        <input
          type="text"
          className="name"
          aria-label="Layer name"
          // biome-ignore lint/a11y/noAutofocus: The field appears because the person asked to rename.
          autoFocus
          defaultValue={layer.name}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => rename(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") rename(e.currentTarget.value);
            if (e.key === "Escape") setNaming(false);
          }}
        />
      ) : (
        <button
          type="button"
          className="name"
          title={`${layer.name}. Double-click to rename.`}
          onClick={() => set({ active: layer.id, cells: [], shapes: [] })}
          onDoubleClick={() => setNaming(true)}
        >
          {layer.name}
        </button>
      )}
      {!last && (
        <IconButton
          icon="clip"
          label="Show only inside the layer below"
          on={layer.clip}
          onClick={() => patchLayer(layer.id, { clip: !layer.clip })}
        />
      )}
      <IconButton
        icon={layer.locked ? "lock" : "unlock"}
        label={layer.locked ? "Unlock" : "Lock"}
        on={layer.locked}
        onClick={() => patchLayer(layer.id, { locked: !layer.locked })}
      />
      <IconButton
        icon={layer.visible ? "eye" : "hidden"}
        label={layer.visible ? "Hide" : "Show"}
        onClick={() => patchLayer(layer.id, { visible: !layer.visible })}
      />
    </>
  );
}

/* ---- Cells ---- */

/** Chooses cells the way file managers do, and moves the playhead to where the click was. */
function chooseCell(e: React.PointerEvent, track: Track, cell: Cell, fw: number) {
  const s = get();
  const here = s.active === track.id ? s.cells : [];
  let cells = here;
  if (e.shiftKey && here.length) {
    const at = track.cells.map((c) => c.id);
    const spots = [...here, cell.id].map((id) => at.indexOf(id));
    cells = at.slice(Math.min(...spots), Math.max(...spots) + 1);
  } else if (e.ctrlKey || e.metaKey)
    cells = here.includes(cell.id) ? here.filter((id) => id !== cell.id) : [...here, cell.id];
  else if (!here.includes(cell.id)) cells = [cell.id];
  set({ active: track.id, cells, shapes: [] });
  const row = e.currentTarget.closest(".cells") as Element;
  goTo(Math.floor(frameAt(e, row, fw)), true);
}

interface CellsProps {
  track: Track;
  length: number;
  fw: number;
  chosen: string[];
  camera?: boolean;
  drawings?: Record<string, Drawing>;
  swatches?: Swatch[];
  ratio?: number;
  uses?: Record<string, number>;
}

const Cells = memo(function Cells(p: CellsProps) {
  const { track, fw, chosen } = p;
  const locked = !p.camera && (track as Layer).locked;
  const order = useMemo(() => numbers(track), [track]);
  const end = (i: number) => endOf({ length: p.length } as Project, track, i);

  const drag = (e: React.PointerEvent, cell: Cell) => {
    if (e.button) return;
    e.stopPropagation();
    const was = get().cells;
    chooseCell(e, track, cell, fw);
    const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey;
    let done = 0;
    startDrag(
      e,
      (_e, dx) => {
        const by = Math.round(dx / fw) - done;
        if (!by || locked) return;
        edit((d) => {
          const t = trackOf(d, track.id);
          if (t) done += slide(d, t, new Set(get().cells), by);
        }, "slide");
      },
      (_e, moved) => {
        // A plain click on one of several chosen cells leaves just that one.
        if (!moved && plain && was.length > 1) set({ cells: [cell.id] });
      },
    );
  };
  const stretch = (e: React.PointerEvent, cell: Cell, hold: number) => {
    if (e.button || locked) return;
    e.stopPropagation();
    set({ active: track.id, cells: [cell.id], shapes: [] });
    let last = hold;
    startDrag(e, (_e, dx) => {
      const to = Math.max(1, hold + Math.round(dx / fw));
      if (to === last) return;
      last = to;
      edit((d) => {
        const t = trackOf(d, track.id);
        if (t) setHold(d, t, cell.id, to);
      }, "stretch");
    });
  };

  return (
    <div
      className="cells"
      onPointerDown={(e) => {
        if (e.button) return;
        set({ active: track.id, cells: [], shapes: [] });
        goTo(Math.floor(frameAt(e, e.currentTarget, fw)), true);
      }}
    >
      {track.cells.map((c, i) => {
        const hold = end(i) - c.at;
        const drawing = c.drawing ? p.drawings?.[c.drawing] : undefined;
        if (!drawing && !p.camera) return null;
        const before = track.cells[i - 1];
        const key = p.camera || (!!before && before.drawing === c.drawing);
        const on = chosen.includes(c.id);
        return (
          <div
            key={c.id}
            className={`cell${on ? " on" : ""}${key ? " keyed" : ""}${c.tween ? " tween" : ""}${drawing && !drawing.shapes.length ? " blank" : ""}`}
            style={{ left: c.at * fw, width: hold * fw }}
            title={
              drawing
                ? `Drawing ${order.get(drawing.id)}, held for ${hold} ${hold === 1 ? "frame" : "frames"}`
                : `Camera key, frame ${c.at + 1}`
            }
            onPointerDown={(e) => drag(e, c)}
          >
            {drawing && !key && hold * fw >= 26 && p.swatches && (
              <Thumb
                drawing={drawing}
                swatches={p.swatches}
                width={Math.round(Math.min(hold * fw - 4, (ROW - 10) * (p.ratio ?? 1)))}
              />
            )}
            {key ? (
              <b className="key" />
            ) : (
              (hold * fw >= 76 || (hold * fw >= 15 && hold * fw < 26)) && (
                <small>
                  {drawing && order.get(drawing.id)}
                  {drawing && (p.uses?.[drawing.id] ?? 0) > 1 && hold * fw > 30 && (
                    <Icon name="link" />
                  )}
                </small>
              )
            )}
            {c.tween && track.cells[i + 1] && <em className={c.tween.kind} />}
            <i onPointerDown={(e) => stretch(e, c, hold)} />
          </div>
        );
      })}
    </div>
  );
});

const Thumb = memo(function Thumb(p: { drawing: Drawing; swatches: Swatch[]; width: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const height = ROW - 10;
  const { width } = p;
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    // Waits for a quiet moment, so that a long stroke never stutters because of its thumbnail.
    const timer = setTimeout(
      () =>
        drawThumb(
          ctx,
          { swatches: p.swatches, width: get().project.width, height: get().project.height },
          p.drawing,
          media,
        ),
      60,
    );
    return () => clearTimeout(timer);
  }, [p.drawing, p.swatches, width]);
  return <canvas ref={ref} width={width * 2} height={height * 2} style={{ width, height }} />;
});

/* ---- Sound ---- */

function Wave({ sound, fps, fw }: { sound: Sound; fps: number; fw: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const buffer = media.get(sound.asset)?.sound;
  const width = (buffer?.duration ?? 1) * fps * fw;
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx || !buffer) return;
    const data = buffer.getChannelData(0);
    const w = c.width;
    ctx.clearRect(0, 0, w, c.height);
    ctx.fillStyle = getComputedStyle(c).color;
    for (let x = 0; x < w; x++) {
      const a = Math.floor((x / w) * data.length);
      const b = Math.floor(((x + 1) / w) * data.length);
      let top = 0;
      for (let i = a; i < b; i += Math.max(1, (b - a) >> 6)) top = Math.max(top, Math.abs(data[i]));
      const h = Math.max(1, top * c.height);
      ctx.fillRect(x, (c.height - h) / 2, 1, h);
    }
  }, [buffer]);
  return (
    <div
      className="cells"
      onPointerDown={(e) => {
        if (e.button) return;
        set({ active: sound.id, cells: [], shapes: [] });
        goTo(Math.floor(frameAt(e, e.currentTarget, fw)), true);
      }}
    >
      <div
        className="wave"
        style={{ left: sound.start * fw, width }}
        title={`${sound.name}. Drag to move it.`}
        onPointerDown={(e) => {
          if (e.button) return;
          e.stopPropagation();
          set({ active: sound.id, cells: [], shapes: [] });
          const from = sound.start;
          startDrag(e, (_e, dx) =>
            patchSound(sound.id, { start: Math.max(0, from + Math.round(dx / fw)) }, "sound"),
          );
        }}
      >
        <canvas ref={ref} width={Math.min(6000, Math.max(200, Math.round(width)))} height={60} />
      </div>
    </div>
  );
}

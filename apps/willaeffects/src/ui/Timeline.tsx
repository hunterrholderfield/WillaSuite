import {
  memo,
  type PointerEvent as RPointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { EASES, eachProp } from "../engine/anim";
import { KIND_LABEL } from "../engine/defs";
import { isVisual } from "../engine/render";
import type { Layer, Prop, Scene } from "../engine/types";
import {
  addAssetLayer,
  addKind,
  addSceneLayer,
  curveKeys,
  deleteLayers,
  duplicate,
  easeKeys,
  groupIntoScene,
  jumpToKey,
  labelFor,
  moveKeys,
  moveLayerTo,
  patchLayers,
  shiftLayer,
  splitLayers,
} from "../state/actions";
import { play, stop, togglePlay } from "../state/playback";
import { edit, get, type KeyRef, select, set, setFrame, useScene, useStore } from "../state/store";
import { Curves } from "./Curves";
import { Icon, IconButton, Menu, startDrag } from "./controls";
import { kindIcon } from "./Inspector";

export const SIDE = 268;

export function timecode(frame: number, fps: number) {
  const f = Math.round(fps);
  const s = Math.floor(frame / f);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(s / 60))}:${p(s % 60)}:${p(Math.floor(frame % f))}`;
}

const refOf = (r: KeyRef) => `${r.layerId}|${r.path}|${r.keyId}`;
const parseRef = (s: string): KeyRef => {
  const [layerId, path, keyId] = s.split("|");
  return { layerId, path, keyId };
};

export function Lower() {
  const scene = useScene();
  const lower = useStore((s) => s.lower);
  const keys = useStore((s) => s.keys);
  const playing = useStore((s) => s.playing);
  const loop = useStore((s) => s.loop);
  const project = useStore((s) => s.project);
  const [zoom, setZoom] = useState(0);

  return (
    <section className="lower" aria-label="Timeline">
      <div className="transport">
        <Clock fps={scene.fps} />
        <div className="buttons">
          <IconButton
            icon="first"
            label="Go to the start"
            keys="Home"
            onClick={() => {
              stop();
              setFrame(scene.range[0]);
            }}
          />
          <IconButton
            icon="prev"
            label="Previous keyframe or edge"
            keys="J"
            onClick={() => jumpToKey(-1)}
          />
          <button
            type="button"
            className={`play${playing ? " on" : ""}`}
            aria-label={playing ? "Pause" : "Play"}
            title="Play or pause (Space)"
            onClick={togglePlay}
          >
            <Icon name={playing ? "pause" : "play"} />
          </button>
          <IconButton
            icon="next"
            label="Next keyframe or edge"
            keys="K"
            onClick={() => jumpToKey(1)}
          />
          <IconButton icon="loop" label="Loop" on={loop} onClick={() => set({ loop: !loop })} />
        </div>
        <Menu
          label="Add layer"
          items={[
            { label: "Text", run: () => addKind("text", { text: "Your text" }) },
            { label: "Rectangle", run: () => addKind("shape", {}, { shape: "rect" }, "Rectangle") },
            { label: "Ellipse", run: () => addKind("shape", {}, { shape: "ellipse" }, "Ellipse") },
            { label: "Star", run: () => addKind("shape", {}, { shape: "star" }, "Star") },
            { label: "Backdrop", run: () => addKind("solid") },
            null,
            { label: "Rig (moves the layers that follow it)", run: () => addKind("rig") },
            { label: "Filter layer (effects on everything below)", run: () => addKind("filter") },
            ...(project.assets.length + project.scenes.length > 1 ? [null] : []),
            ...project.assets.map((a) => ({ label: a.name, run: () => addAssetLayer(a) })),
            ...project.scenes
              .filter((s) => s.id !== scene.id)
              .map((s) => ({ label: `Scene: ${s.name}`, run: () => addSceneLayer(s.id) })),
          ]}
        />
        <Menu
          label="Layer"
          items={[
            { label: "Duplicate", keys: "Ctrl D", run: duplicate },
            { label: "Split at playhead", keys: "Ctrl Shift D", run: splitLayers },
            { label: "Group into a scene", keys: "Ctrl G", run: groupIntoScene },
            null,
            { label: "Delete", keys: "Del", run: deleteLayers },
          ]}
        />
        {keys.length > 0 && (
          // biome-ignore lint/a11y/useSemanticElements: A fieldset does not lay out as a flex row in every web view.
          <div className="eases" role="group" aria-label="Easing">
            {Object.entries(EASES).map(([id, e]) => (
              <button
                type="button"
                key={id}
                title={`${e.label} easing`}
                aria-label={`${e.label} easing`}
                onClick={() => easeKeys(keys, id)}
              >
                <svg viewBox="-2 -5 24 28" aria-hidden="true">
                  <path
                    d={
                      e.hold
                        ? "M0 20H20V0"
                        : `M0 20C${e.out[0] * 20} ${20 - e.out[1] * 20} ${e.in[0] * 20} ${20 - e.in[1] * 20} 20 0`
                    }
                  />
                </svg>
              </button>
            ))}
            {keys.some((k) => k.path === "position") && (
              <>
                <button type="button" className="word" onClick={() => curveKeys(keys, true)}>
                  Curve path
                </button>
                <button type="button" className="word" onClick={() => curveKeys(keys, false)}>
                  Straight path
                </button>
              </>
            )}
          </div>
        )}
        <span className="gap" />
        <div className="tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={lower === "timeline"}
            onClick={() => set({ lower: "timeline" })}
          >
            <Icon name="bars" />
            Layers
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={lower === "curves"}
            onClick={() => set({ lower: "curves" })}
          >
            <Icon name="curve" />
            Curves
          </button>
        </div>
        <label className="zoom">
          Zoom
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
          />
        </label>
      </div>
      {lower === "timeline" ? (
        <Tracks scene={scene} zoom={zoom} setZoom={setZoom} />
      ) : (
        <Curves scene={scene} />
      )}
    </section>
  );
}

function Clock({ fps }: { fps: number }) {
  const frame = useStore((s) => s.frame);
  return (
    <div className="clock">
      <b>{timecode(frame, fps)}</b>
      <small>frame {frame}</small>
    </div>
  );
}

function Playhead({ ppf }: { ppf: number }) {
  const frame = useStore((s) => s.frame);
  return (
    <div className="playhead" style={{ left: SIDE + (frame + 0.5) * ppf }}>
      <i />
    </div>
  );
}

function Tracks({
  scene,
  zoom,
  setZoom,
}: {
  scene: Scene;
  zoom: number;
  setZoom: (z: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const selection = useStore((s) => s.selection);
  const expanded = useStore((s) => s.expanded);
  const keys = useStore((s) => s.keys);
  const playing = useStore((s) => s.playing);
  const picked = useMemo(() => new Set(keys.map(refOf)), [keys]);
  const [band, setBand] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [drop, setDrop] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitted = Math.max(0.01, (width - SIDE - 24) / scene.duration);
  // The slider runs from the whole scene to 24 pixels per frame.
  const ppf = fitted * Math.max(1, 24 / fitted) ** zoom;
  const total = SIDE + scene.duration * ppf + 24;

  // Follow the playhead while playing.
  useEffect(() => {
    if (!playing) return;
    return useStore.subscribe((s, old) => {
      if (s.frame === old.frame) return;
      const el = box.current!;
      const x = s.frame * ppf;
      if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - SIDE - 20)
        el.scrollLeft = x - 20;
    });
  }, [playing, ppf]);

  const zoomWheel = useRef<(e: WheelEvent) => void>(() => {});
  zoomWheel.current = (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setZoom(Math.min(1, Math.max(0, zoom - e.deltaY * 0.002)));
  };
  useEffect(() => {
    const el = box.current!;
    const h = (e: WheelEvent) => zoomWheel.current(e);
    el.addEventListener("wheel", h, { passive: false });
    return () => el.removeEventListener("wheel", h);
  }, []);

  const frameAt = (clientX: number) => {
    const el = box.current!;
    return Math.floor((clientX - el.getBoundingClientRect().left + el.scrollLeft - SIDE) / ppf);
  };
  const scrub = (e: RPointerEvent) => {
    if (e.button) return;
    const wasPlaying = get().playing;
    stop();
    setFrame(frameAt(e.clientX));
    startDrag(
      e,
      (ev) => setFrame(frameAt(ev.clientX)),
      () => {
        if (wasPlaying) void play();
      },
    );
  };

  /** Pulls a frame onto the playhead or a layer edge when it is close. */
  const snapper = (skip: Set<string>) => {
    const { frame } = get();
    const targets = [
      0,
      scene.duration,
      frame,
      frame + 1,
      ...scene.layers.filter((l) => !skip.has(l.id)).flatMap((l) => [l.in, l.out]),
    ];
    const reach = 6 / ppf;
    return (at: number[], delta: number) => {
      let best = delta;
      let dist = reach;
      for (const a of at)
        for (const t of targets) {
          const d = Math.abs(a + delta - t);
          if (d < dist) {
            dist = d;
            best = t - a;
          }
        }
      return Math.round(best);
    };
  };

  const dragBar = (layer: Layer, part: "move" | "in" | "out") => (e: RPointerEvent) => {
    if (e.button) return;
    e.stopPropagation();
    if (e.shiftKey) return select([layer.id], true);
    if (!get().selection.includes(layer.id)) select([layer.id]);
    else set({ keys: [] });
    if (layer.locked) return;
    const ids = new Set(get().selection);
    const from = new Map(
      scene.layers
        .filter((l) => ids.has(l.id) && !l.locked)
        .map((l) => [l.id, { start: l.start, in: l.in, out: l.out }]),
    );
    const snap = snapper(ids);
    startDrag(e, (ev, dx) => {
      const raw = dx / ppf;
      const edges = part === "move" ? [layer.in, layer.out] : [layer[part]];
      const d = ev.altKey ? Math.round(raw) : snap(edges, raw);
      patchLayers(
        [...from.keys()],
        (l) => {
          const o = from.get(l.id)!;
          if (part === "move") shiftLayer(l, o.start + d - l.start);
          else if (part === "in") l.in = Math.min(o.out - 1, o.in + d);
          else l.out = Math.max(o.in + 1, o.out + d);
        },
        "drag-bar",
      );
    });
  };

  const dragKey = (ref: KeyRef, t: number, locked: boolean) => (e: RPointerEvent) => {
    if (e.button) return;
    e.stopPropagation();
    const id = refOf(ref);
    let next = get().keys;
    if (e.shiftKey) next = picked.has(id) ? next.filter((k) => refOf(k) !== id) : [...next, ref];
    else if (!picked.has(id)) next = [ref];
    set({
      keys: next,
      activeProp: { layerId: ref.layerId, path: ref.path },
      ...(get().selection.includes(ref.layerId)
        ? {}
        : { selection: [ref.layerId], activeMask: null }),
    });
    if (locked || e.shiftKey) return;
    const layer = scene.layers.find((l) => l.id === ref.layerId)!;
    const origins = new Map<string, number>();
    for (const l of scene.layers)
      for (const [path, prop] of eachProp(l))
        for (const k of prop.keys)
          if (next.some((r) => r.keyId === k.id && r.path === path)) origins.set(k.id, k.t);
    const snap = snapper(new Set());
    let d = 0;
    startDrag(
      e,
      (ev, dx) => {
        d = ev.altKey ? Math.round(dx / ppf) : snap([t + layer.start], dx / ppf);
        moveKeys(next, origins, d, false);
      },
      (_ev, moved) => {
        if (moved) moveKeys(next, origins, d, true);
      },
    );
  };

  const marquee = (e: RPointerEvent) => {
    if (e.button || e.target !== e.currentTarget) return;
    const root = box.current!;
    const o = root.getBoundingClientRect();
    startDrag(
      e,
      (ev) => {
        setBand({
          x: Math.min(e.clientX, ev.clientX) - o.left + root.scrollLeft,
          y: Math.min(e.clientY, ev.clientY) - o.top + root.scrollTop,
          w: Math.abs(ev.clientX - e.clientX),
          h: Math.abs(ev.clientY - e.clientY),
        });
      },
      (ev, moved) => {
        setBand(null);
        if (!moved) return select([]);
        const [x1, x2] = [Math.min(e.clientX, ev.clientX), Math.max(e.clientX, ev.clientX)];
        const [y1, y2] = [Math.min(e.clientY, ev.clientY), Math.max(e.clientY, ev.clientY)];
        const hit = [...root.querySelectorAll<HTMLElement>("[data-key]")]
          .filter((k) => {
            const r = k.getBoundingClientRect();
            return r.right > x1 && r.left < x2 && r.bottom > y1 && r.top < y2;
          })
          .map((k) => parseRef(k.dataset.key!));
        set({
          keys: ev.shiftKey ? [...get().keys, ...hit.filter((h) => !picked.has(refOf(h)))] : hit,
          selection: [
            ...new Set([...(ev.shiftKey ? get().selection : []), ...hit.map((h) => h.layerId)]),
          ],
        });
      },
    );
  };

  const reorder = (layer: Layer) => (e: RPointerEvent) => {
    if (e.button || (e.target as HTMLElement).closest("button")) return;
    if (e.shiftKey) return select([layer.id], true);
    select([layer.id]);
    let target: number | null = null;
    startDrag(
      e,
      (ev) => {
        const rows = [...box.current!.querySelectorAll<HTMLElement>(".layer")];
        target = rows.findIndex((r) => {
          const b = r.getBoundingClientRect();
          return ev.clientY < b.top + b.height / 2;
        });
        if (target < 0) target = rows.length;
        setDrop(target);
      },
      () => {
        if (target !== null) moveLayerTo(layer.id, target);
        setDrop(null);
      },
    );
  };

  const dragRange = (edge: 0 | 1) => (e: RPointerEvent) => {
    e.stopPropagation();
    startDrag(e, (ev) => {
      const f = Math.round(
        (ev.clientX - box.current!.getBoundingClientRect().left + box.current!.scrollLeft - SIDE) /
          ppf,
      );
      edit((_p, s) => {
        s.range =
          edge === 0
            ? [Math.max(0, Math.min(f, s.range[1] - 1)), s.range[1]]
            : [s.range[0], Math.min(s.duration, Math.max(f, s.range[0] + 1))];
      }, "range");
    });
  };

  return (
    <div className="tracks" ref={box}>
      <div className="inner" style={{ width: Math.max(total, width) }}>
        <div className="ruler" onPointerDown={scrub}>
          <div className="corner">
            {scene.layers.length} layer{scene.layers.length === 1 ? "" : "s"}
          </div>
          <Ruler scene={scene} ppf={ppf} />
          <div
            className="range"
            style={{
              left: SIDE + scene.range[0] * ppf,
              width: (scene.range[1] - scene.range[0]) * ppf,
            }}
          >
            <i onPointerDown={dragRange(0)} title="Loop start" />
            <i onPointerDown={dragRange(1)} title="Loop end" />
          </div>
        </div>
        {!scene.layers.length && (
          <p className="blank">
            This scene is empty. Draw a shape, add text, or drop in images, video and sound.
          </p>
        )}
        {scene.layers.map((l, i) => (
          <div
            key={l.id}
            className={`layer${selection.includes(l.id) ? " sel" : ""}${drop === i ? " drop" : ""}${drop === scene.layers.length && i === scene.layers.length - 1 ? " drop-end" : ""}`}
          >
            <LayerRow
              layer={l}
              ppf={ppf}
              open={!!expanded[l.id]}
              hidden={l.out <= 0 || l.in >= scene.duration}
              onReorder={reorder(l)}
              dragBar={dragBar}
              marquee={marquee}
              parent={scene.layers.find((x) => x.id === l.parentId)?.name}
            />
            {expanded[l.id] &&
              eachProp(l)
                .filter(([, p]) => p.keys.length || p.expr !== undefined)
                .map(([path, prop]) => (
                  <Lane
                    key={path}
                    layer={l}
                    path={path}
                    prop={prop}
                    ppf={ppf}
                    picked={picked}
                    dragKey={dragKey}
                    marquee={marquee}
                  />
                ))}
            {expanded[l.id] &&
              !eachProp(l).some(([, p]) => p.keys.length || p.expr !== undefined) && (
                <div className="lane">
                  <div className="side">
                    <span>Nothing animated yet</span>
                  </div>
                  <div className="track" onPointerDown={marquee}>
                    <em>Click a diamond next to a property to add its first keyframe.</em>
                  </div>
                </div>
              )}
          </div>
        ))}
        <div className="floor" onPointerDown={marquee} />
        <Playhead ppf={ppf} />
        {band && (
          <div
            className="band"
            style={{ left: band.x, top: band.y, width: band.w, height: band.h }}
          />
        )}
      </div>
    </div>
  );
}

const Ruler = memo(function Ruler({ scene, ppf }: { scene: Scene; ppf: number }) {
  const fps = Math.round(scene.fps);
  const steps = [1, 2, 5, 10, fps, fps * 2, fps * 5, fps * 10, fps * 30, fps * 60, fps * 300].sort(
    (a, b) => a - b,
  );
  const major = steps.find((s) => s * ppf >= 64) ?? steps[steps.length - 1];
  const marks = Array.from({ length: Math.floor(scene.duration / major) + 1 }, (_, i) => i * major);
  return (
    <>
      {marks.map((f) => (
        <span key={f} className="mark" style={{ left: SIDE + f * ppf }}>
          {timecode(f, fps).slice(
            f < fps * 60 && major % fps === 0 ? 3 : 0,
            major % fps === 0 ? 5 : undefined,
          )}
          {major % fps === 0 && f < fps * 60 ? "s" : ""}
        </span>
      ))}
    </>
  );
});

const LayerRow = memo(function LayerRow(p: {
  layer: Layer;
  ppf: number;
  open: boolean;
  hidden: boolean;
  parent?: string;
  onReorder: (e: RPointerEvent) => void;
  dragBar: (l: Layer, part: "move" | "in" | "out") => (e: RPointerEvent) => void;
  marquee: (e: RPointerEvent) => void;
}) {
  const { layer: l, ppf } = p;
  const patch = (fn: (l: Layer) => void) => patchLayers([l.id], fn);
  const times = [...new Set(eachProp(l).flatMap(([, x]) => x.keys.map((k) => k.t)))];
  const sounds = l.kind === "audio" || l.kind === "video" || l.kind === "scene";
  return (
    <div className={`row${l.visible ? "" : " faded"}`}>
      <div className="side" onPointerDown={p.onReorder}>
        <IconButton
          icon={p.open ? "open" : "closed"}
          label={p.open ? "Hide keyframes" : "Show keyframes"}
          onClick={() => set((s) => ({ expanded: { ...s.expanded, [l.id]: !p.open } }))}
        />
        <span className={`kind ${l.kind}`} title={KIND_LABEL[l.kind]}>
          <Icon name={kindIcon(l.kind)} />
        </span>
        <span className="title" title={p.parent ? `${l.name}, follows ${p.parent}` : l.name}>
          {l.name}
        </span>
        {sounds && (
          <IconButton
            icon={l.muted ? "mute" : "sound"}
            label="Sound"
            on={!l.muted}
            onClick={() =>
              patch((x) => {
                x.muted = !x.muted;
              })
            }
          />
        )}
        {isVisual(l) && (
          <IconButton
            icon={l.visible ? "eye" : "hidden"}
            label="Visible"
            on={l.visible}
            onClick={() =>
              patch((x) => {
                x.visible = !x.visible;
              })
            }
          />
        )}
        <IconButton
          icon="solo"
          label="Solo"
          on={l.solo}
          onClick={() =>
            patch((x) => {
              x.solo = !x.solo;
            })
          }
        />
        <IconButton
          icon={l.locked ? "lock" : "unlock"}
          label="Lock"
          on={l.locked}
          onClick={() =>
            patch((x) => {
              x.locked = !x.locked;
            })
          }
        />
      </div>
      <div className="track" onPointerDown={p.marquee}>
        <div
          className={`clip ${l.kind}`}
          style={{ left: l.in * ppf, width: Math.max(3, (l.out - l.in) * ppf) }}
          onPointerDown={p.dragBar(l, "move")}
        >
          <i className="grip" onPointerDown={p.dragBar(l, "in")} />
          {!p.open &&
            times.map((t) => <b key={t} style={{ left: (t + l.start - l.in + 0.5) * ppf }} />)}
          <i className="grip end" onPointerDown={p.dragBar(l, "out")} />
        </div>
      </div>
    </div>
  );
});

function Lane({
  layer: l,
  path,
  prop,
  ppf,
  picked,
  dragKey,
  marquee,
}: {
  layer: Layer;
  path: string;
  prop: Prop;
  ppf: number;
  picked: Set<string>;
  dragKey: (r: KeyRef, t: number, locked: boolean) => (e: RPointerEvent) => void;
  marquee: (e: RPointerEvent) => void;
}) {
  const active = useStore((s) => s.activeProp?.layerId === l.id && s.activeProp.path === path);
  const label = labelFor(l, path);
  return (
    <div className={`lane${active ? " active" : ""}`}>
      <div className="side">
        <button
          type="button"
          className="link"
          title="Select every keyframe of this property"
          onClick={() =>
            set({
              activeProp: { layerId: l.id, path },
              selection: [l.id],
              activeMask: null,
              keys: prop.keys.map((k) => ({ layerId: l.id, path, keyId: k.id })),
            })
          }
        >
          {label}
        </button>
        {prop.expr !== undefined && <code title={prop.expr}>{prop.expr}</code>}
      </div>
      <div className="track" onPointerDown={marquee}>
        {prop.keys.slice(1).map((k, i) => (
          <span
            key={k.id}
            className={`span${prop.keys[i].hold ? " hold" : ""}`}
            style={{
              left: (prop.keys[i].t + l.start + 0.5) * ppf,
              width: (k.t - prop.keys[i].t) * ppf,
            }}
          />
        ))}
        {prop.keys.map((k) => {
          const ref = { layerId: l.id, path, keyId: k.id };
          const id = refOf(ref);
          return (
            <button
              type="button"
              key={k.id}
              data-key={id}
              className={`key${picked.has(id) ? " on" : ""}${k.hold ? " hold" : ""}`}
              style={{ left: (k.t + l.start + 0.5) * ppf }}
              aria-label={`${label} keyframe at frame ${k.t + l.start}`}
              aria-pressed={picked.has(id)}
              onPointerDown={dragKey(ref, k.t, l.locked)}
              onDoubleClick={() => setFrame(k.t + l.start)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  set({ keys: [ref], activeProp: { layerId: l.id, path }, selection: [l.id] });
                }
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

import { IconButton } from "@willasuite/ui";
import {
  Copy,
  Eye,
  EyeOff,
  FolderDown,
  ImagePlus,
  Lock,
  Plus,
  SlidersHorizontal,
  Trash2,
  VenetianMask,
} from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { ADJUSTMENT_TYPES, ADJUSTMENTS } from "../engine/adjustments";
import { ctxOf } from "../engine/canvas";
import { applyMask, renderInto } from "../engine/compositor";
import { scale } from "../engine/geometry";
import type { Layer } from "../engine/types";
import { placeDialog } from "../io/files";
import {
  addAdjustment,
  addEmptyLayer,
  addMask,
  deleteLayer,
  duplicateLayer,
  mergeDown,
  moveLayer,
  selectLayerShape,
  toggleMask,
  updateLayer,
} from "../state/actions";
import { setActiveLayer, useSession } from "../state/store";

/** A small picture of a layer, or of its mask. Redraws only when the layer object changes. */
const Thumb = memo(function Thumb({
  layer,
  w,
  h,
  mask,
}: {
  layer: Layer;
  w: number;
  h: number;
  mask?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null),
    k = 68 / Math.max(w, h),
    tw = Math.max(1, Math.round(w * k)),
    th = Math.max(1, Math.round(h * k));
  useEffect(() => {
    const c = ctxOf(ref.current!),
      m = scale(tw / w, th / h);
    c.clearRect(0, 0, tw, th);
    if (mask && layer.mask) {
      c.fillStyle = "#fff";
      c.fillRect(0, 0, tw, th);
      applyMask(c, tw, th, { ...layer.mask, enabled: true }, m);
      c.globalCompositeOperation = "destination-over";
      c.fillStyle = "#000";
      c.fillRect(0, 0, tw, th);
      c.globalCompositeOperation = "source-over";
    } else
      renderInto(
        c,
        [{ ...layer, mask: null, clipped: false, visible: true, opacity: 1, blend: "normal" }],
        m,
        { x: 0, y: 0, w: tw, h: th },
      );
  }, [layer, w, h, mask, tw, th]);
  return (
    // biome-ignore lint/a11y/noAriaHiddenOnFocusable: a canvas without tabindex takes no focus.
    <canvas
      ref={ref}
      width={tw}
      height={th}
      className={mask ? "thumb-mask" : "thumb"}
      aria-hidden="true"
    />
  );
});

function Row({
  layer,
  index,
  w,
  h,
  active,
  editMask,
  drop,
  onDrop,
}: {
  layer: Layer;
  index: number;
  w: number;
  h: number;
  active: boolean;
  editMask: boolean;
  drop: number | null;
  onDrop: (at: number | null, commit?: string) => void;
}) {
  const [renaming, setRenaming] = useState(false);
  return (
    <li
      className={`layer ${active ? "is-active" : ""} ${layer.visible ? "" : "is-hidden"} ${layer.clipped ? "is-clipped" : ""} ${drop === index + 1 ? "drop-above" : ""} ${drop === 0 && index === 0 ? "drop-below" : ""}`}
      draggable={!renaming}
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-willashop-layer", layer.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("application/x-willashop-layer")) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        onDrop(e.clientY < r.top + r.height / 2 ? index + 1 : index);
      }}
      onDrop={(e) => {
        const id = e.dataTransfer.getData("application/x-willashop-layer");
        if (id) {
          e.preventDefault();
          e.stopPropagation();
          onDrop(drop, id);
        }
      }}
    >
      <button
        type="button"
        className="layer-eye"
        aria-label={`${layer.visible ? "Hide" : "Show"} ${layer.name}`}
        title={layer.visible ? "Hide" : "Show"}
        onClick={() =>
          updateLayer(layer.id, layer.visible ? "Hide layer" : "Show layer", {
            visible: !layer.visible,
          })
        }
      >
        {layer.visible ? <Eye /> : <EyeOff />}
      </button>
      <button
        type="button"
        className={`layer-pic ${active && !editMask ? "is-target" : ""}`}
        aria-label={`Edit ${layer.name}`}
        title={
          layer.kind === "adjustment"
            ? ADJUSTMENTS[layer.adjustment].label
            : "Ctrl-click to select its shape"
        }
        onClick={(e) => {
          if (e.ctrlKey || e.metaKey) selectLayerShape(layer.id);
          else setActiveLayer(layer.id);
        }}
      >
        {layer.kind === "adjustment" ? <SlidersHorizontal /> : <Thumb layer={layer} w={w} h={h} />}
      </button>
      {layer.mask && (
        <button
          type="button"
          className={`layer-pic ${active && editMask ? "is-target" : ""} ${layer.mask.enabled ? "" : "is-off"}`}
          aria-label={`Edit mask of ${layer.name}`}
          title="Edit the mask. Shift-click turns it on or off."
          onClick={(e) => (e.shiftKey ? toggleMask(layer.id) : setActiveLayer(layer.id, true))}
        >
          <Thumb layer={layer} w={w} h={h} mask />
        </button>
      )}
      {renaming ? (
        <input
          type="text"
          className="layer-rename"
          aria-label="Layer name"
          defaultValue={layer.name}
          ref={(el) => el?.focus()}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => {
            const n = e.target.value.trim();
            if (n && n !== layer.name) updateLayer(layer.id, "Rename layer", { name: n });
            setRenaming(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              e.currentTarget.value = layer.name;
              e.currentTarget.blur();
            }
          }}
        />
      ) : (
        <button
          type="button"
          className="layer-name"
          aria-current={active}
          title="Double-click to rename"
          onClick={() => setActiveLayer(layer.id)}
          onDoubleClick={() => setRenaming(true)}
        >
          {layer.name}
        </button>
      )}
      {layer.locked && (
        <button
          type="button"
          className="layer-lock"
          aria-label={`Unlock ${layer.name}`}
          title="Unlock"
          onClick={() => updateLayer(layer.id, "Unlock layer", { locked: false })}
        >
          <Lock />
        </button>
      )}
    </li>
  );
}

export function LayersPanel() {
  const d = useSession((s) => s.state)!,
    editMask = useSession((s) => s.editMask)!,
    [drop, setDrop] = useState<number | null>(null),
    menu = useRef<HTMLDivElement>(null);
  const onDrop = (at: number | null, id?: string) => {
    if (!id) {
      setDrop(at);
      return;
    }
    if (at !== null) {
      const from = d.layers.findIndex((l) => l.id === id);
      moveLayer(id, from < at ? at - 1 : at);
    }
    setDrop(null);
  };
  return (
    <section className="layers" aria-label="Layers">
      <header className="section-head">
        <h2>Layers</h2>
        <span>
          <IconButton label="New layer" onClick={addEmptyLayer}>
            <Plus />
          </IconButton>
          <IconButton label="Place an image" onClick={() => void placeDialog()}>
            <ImagePlus />
          </IconButton>
          <IconButton label="Add an adjustment" popoverTarget="add-adjustment">
            <SlidersHorizontal />
          </IconButton>
        </span>
        <div ref={menu} id="add-adjustment" popover="auto" className="popover menu-pop">
          {ADJUSTMENT_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                menu.current?.hidePopover();
                addAdjustment(t);
              }}
            >
              {ADJUSTMENTS[t].label}
            </button>
          ))}
        </div>
      </header>
      <ul
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null);
        }}
        onDragEnd={() => setDrop(null)}
      >
        {d.layers
          .map((l, i) => (
            <Row
              key={l.id}
              layer={l}
              index={i}
              w={d.width}
              h={d.height}
              active={l.id === d.activeId}
              editMask={editMask}
              drop={drop}
              onDrop={onDrop}
            />
          ))
          .reverse()}
      </ul>
      <footer>
        <IconButton label="Add mask" onClick={addMask}>
          <VenetianMask />
        </IconButton>
        <IconButton label="Duplicate layer" onClick={duplicateLayer}>
          <Copy />
        </IconButton>
        <IconButton label="Merge down" onClick={mergeDown}>
          <FolderDown />
        </IconButton>
        <IconButton label="Delete layer" onClick={() => deleteLayer()}>
          <Trash2 />
        </IconButton>
      </footer>
    </section>
  );
}

export function HistoryPanel({ jump }: { jump: (by: number) => void }) {
  const h = useSession((s) => s.history)!,
    now = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    now.current?.scrollIntoView({ block: "nearest" });
  }, [h]);
  return (
    <section className="history" aria-label="History">
      <header className="section-head">
        <h2>History</h2>
      </header>
      <ol>
        <li>
          <button
            type="button"
            ref={h.past.length ? undefined : now}
            aria-current={!h.past.length}
            onClick={() => jump(-h.past.length)}
          >
            Opened
          </button>
        </li>
        {/* biome-ignore-start lint/suspicious/noArrayIndexKey: steps are identified by their position. */}
        {h.past.map((e, i) => (
          <li key={i}>
            <button
              type="button"
              ref={i === h.past.length - 1 ? now : undefined}
              aria-current={i === h.past.length - 1}
              onClick={() => jump(i + 1 - h.past.length)}
            >
              {e.label}
            </button>
          </li>
        ))}
        {h.future.map((e, i) => (
          <li key={`f${i}`}>
            <button type="button" className="is-undone" onClick={() => jump(i + 1)}>
              {e.label}
            </button>
          </li>
        ))}
        {/* biome-ignore-end lint/suspicious/noArrayIndexKey: see above. */}
      </ol>
    </section>
  );
}

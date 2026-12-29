import { IconButton } from "@willasuite/ui";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Folder,
  FolderDown,
  FolderPlus,
  ImagePlus,
  Lock,
  Plus,
  SlidersHorizontal,
  Trash2,
  VenetianMask,
} from "lucide-react";
import { type CSSProperties, memo, useEffect, useRef, useState } from "react";
import { ADJUSTMENT_TYPES, ADJUSTMENTS } from "../engine/adjustments";
import { ctxOf } from "../engine/canvas";
import { applyMask, renderInto } from "../engine/compositor";
import { scale } from "../engine/geometry";
import { type Node as LayerNode, toTree } from "../engine/tree";
import type { Layer } from "../engine/types";
import { placeDialog } from "../io/files";
import {
  addAdjustment,
  addEmptyLayer,
  addMask,
  type Drop,
  deleteLayer,
  duplicateLayer,
  groupLayers,
  mergeDown,
  moveLayer,
  selectLayerShape,
  toggleMask,
  updateLayer,
} from "../state/actions";
import { setActiveLayer, setPicked, toggleClosed, togglePicked, useSession } from "../state/store";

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
  depth,
  open,
  w,
  h,
  active,
  picked,
  editMask,
  drop,
  onRange,
  onDrop,
}: {
  layer: Layer;
  depth: number;
  /** For groups: whether the layers inside are listed. */
  open: boolean;
  w: number;
  h: number;
  active: boolean;
  picked: boolean;
  editMask: boolean;
  drop: Drop["where"] | null;
  onRange: (id: string) => void;
  onDrop: (at: Drop | null, commit?: string) => void;
}) {
  const [renaming, setRenaming] = useState(false),
    group = layer.kind === "group";
  return (
    <li
      className={`layer ${active ? "is-active" : ""} ${layer.visible ? "" : "is-hidden"} ${layer.clipped ? "is-clipped" : ""} ${picked ? "is-picked" : ""} ${drop ? `drop-${drop}` : ""}`}
      style={{ "--depth": depth } as CSSProperties}
      draggable={!renaming}
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-willashop-layer", layer.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("application/x-willashop-layer")) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect(),
          y = (e.clientY - r.top) / r.height;
        // The place just under an open group's row is the top of what is inside it.
        const where: Drop["where"] = group
          ? y < 0.3
            ? "above"
            : y < 0.7 || open
              ? "into"
              : "below"
          : y < 0.5
            ? "above"
            : "below";
        onDrop({ id: layer.id, where });
      }}
      onDrop={(e) => {
        const id = e.dataTransfer.getData("application/x-willashop-layer");
        if (id) {
          e.preventDefault();
          e.stopPropagation();
          onDrop(drop && { id: layer.id, where: drop }, id);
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
      {group && (
        <button
          type="button"
          className="layer-fold"
          aria-expanded={open}
          aria-label={`Layers in ${layer.name}`}
          title={open ? "Fold" : "Unfold"}
          onClick={() => toggleClosed(layer.id)}
        >
          {open ? <ChevronDown /> : <ChevronRight />}
        </button>
      )}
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
        {group ? (
          <Folder />
        ) : layer.kind === "adjustment" ? (
          <SlidersHorizontal />
        ) : (
          <Thumb layer={layer} w={w} h={h} />
        )}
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
          title="Double-click to rename. Ctrl-click or Shift-click to pick several."
          onClick={(e) => {
            if (e.shiftKey) onRange(layer.id);
            else if (e.ctrlKey || e.metaKey) togglePicked(layer.id);
            else setActiveLayer(layer.id);
          }}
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
    picked = useSession((s) => s.picked)!,
    closed = useSession((s) => s.closed)!,
    [drop, setDrop] = useState<Drop | null>(null),
    menu = useRef<HTMLDivElement>(null);
  const rows: { layer: Layer; depth: number }[] = [];
  const list = (nodes: LayerNode[], depth: number) => {
    for (const { layer, children } of [...nodes].reverse()) {
      rows.push({ layer, depth });
      if (!closed.includes(layer.id)) list(children, depth + 1);
    }
  };
  list(toTree(d.layers), 0);
  const onRange = (id: string) => {
    const at = (x: string | null) => rows.findIndex((r) => r.layer.id === x),
      [a, b] = [Math.max(0, at(d.activeId)), at(id)].sort((x, y) => x - y);
    setPicked(rows.slice(a, b + 1).flatMap((r) => (r.layer.id === d.activeId ? [] : [r.layer.id])));
  };
  const onDrop = (at: Drop | null, id?: string) => {
    if (!id) {
      setDrop(at);
      return;
    }
    if (at) moveLayer(id, at);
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
        {rows.map(({ layer: l, depth }) => (
          <Row
            key={l.id}
            layer={l}
            depth={depth}
            open={!closed.includes(l.id)}
            w={d.width}
            h={d.height}
            active={l.id === d.activeId}
            picked={picked.includes(l.id)}
            editMask={editMask}
            drop={drop?.id === l.id ? drop.where : null}
            onRange={onRange}
            onDrop={onDrop}
          />
        ))}
      </ul>
      <footer>
        <IconButton label="Add mask" onClick={addMask}>
          <VenetianMask />
        </IconButton>
        <IconButton label="Group layers" onClick={groupLayers}>
          <FolderPlus />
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

import { IconButton, Panel } from "@willasuite/ui";
import { useState } from "react";
import { isLayer } from "../model/tree";
import type { Node } from "../model/types";
import {
  addLayer,
  deleteLayer,
  deleteSelection,
  moveInTree,
  patchNode,
  toggleFlag,
} from "../state/actions";
import { get, select, set, useStore } from "../state/store";
import { Icon } from "./icons";
import { Chip } from "./PaintEditor";

type Where = "above" | "below" | "inside";
let dragged: string[] = [];

const Row = ({
  n,
  depth,
  shut,
  onFold,
}: {
  n: Node;
  depth: number;
  shut: boolean;
  onFold(): void;
}) => {
  const picked = useStore((s) => s.sel.includes(n.id)),
    active = useStore((s) => depth === 0 && s.layer === n.id);
  const [naming, setNaming] = useState(false),
    [drop, setDrop] = useState<Where | null>(null);
  const whereAt = (e: React.DragEvent): Where => {
    const r = e.currentTarget.getBoundingClientRect(),
      y = (e.clientY - r.top) / r.height;
    const layers = dragged.every((id) => isLayer(get().doc, id));
    if (n.type === "group" && !layers && (depth === 0 || (y > 0.25 && y < 0.75))) return "inside";
    return y < 0.5 ? "above" : "below";
  };
  const click = (e: React.MouseEvent) => {
    const s = get();
    if (depth === 0 && !e.shiftKey) set({ layer: n.id, sel: [], anchors: [], scope: null });
    else if (e.shiftKey || e.metaKey || e.ctrlKey)
      select(
        picked
          ? s.sel.filter((id) => id !== n.id)
          : [...s.sel.filter((id) => !isLayer(s.doc, id)), n.id],
      );
    else {
      set({ scope: null });
      if (!n.locked) select([n.id]);
    }
  };
  const done = (e: { currentTarget: HTMLInputElement }) => {
    const name = e.currentTarget.value.trim();
    if (name && name !== n.name) patchNode(n.id, { name });
    setNaming(false);
  };
  return (
    <div
      className={`layer${picked ? " picked" : ""}${active ? " active" : ""}${drop ? ` drop-${drop}` : ""}${n.visible ? "" : " off"}`}
      role="treeitem"
      aria-selected={picked || active}
      aria-level={depth + 1}
      aria-expanded={n.type === "group" ? !shut : undefined}
      tabIndex={0}
      style={{ paddingLeft: 6 + depth * 14 }}
      draggable={!naming}
      onClick={click}
      onDoubleClick={() => setNaming(true)}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === "F2")) {
          e.preventDefault();
          e.stopPropagation();
          setNaming(true);
        }
      }}
      onDragStart={(e) => {
        const { sel } = get();
        dragged = sel.includes(n.id) ? sel : [n.id];
        e.dataTransfer.setData("text/plain", n.name);
        e.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(e) => {
        if (!dragged.length) return;
        e.preventDefault();
        e.stopPropagation();
        setDrop(whereAt(e));
      }}
      onDragLeave={() => setDrop(null)}
      onDragEnd={() => {
        dragged = [];
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (dragged.length) moveInTree(dragged, n.id, whereAt(e));
        dragged = [];
        setDrop(null);
      }}
    >
      {n.type === "group" ? (
        <button
          type="button"
          className={`fold${shut ? "" : " open"}`}
          aria-label={shut ? "Open" : "Close"}
          onClick={(e) => {
            e.stopPropagation();
            onFold();
          }}
        >
          <Icon name="caret" />
        </button>
      ) : (
        <span className="fold" />
      )}
      {depth > 0 &&
        (n.type === "group" ? (
          <Icon name={n.clip ? "clip" : "group"} />
        ) : n.type === "image" ? (
          <Icon name="image" />
        ) : n.type === "text" ? (
          <Icon name="text" />
        ) : (
          <Chip
            paint={n.style.fill.type === "none" ? n.style.stroke : n.style.fill}
            ring={n.style.fill.type === "none"}
          />
        ))}
      {naming ? (
        <input
          type="text"
          ref={(el) => el?.focus()}
          defaultValue={n.name}
          aria-label="Name"
          onFocus={(e) => e.target.select()}
          onBlur={done}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") done(e);
            if (e.key === "Escape") setNaming(false);
          }}
        />
      ) : (
        <span className="layer-name">{n.name}</span>
      )}
      <button
        type="button"
        className={`flag${n.locked ? " on" : ""}`}
        aria-label={n.locked ? "Unlock" : "Lock"}
        title={n.locked ? "Unlock" : "Lock"}
        onClick={(e) => {
          e.stopPropagation();
          toggleFlag([n.id], "locked");
        }}
      >
        <Icon name={n.locked ? "lock" : "unlock"} />
      </button>
      <button
        type="button"
        className={`flag${n.visible ? "" : " on"}`}
        aria-label={n.visible ? "Hide" : "Show"}
        title={n.visible ? "Hide" : "Show"}
        onClick={(e) => {
          e.stopPropagation();
          toggleFlag([n.id], "visible");
        }}
      >
        <Icon name={n.visible ? "eye" : "eyeOff"} />
      </button>
    </div>
  );
};

const LIMIT = 500;
export const Layers = () => {
  const doc = useStore((s) => s.doc),
    sel = useStore((s) => s.sel),
    layer = useStore((s) => s.layer);
  // Layers start open and groups start closed. This holds the ones that were switched.
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const rows: { n: Node; depth: number; shut: boolean }[] = [];
  let hidden = 0;
  const holds = (n: Node): boolean =>
    n.type === "group" && n.children.some((c) => sel.includes(c.id) || holds(c));
  const add = (list: Node[], depth: number) => {
    for (let i = list.length - 1; i >= 0; i--) {
      if (rows.length >= LIMIT) {
        hidden++;
        continue;
      }
      const n = list[i],
        shut =
          n.type === "group" && (depth === 0) === flipped.has(n.id) && !(depth > 0 && holds(n));
      rows.push({ n, depth, shut });
      if (n.type === "group" && !shut) add(n.children, depth + 1);
    }
  };
  add(doc.layers, 0);
  const fold = (id: string) =>
    setFlipped((f) => {
      const s = new Set(f);
      if (!s.delete(id)) s.add(id);
      return s;
    });
  return (
    <Panel
      title="Layers"
      className="layers"
      actions={
        <span className="row">
          <IconButton label="New layer" onClick={addLayer}>
            <Icon name="plus" />
          </IconButton>
          <IconButton
            label={sel.length ? "Delete selection" : "Delete layer"}
            onClick={() => (sel.length ? deleteSelection() : deleteLayer(layer))}
          >
            <Icon name="trash" />
          </IconButton>
        </span>
      }
    >
      <div className="layer-list" role="tree" aria-label="Layers">
        {rows.map((r) => (
          <Row key={r.n.id} {...r} onFold={() => fold(r.n.id)} />
        ))}
        {hidden > 0 && (
          <p className="note">
            Some objects are not listed. Close a layer or group to see the rest.
          </p>
        )}
      </div>
    </Panel>
  );
};

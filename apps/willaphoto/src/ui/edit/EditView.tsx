import { Button, IconButton } from "@willasuite/ui";
import {
  Columns2,
  Copy,
  Crop,
  Eraser,
  Info,
  Palette,
  SlidersHorizontal,
  SquareDashed,
} from "lucide-react";
import { useEffect, useState } from "react";
import { histogram } from "../../engine/auto";
import type { Engine } from "../../engine/engine";
import { noAmounts, parts, same, startOf } from "../../model/edits";
import { nameOf, shotText } from "../../model/library";
import type { Edits, Photo } from "../../model/types";
import { setTool } from "../../state/actions";
import { currentPhoto, editsOf, type Look, set, type Tool, useApp } from "../../state/store";
import { keysFor, matchPicked, run } from "../commands";
import { Details } from "../library/Info";
import { useNeighbors } from "../library/Look";
import { Flags, Stars } from "../marks";
import { drag } from "../stage/drag";
import { Stage } from "../stage/Stage";
import { Adjust } from "./Adjust";
import { setStageEngine } from "./engine";
import { Filmstrip } from "./Filmstrip";
import { Histogram } from "./Histogram";
import { CropTool, HealTool, MaskTool, PickTool } from "./overlays";
import { CropPanel, HealPanel, LookPanel, MaskPanel } from "./Tools";

const tools: { id: Tool; name: string; command: string; icon: typeof Crop }[] = [
  { id: "adjust", name: "Adjust", command: "Adjust tools", icon: SlidersHorizontal },
  { id: "crop", name: "Crop", command: "Crop tools", icon: Crop },
  { id: "masks", name: "Masks", command: "Masks tools", icon: SquareDashed },
  { id: "heal", name: "Repair", command: "Repair tools", icon: Eraser },
  { id: "presets", name: "Looks", command: "Looks tools", icon: Palette },
  { id: "info", name: "Details", command: "Details tools", icon: Info },
];

/** The photo without edits, but cropped the same way so that the two can be compared. */
const beforeOf = (photo: Photo, e: Edits): Edits => ({
  ...startOf(photo.raw),
  ...(Object.fromEntries(parts.crop.keys.map((k) => [k, e[k]])) as Partial<Edits>),
  distortion: e.distortion,
});

const onLook = (look: Look) => set({ look });

function Panel({ photo, edits, tool }: { photo: Photo; edits: Edits; tool: Tool }) {
  const shared = { photo, edits };
  switch (tool) {
    case "adjust":
      return <Adjust {...shared} />;
    case "crop":
      return <CropPanel {...shared} />;
    case "masks":
      return <MaskPanel {...shared} />;
    case "heal":
      return <HealPanel {...shared} />;
    case "presets":
      return <LookPanel {...shared} />;
    case "info":
      return <Details photos={[photo]} />;
  }
}

export function EditView() {
  const photo = useApp(currentPhoto),
    live = useApp((s) => s.live),
    tool = useApp((s) => s.tool),
    look = useApp((s) => s.look),
    before = useApp((s) => s.before),
    clipping = useApp((s) => s.clipping),
    trying = useApp((s) => s.trying),
    picking = useApp((s) => s.picking),
    maskId = useApp((s) => s.mask),
    red = useApp((s) => s.brush.red),
    others = useApp((s) => s.selected.length - 1),
    [split, setSplit] = useState(0.5);
  useNeighbors(photo?.id);
  useEffect(
    () => () => {
      setStageEngine(null);
      set({ histogram: null });
    },
    [],
  );
  if (!photo)
    return (
      <div className="edit">
        <p className="hint">There is no photo here to edit.</p>
      </div>
    );
  const edits = live?.id === photo.id ? live.edits : editsOf(useApp.getState(), photo),
    shown = before === "on" ? beforeOf(photo, edits) : trying ? { ...edits, ...trying } : edits,
    mask = tool === "masks" ? edits.masks.find((m) => m.id === maskId) : undefined,
    // A new mask does nothing yet, so its shape has to be visible.
    showMask = mask && (red || same(mask.amounts, noAmounts)) ? mask.id : null,
    onDrawn = (engine: Engine) => {
      setStageEngine(engine);
      set({
        histogram: histogram(engine.small(shown, 256).data),
        kelvin: engine.source?.kelvin ?? 0,
      });
    };
  return (
    <div className="edit">
      <div className="edit-main">
        <Stage
          photo={photo}
          edits={shown}
          look={look}
          onLook={onLook}
          cropping={tool === "crop"}
          margin={tool === "crop" ? 46 : 22}
          options={{ clipping, showMask }}
          versus={before === "split" ? { edits: beforeOf(photo, edits), at: split } : null}
          onDrawn={onDrawn}
        >
          {(space, engine) => {
            const shared = { space, engine, edits };
            if (picking) return <PickTool {...shared} />;
            if (before === "split")
              return (
                <div
                  className="split"
                  onPointerDown={(e) => {
                    const r = e.currentTarget.getBoundingClientRect(),
                      to = (x: number) =>
                        setSplit(
                          Math.min(1, Math.max(0, (x - r.left - space.box.x) / space.box.w)),
                        );
                    to(e.clientX);
                    drag(e, { move: (_x, _y, m) => to(m.clientX) });
                  }}
                >
                  <i
                    style={{
                      left: space.box.x + space.box.w * split,
                      top: space.box.y,
                      height: space.box.h,
                    }}
                  />
                  <b style={{ left: space.box.x + 10, top: space.box.y + 10 }}>Before</b>
                  <b style={{ left: space.box.x + space.box.w - 52, top: space.box.y + 10 }}>
                    After
                  </b>
                </div>
              );
            if (before === "on") return null;
            if (tool === "crop") return <CropTool {...shared} />;
            if (tool === "masks" && mask) return <MaskTool {...shared} />;
            if (tool === "heal") return <HealTool {...shared} />;
            return null;
          }}
        </Stage>
        <div className="edit-bar">
          <Stars value={photo.rating} />
          <Flags value={photo.flag} />
          <span className="what">
            {nameOf(photo.path)}
            {photo.version > 0 && ` (version ${photo.version + 1})`}
            <small>{shotText(photo)}</small>
          </span>
          {others > 0 && (
            <Button onClick={matchPicked}>
              Match {others === 1 ? "1 other photo" : `${others} other photos`}
            </Button>
          )}
          <IconButton
            label={`Another version (${keysFor("Another version")})`}
            onClick={() => run("Another version")}
          >
            <Copy />
          </IconButton>
          <IconButton
            label={`Before and after (${keysFor("Before and after side by side")})`}
            pressed={before === "split"}
            onClick={() => run("Before and after side by side")}
          >
            <Columns2 />
          </IconButton>
          <div className="zoom">
            <button
              type="button"
              aria-pressed={look.zoom === 0}
              onClick={() => onLook({ zoom: 0, x: 0.5, y: 0.5 })}
            >
              Fit
            </button>
            <button
              type="button"
              aria-pressed={look.zoom === 1}
              onClick={() => onLook({ ...look, zoom: 1 })}
            >
              {look.zoom && look.zoom !== 1 ? `${Math.round(look.zoom * 100)}%` : "100%"}
            </button>
          </div>
        </div>
        <Filmstrip />
      </div>
      <aside className="side edit-side" aria-label="Editing">
        <Histogram />
        <div className="edit-panel" key={`${tool}${tool === "info" ? photo.id : ""}`}>
          <Panel photo={photo} edits={edits} tool={tool} />
        </div>
      </aside>
      <div className="rail" role="toolbar" aria-label="Tools" aria-orientation="vertical">
        {tools.map(({ id, name, command, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={tool === id}
            title={`${name} (${keysFor(command)})`}
            onClick={() => setTool(id)}
          >
            <Icon aria-hidden="true" />
            <span>{name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

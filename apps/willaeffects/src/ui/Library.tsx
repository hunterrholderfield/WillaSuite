import { useState } from "react";
import { EFFECTS } from "../engine/effects";
import { MOVES } from "../engine/factory";
import { media } from "../engine/media";
import type { Asset } from "../engine/types";
import {
  addAssetLayer,
  addEffect,
  addScene,
  addSceneLayer,
  applyMove,
  deleteScene,
  removeAsset,
} from "../state/actions";
import { importMedia } from "../state/document";
import { openScene, useStore } from "../state/store";
import { Icon, IconButton } from "./controls";

type Tab = "project" | "effects" | "moves";
const TABS: [Tab, string][] = [
  ["project", "Project"],
  ["effects", "Effects"],
  ["moves", "Moves"],
];

export function Library() {
  const [tab, setTab] = useState<Tab>("project");
  return (
    <aside className="library" aria-label="Library">
      <div className="tabs" role="tablist">
        {TABS.map(([id, label]) => (
          <button
            type="button"
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "project" ? <ProjectTab /> : tab === "effects" ? <EffectsTab /> : <MovesTab />}
    </aside>
  );
}

function ProjectTab() {
  const project = useStore((s) => s.project);
  return (
    <div className="scroll">
      <div className="bar">
        <h3>Scenes</h3>
        <IconButton icon="plus" label="New scene" onClick={addScene} />
      </div>
      {project.scenes.map((s) => {
        const here = s.id === project.activeSceneId;
        return (
          <div key={s.id} className={`item${here ? " here" : ""}`}>
            <Icon name="scene" />
            <button
              type="button"
              className="main"
              aria-current={here}
              onClick={() => openScene(s.id)}
            >
              <b>{s.name}</b>
              <small>
                {s.width} × {s.height}, {(s.duration / s.fps).toFixed(1)}s
              </small>
            </button>
            {!here && (
              <IconButton
                icon="plus"
                label={`Add ${s.name} to this scene`}
                onClick={() => addSceneLayer(s.id)}
              />
            )}
            {project.scenes.length > 1 && (
              <IconButton
                icon="trash"
                label={`Delete ${s.name}`}
                onClick={() => deleteScene(s.id)}
              />
            )}
          </div>
        );
      })}
      <div className="bar">
        <h3>Files</h3>
        <IconButton
          icon="plus"
          label="Import files"
          keys="Ctrl I"
          onClick={() => void importMedia()}
        />
      </div>
      {project.assets.map((a) => (
        <div key={a.id} className="item">
          <Thumb asset={a} />
          <button
            type="button"
            className="main"
            title="Add to the scene"
            onClick={() => addAssetLayer(a)}
          >
            <b>{a.name}</b>
            <small>
              {a.width ? `${a.width} × ${a.height}` : "Sound"}
              {a.duration ? `, ${a.duration.toFixed(1)}s` : ""}
            </small>
          </button>
          <IconButton icon="trash" label={`Remove ${a.name}`} onClick={() => removeAsset(a.id)} />
        </div>
      ))}
      {!project.assets.length && (
        <button type="button" className="dropzone" onClick={() => void importMedia(true)}>
          Import images, video or sound<small>or drop files on the preview</small>
        </button>
      )}
    </div>
  );
}

function Thumb({ asset }: { asset: Asset }) {
  const url = media.get(asset.id)?.url;
  if (!url || asset.type === "audio") return <Icon name="audio" />;
  return asset.type === "image" ? (
    <img className="thumb" src={url} alt="" />
  ) : (
    <video className="thumb" src={url} muted preload="metadata" />
  );
}

function EffectsTab() {
  const [find, setFind] = useState("");
  const hits = EFFECTS.filter((e) =>
    `${e.label} ${e.group}`.toLowerCase().includes(find.trim().toLowerCase()),
  );
  return (
    <>
      <input
        className="find"
        type="search"
        placeholder="Find an effect"
        aria-label="Find an effect"
        value={find}
        onChange={(e) => setFind(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <div className="scroll">
        {[...new Set(hits.map((e) => e.group))].map((g) => (
          <section key={g}>
            <div className="bar">
              <h3>{g}</h3>
            </div>
            <div className="chips">
              {hits
                .filter((e) => e.group === g)
                .map((e) => (
                  <button type="button" key={e.type} onClick={() => addEffect(e.type)}>
                    {e.label}
                  </button>
                ))}
            </div>
          </section>
        ))}
        {!hits.length && <p className="note">No effect matches that.</p>}
      </div>
    </>
  );
}

function MovesTab() {
  return (
    <div className="scroll">
      <p className="note">
        One click animates the selected layers from the playhead. The keyframes are ordinary ones
        that you can change.
      </p>
      {MOVES.map((m) => (
        <button type="button" key={m.id} className="move" onClick={() => applyMove(m.id)}>
          <span className={`demo ${m.id}`} aria-hidden="true">
            <i />
          </span>
          <span>
            <b>{m.label}</b>
            <small>{m.hint}</small>
          </span>
        </button>
      ))}
    </div>
  );
}

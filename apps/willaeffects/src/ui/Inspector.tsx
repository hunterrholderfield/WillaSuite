import { useState } from "react";
import { evalProp, findProp, segmentProgress } from "../engine/anim";
import {
  BLENDS,
  FONTS,
  isPropRelevant,
  KIND_LABEL,
  layerDefs,
  MASK_PROPS,
  TRANSFORM,
} from "../engine/defs";
import { EFFECT_BY_TYPE } from "../engine/effects";
import { checkExpression } from "../engine/expr";
import { evalCtx, isVisual } from "../engine/render";
import type { Layer, MaskMode, MatteMode, PropDef, Scene } from "../engine/types";
import {
  addMask,
  clearAnimation,
  jumpToKey,
  moveEffect,
  patchLayers,
  resetProp,
  setExpression,
  setParent,
  setProp,
  toggleKey,
} from "../state/actions";
import { endGesture, set, useScene, useStore } from "../state/store";
import {
  Check,
  ColorField,
  Icon,
  IconButton,
  type IconName,
  NumberField,
  Select,
} from "./controls";

export function Inspector() {
  const scene = useScene();
  const selection = useStore((s) => s.selection);
  const layers = scene.layers.filter((l) => selection.includes(l.id));
  const layer = layers[0];
  if (!layer)
    return (
      <aside className="inspector" aria-label="Properties">
        <div className="empty">
          <h2>Nothing selected</h2>
          <p>Click something in the preview or the timeline to change it here.</p>
          <button type="button" onClick={() => set({ dialog: "scene" })}>
            Scene settings
          </button>
        </div>
      </aside>
    );
  return (
    <aside className="inspector" aria-label="Properties">
      <LayerPanel key={layer.id} layer={layer} scene={scene} ids={layers.map((l) => l.id)} />
    </aside>
  );
}

function LayerPanel({ layer, scene, ids }: { layer: Layer; scene: Scene; ids: string[] }) {
  const activeMask = useStore((s) => s.activeMask);
  const off = layer.locked;
  const patch = (fn: (l: Layer) => void, merge?: string) => patchLayers(ids, fn, merge);
  const visual = isVisual(layer);
  const others = scene.layers.filter((l) => !ids.includes(l.id));
  const content = layerDefs(layer.kind).filter(
    (d) => !TRANSFORM.some((t) => t.key === d.key) && isPropRelevant(layer.kind, layer.opts, d.key),
  );
  const transform = TRANSFORM.filter((d) => layer.props[d.key]);
  const row = (d: PropDef, prefix = "") => (
    <PropRow
      key={prefix + d.key}
      def={d}
      layer={layer}
      scene={scene}
      ids={ids}
      path={prefix + d.key}
    />
  );

  return (
    <>
      <header className="who">
        <Icon name={kindIcon(layer.kind)} />
        <input
          aria-label="Layer name"
          value={layer.name}
          disabled={off}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          onChange={(e) =>
            patchLayers(
              [layer.id],
              (l) => {
                l.name = e.target.value;
              },
              "name",
            )
          }
          onBlur={endGesture}
        />
        <small>{ids.length > 1 ? `and ${ids.length - 1} more` : KIND_LABEL[layer.kind]}</small>
      </header>
      {off && (
        <p className="note">
          This layer is locked.{" "}
          <button
            type="button"
            className="link"
            onClick={() =>
              patch((l) => {
                l.locked = false;
              })
            }
          >
            Unlock
          </button>
        </p>
      )}
      <fieldset disabled={off}>
        {transform.length > 0 && (
          <Section title="Transform">{transform.map((d) => row(d))}</Section>
        )}
        {layer.kind === "text" && <TextOptions layer={layer} patch={patch} />}
        {content.length > 0 && (
          <Section
            title={layer.kind === "text" ? "Text" : layer.kind === "shape" ? "Shape" : "Content"}
          >
            {layer.kind === "shape" && (
              <div className="pair">
                <Select
                  label="Shape"
                  value={String(layer.opts.shape)}
                  onChange={(v) =>
                    patch((l) => {
                      l.opts.shape = v;
                    })
                  }
                  options={[
                    ["rect", "Rectangle"],
                    ["ellipse", "Ellipse"],
                    ["polygon", "Polygon"],
                    ["star", "Star"],
                    ...(layer.opts.shape === "path" ? [["path", "Path"] as [string, string]] : []),
                  ]}
                />
                <Select
                  label="Fill style"
                  value={String(layer.opts.fillMode)}
                  onChange={(v) =>
                    patch((l) => {
                      l.opts.fillMode = v;
                    })
                  }
                  options={[
                    ["solid", "Solid fill"],
                    ["linear", "Linear blend"],
                    ["radial", "Radial blend"],
                    ["none", "No fill"],
                  ]}
                />
              </div>
            )}
            {content.map((d) => row(d))}
          </Section>
        )}
        {visual && (
          <Section title="Compositing">
            <Line label="Blend">
              <Select
                label="Blend mode"
                value={layer.blend}
                options={BLENDS}
                onChange={(v) =>
                  patch((l) => {
                    l.blend = v;
                  })
                }
              />
            </Line>
            <Line label="Cut out by">
              <Select
                label="Matte layer"
                value={layer.matte.layerId ?? ""}
                options={[
                  ["", "Nothing"],
                  ...others
                    .filter((l) => isVisual(l) && l.kind !== "filter")
                    .map((l) => [l.id, l.name] as [string, string]),
                ]}
                onChange={(v) =>
                  patch((l) => {
                    l.matte = v
                      ? { layerId: v, mode: l.matte.mode === "none" ? "alpha" : l.matte.mode }
                      : { layerId: null, mode: "none" };
                  })
                }
              />
            </Line>
            {layer.matte.layerId && (
              <Line label="Using its">
                <Select<MatteMode>
                  label="Matte type"
                  value={layer.matte.mode}
                  onChange={(v) =>
                    patch((l) => {
                      l.matte.mode = v;
                    })
                  }
                  options={[
                    ["alpha", "Shape"],
                    ["alpha-inverted", "Shape, inverted"],
                    ["luma", "Brightness"],
                    ["luma-inverted", "Brightness, inverted"],
                  ]}
                />
              </Line>
            )}
            {layer.kind !== "filter" && (
              <Check
                checked={layer.motionBlur}
                onChange={(v) =>
                  patch((l) => {
                    l.motionBlur = v;
                  })
                }
              >
                Motion blur
              </Check>
            )}
          </Section>
        )}
        {layer.kind !== "audio" && layer.kind !== "filter" && (
          <Section title="Follow">
            <Line label="Parent">
              <Select
                label="Parent layer"
                value={layer.parentId ?? ""}
                onChange={(v) => setParent(ids, v || null)}
                options={[
                  ["", "None"],
                  ...others
                    .filter((l) => l.kind !== "audio" && l.kind !== "filter")
                    .map((l) => [l.id, l.name] as [string, string]),
                ]}
              />
            </Line>
          </Section>
        )}
        {(layer.kind === "video" || layer.kind === "audio" || layer.kind === "scene") && (
          <Section title="Timing">
            <Line label="Speed">
              <NumberField
                label="Speed"
                value={layer.speed * 100}
                min={5}
                max={1600}
                unit="%"
                onChange={(v) =>
                  patch((l) => {
                    // Keep the same footage: a faster layer takes less time.
                    const next = v / 100;
                    const length = ((l.out - l.in) * l.speed) / next;
                    l.start = Math.round(l.in - ((l.in - l.start) * l.speed) / next);
                    l.out = l.in + Math.max(1, Math.round(length));
                    l.speed = next;
                  }, "speed")
                }
              />
            </Line>
          </Section>
        )}
        {visual && (
          <Section
            title="Masks"
            action={<IconButton icon="plus" label="Add a mask" onClick={() => addMask(layer.id)} />}
          >
            {!layer.masks.length && (
              <p className="note">
                Masks show only part of a layer. Add one here or draw one with the pen.
              </p>
            )}
            {layer.masks.map((m) => (
              <div key={m.id} className={`card${activeMask === m.id ? " active" : ""}`}>
                <div className="head">
                  <button
                    type="button"
                    className="link"
                    aria-pressed={activeMask === m.id}
                    onClick={() =>
                      set({ activeMask: activeMask === m.id ? null : m.id, tool: "select" })
                    }
                  >
                    {m.name}
                  </button>
                  <Select<MaskMode>
                    label="Mask mode"
                    value={m.mode}
                    options={[
                      ["add", "Add"],
                      ["subtract", "Subtract"],
                      ["intersect", "Intersect"],
                    ]}
                    onChange={(v) =>
                      patchLayers([layer.id], (l) => {
                        l.masks.find((x) => x.id === m.id)!.mode = v;
                      })
                    }
                  />
                  <IconButton
                    icon="trash"
                    label={`Delete ${m.name}`}
                    onClick={() =>
                      patchLayers([layer.id], (l) => {
                        l.masks = l.masks.filter((x) => x.id !== m.id);
                      })
                    }
                  />
                </div>
                {MASK_PROPS.map((d) => row(d, `mask.${m.id}.`))}
                <Check
                  checked={m.inverted}
                  onChange={(v) =>
                    patchLayers([layer.id], (l) => {
                      l.masks.find((x) => x.id === m.id)!.inverted = v;
                    })
                  }
                >
                  Invert
                </Check>
              </div>
            ))}
          </Section>
        )}
        {visual && (
          <Section title="Effects">
            {!layer.effects.length && (
              <p className="note">
                Pick one from the Effects tab on the left. They run from top to bottom.
              </p>
            )}
            {layer.effects.map((e, i) => {
              const def = EFFECT_BY_TYPE.get(e.type)!;
              const mine = (fn: (l: Layer) => void) => patchLayers([layer.id], fn);
              return (
                <div key={e.id} className={`card${e.enabled ? "" : " off"}`}>
                  <div className="head">
                    <IconButton
                      icon={e.enabled ? "eye" : "hidden"}
                      label={`Show ${def.label}`}
                      on={e.enabled}
                      onClick={() =>
                        mine((l) => {
                          const x = l.effects.find((y) => y.id === e.id)!;
                          x.enabled = !x.enabled;
                        })
                      }
                    />
                    <b>{def.label}</b>
                    <IconButton
                      icon="up"
                      label="Move up"
                      disabled={!i}
                      onClick={() => moveEffect(layer.id, e.id, -1)}
                    />
                    <IconButton
                      icon="down"
                      label="Move down"
                      disabled={i === layer.effects.length - 1}
                      onClick={() => moveEffect(layer.id, e.id, 1)}
                    />
                    <IconButton
                      icon="trash"
                      label={`Delete ${def.label}`}
                      onClick={() =>
                        mine((l) => {
                          l.effects = l.effects.filter((x) => x.id !== e.id);
                        })
                      }
                    />
                  </div>
                  {def.params.map((d) => row(d, `fx.${e.id}.`))}
                </div>
              );
            })}
          </Section>
        )}
      </fieldset>
    </>
  );
}

export const kindIcon = (k: Layer["kind"]): IconName => (k === "shape" ? "polygon" : k);

function TextOptions({
  layer,
  patch,
}: {
  layer: Layer;
  patch: (fn: (l: Layer) => void, merge?: string) => void;
}) {
  const o = layer.opts;
  return (
    <Section title="Type">
      <Line label="Font">
        <input
          list="fonts"
          aria-label="Font"
          value={String(o.font)}
          onKeyDown={(e) => e.stopPropagation()}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const v = e.target.value;
            patch((l) => {
              l.opts.font = v;
            }, "font");
          }}
          onBlur={endGesture}
          title="Pick a font or type the name of one installed on this computer"
        />
        <datalist id="fonts">
          {FONTS.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </datalist>
      </Line>
      <div className="pair">
        <Select
          label="Weight"
          value={String(o.weight)}
          onChange={(v) =>
            patch((l) => {
              l.opts.weight = Number(v);
            })
          }
          options={[
            ["400", "Regular"],
            ["500", "Medium"],
            ["600", "Semibold"],
            ["700", "Bold"],
            ["800", "Extra bold"],
          ]}
        />
        <Select
          label="Alignment"
          value={String(o.align)}
          onChange={(v) =>
            patch((l) => {
              l.opts.align = v;
            })
          }
          options={[
            ["left", "Left"],
            ["center", "Center"],
            ["right", "Right"],
          ]}
        />
      </div>
      <Check
        checked={!!o.italic}
        onChange={(v) =>
          patch((l) => {
            l.opts.italic = v;
          })
        }
      >
        Italic
      </Check>
      <div className="pair">
        <Select
          label="Reveal style"
          value={String(o.revealStyle)}
          onChange={(v) =>
            patch((l) => {
              l.opts.revealStyle = v;
            })
          }
          options={[
            ["type", "Reveal: type"],
            ["fade", "Reveal: fade"],
            ["rise", "Reveal: rise"],
            ["drop", "Reveal: drop"],
            ["pop", "Reveal: pop"],
            ["turn", "Reveal: turn"],
          ]}
        />
        <Select
          label="Reveal by"
          value={String(o.revealBy)}
          onChange={(v) =>
            patch((l) => {
              l.opts.revealBy = v;
            })
          }
          options={[
            ["letter", "By letter"],
            ["word", "By word"],
            ["line", "By line"],
          ]}
        />
      </div>
    </Section>
  );
}

function Section({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section className="group">
      <div className="bar">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? "open" : "closed"} />
          {title}
        </button>
        {action}
      </div>
      {open && children}
    </section>
  );
}

const Line = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="line">
    <span>{label}</span>
    {children}
  </div>
);

function PropRow({
  def,
  layer,
  scene,
  ids,
  path,
}: {
  def: PropDef;
  layer: Layer;
  scene: Scene;
  ids: string[];
  path: string;
}) {
  const frame = useStore((s) => s.frame);
  const [linked, setLinked] = useState(true);
  const prop = findProp(layer, path);
  if (!prop) return null;
  const value = evalProp(prop, path, evalCtx(scene, layer, frame));
  const t = frame - layer.start;
  const onKey = prop.keys.some((k) => k.t === t);
  const animated = prop.keys.length > 0;
  // Mask and effect ids belong to one layer, so only plain properties apply to the whole selection.
  const targets = path.includes(".") ? [layer.id] : ids;
  const write = (v: typeof value) => setProp(targets, path, v, `set:${path}`);
  const numeric = def.type === "number" || def.type === "vec2";
  const driven = prop.expr !== undefined;
  const error = prop.expr ? checkExpression(prop.expr) : null;
  // While an expression runs, the fields edit the value underneath it.
  const shown =
    driven && numeric
      ? evalProp({ ...prop, expr: undefined }, path, evalCtx(scene, layer, frame))
      : value;
  const label = `${def.label}`;

  return (
    <div className={`prop${animated ? " animated" : ""}`} data-prop={path}>
      <button
        type="button"
        className={`diamond${onKey ? " here" : animated ? " some" : ""}`}
        aria-label={onKey ? `Remove the ${label} keyframe here` : `Add a ${label} keyframe here`}
        title={onKey ? "Remove this keyframe" : animated ? "Add a keyframe here" : "Animate this"}
        onClick={() => toggleKey(layer.id, path)}
      />
      {/* biome-ignore lint/a11y/noStaticElementInteractions: A shortcut. The value can also be typed in. */}
      <span
        className="name"
        onDoubleClick={() => resetProp(layer.id, path)}
        title="Double-click to reset"
      >
        {label}
      </span>
      <span className="fields">
        {def.type === "number" && (
          <NumberField
            label={label}
            value={shown as number}
            onChange={write}
            {...{ min: def.min, max: def.max, step: def.step, unit: def.unit }}
          />
        )}
        {def.type === "vec2" &&
          [0, 1].map((i) => (
            <NumberField
              key={i}
              label={`${label} ${"XY"[i]}`}
              value={(shown as number[])[i]}
              {...{ min: def.min, max: def.max, step: def.step, unit: def.unit }}
              onChange={(n) => {
                const v = [...(shown as number[])];
                if (def.key === "scale" && linked) {
                  const o = v[1 - i];
                  v[1 - i] = v[i] ? Math.round((o * n * 1000) / v[i]) / 1000 : n;
                }
                v[i] = n;
                write(v);
              }}
            />
          ))}
        {def.key === "scale" && (
          <IconButton
            icon={linked ? "lock" : "unlock"}
            label="Keep proportions"
            on={linked}
            onClick={() => setLinked(!linked)}
          />
        )}
        {def.type === "color" && (
          <ColorField label={label} value={value as string} onChange={write} />
        )}
        {def.type === "text" && (
          <textarea
            aria-label={label}
            rows={2}
            value={value as string}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => write(e.target.value)}
            onBlur={endGesture}
          />
        )}
        {def.type === "path" && <em>{Math.floor((value as number[]).length / 6)} points</em>}
      </span>
      <span className="more">
        {animated && (
          <>
            <IconButton
              icon="prev"
              label={`Previous ${label} keyframe`}
              onClick={() => jumpToKey(-1, path)}
            />
            <IconButton
              icon="next"
              label={`Next ${label} keyframe`}
              onClick={() => jumpToKey(1, path)}
            />
            <IconButton
              icon="curve"
              label={`Edit the ${label} curve`}
              onClick={() => set({ activeProp: { layerId: layer.id, path }, lower: "curves" })}
            />
          </>
        )}
        {numeric && (
          <button
            type="button"
            className={`ex${driven ? " on" : ""}`}
            aria-pressed={driven}
            title="Drive this with an expression"
            aria-label={`${label} expression`}
            onClick={() => setExpression(layer.id, path, driven ? null : "value")}
          >
            ƒ
          </button>
        )}
      </span>
      {driven && (
        <div className="expr">
          <input
            aria-label={`${label} expression`}
            spellCheck={false}
            value={prop.expr}
            aria-invalid={!!error}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => setExpression(layer.id, path, e.target.value, `expr:${path}`)}
            onBlur={endGesture}
            placeholder="wiggle(2, 40)"
          />
          <output>
            {error ??
              (Array.isArray(value)
                ? value.map((v) => (v as number).toFixed(1)).join(", ")
                : (value as number).toFixed(1))}
          </output>
        </div>
      )}
      {animated && prop.keys.length > 1 && (
        <Progress t={t} prop={prop} onClear={() => clearAnimation(layer.id, path)} />
      )}
    </div>
  );
}

/** A thin strip showing where the playhead sits between two keys. */
function Progress({
  t,
  prop,
  onClear,
}: {
  t: number;
  prop: NonNullable<ReturnType<typeof findProp>>;
  onClear: () => void;
}) {
  const i = prop.keys.findLastIndex((k) => k.t <= t);
  const a = prop.keys[i];
  const b = prop.keys[i + 1];
  const u = a && b ? segmentProgress(a, b, t) : i < 0 ? 0 : 1;
  return (
    <div className="strip">
      <i style={{ width: `${Math.min(100, Math.max(0, u * 100))}%` }} />
      <button type="button" className="link" onClick={onClear}>
        Clear animation
      </button>
    </div>
  );
}

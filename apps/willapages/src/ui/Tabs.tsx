/** The panel at the lower right: styles, colors, layers and checks. */
import { Button, IconButton, Slider, Switch } from "@willasuite/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { inGamut, inksToRgb, rgbToInks } from "../color/icc";
import { hex, inksOf, screenRgb } from "../color/manage";
import { profileOf } from "../color/profiles";
import { inkLimit } from "../io/preflight";
import { itemName, LAYER_COLORS, pageLabel, surfaceById } from "../model/doc";
import { DEFAULT_CHAR, DEFAULT_PARA, styleProps, wouldLoop } from "../model/style";
import {
  BLACK,
  BODY,
  type CharProps,
  type CharStyle,
  type Color,
  type Doc,
  type Id,
  type Item,
  PAPER,
  type ParaProps,
  type ParaStyle,
  type Swatch,
} from "../model/types";
import * as a from "../state/actions";
import { breakMerge, edit, get, goToPage, select, set, useStore } from "../state/store";
import { Chip, EditableName, Kinds, Select, TextField, useCss, useDoc } from "./controls";
import { type Fmt, TextBasics, TextMore } from "./Format";
import { Icon } from "./icons";
import { type Issue, local, reveal, setLocal, type Tab, useLocal } from "./local";
import { TextSample } from "./TextSample";

/* ---------- styles ---------- */

/** All properties of a letter style, on top of body text. */
const charStyleProps = (all: CharStyle[], id: Id): CharProps => {
  const list: Partial<CharProps>[] = [],
    seen = new Set<Id>();
  for (let s = all.find((x) => x.id === id); s && !seen.has(s.id); ) {
    seen.add(s.id);
    list.unshift(s.char);
    const next: Id | null = s.basedOn;
    s = all.find((x) => x.id === next);
  }
  return Object.assign({}, DEFAULT_CHAR, ...list);
};

const NAMES: Partial<Record<keyof CharProps | keyof ParaProps, string>> = {
  family: "Font",
  weight: "Weight",
  italic: "Italic",
  size: "Size",
  leading: "Line spacing",
  tracking: "Letter spacing",
  shift: "Raise",
  color: "Color",
  underline: "Underline",
  strike: "Strikethrough",
  caps: "Capitals",
  position: "Position",
  ligatures: "Ligatures",
  link: "Link",
  align: "Alignment",
  before: "Space before",
  after: "Space after",
  left: "Left indent",
  right: "Right indent",
  first: "First line",
  hyphenate: "Hyphens",
  dropLines: "Drop cap",
  dropChars: "Drop cap letters",
  list: "List",
  bullet: "Bullet",
  tabs: "Tab stops",
  grid: "Baseline grid",
  together: "Keep together",
  withNext: "Keep with next",
  ruleAbove: "Rule above",
  ruleBelow: "Rule below",
};

const StyleEditor = ({ kind, id }: { kind: "para" | "char"; id: Id }) => {
  const doc = useDoc();
  const all: (ParaStyle | CharStyle)[] = kind === "para" ? doc.paraStyles : doc.charStyles;
  const s = all.find((x) => x.id === id);
  if (!s) return null;
  const own = { ...s.char, ...("para" in s ? s.para : {}) };
  const f: Fmt = {
    ...(kind === "para"
      ? styleProps(doc, id)
      : { char: charStyleProps(doc.charStyles, id), para: DEFAULT_PARA }),
    mixed: new Set(),
    setChar: (p, merge) =>
      kind === "para"
        ? a.patchParaStyle(id, (x) => ({ ...x, char: { ...x.char, ...p } }), merge)
        : a.patchCharStyle(id, (x) => ({ ...x, char: { ...x.char, ...p } }), merge),
    setPara: (p, merge) =>
      a.patchParaStyle(id, (x) => ({ ...x, para: { ...x.para, ...p } }), merge),
  };
  const drop = (k: string) => {
    const without = <T extends object>(o: T): T => {
      const { [k as keyof T]: _, ...rest } = o;
      return rest as T;
    };
    if (kind === "para")
      a.patchParaStyle(id, (x) => ({ ...x, char: without(x.char), para: without(x.para) }));
    else a.patchCharStyle(id, (x) => ({ ...x, char: without(x.char) }));
  };
  const put = (p: { name?: string; basedOn?: Id | null; level?: number }) =>
    kind === "para"
      ? a.patchParaStyle(id, (x) => ({ ...x, ...p }))
      : a.patchCharStyle(id, (x) => ({ ...x, ...p }));
  return (
    <div className="editor">
      <header className="editor-head">
        <IconButton label="Back to all styles" onClick={() => setLocal({ style: null })}>
          <Icon name="back" />
        </IconButton>
        <h3 className="cut">{s.name}</h3>
        {id !== BODY && (
          <IconButton
            label="Delete style"
            onClick={() => {
              setLocal({ style: null });
              a.removeStyle(kind, id);
            }}
          >
            <Icon name="trash" />
          </IconButton>
        )}
      </header>
      <TextField label="Name" value={s.name} onChange={(name) => name && put({ name })} />
      {id !== BODY && (
        <Select
          label="Based on"
          value={s.basedOn ?? ""}
          options={[
            ["", "Nothing"],
            ...all.filter((x) => !wouldLoop(all, id, x.id)).map((x) => [x.id, x.name] as const),
          ]}
          onChange={(on) => put({ basedOn: on || null })}
        />
      )}
      {"level" in s && (
        <Select
          label="In contents"
          value={s.level}
          options={[
            [0, "Not listed"],
            ...[1, 2, 3, 4, 5, 6].map((n) => [n, `Level ${n}`] as const),
          ]}
          onChange={(level) => put({ level })}
        />
      )}
      <TextBasics f={f} only={kind === "char" ? "char" : undefined} />
      <TextMore f={f} id="style" only={kind === "char" ? "char" : undefined} />
      {Object.keys(own).length > 0 && (
        <div className="own">
          <span className="note">Set by this style. The rest comes from what it is based on.</span>
          <span className="tags">
            {Object.keys(own).map((k) => (
              <button
                type="button"
                key={k}
                title={`Take ${NAMES[k as keyof CharProps]?.toLowerCase()} from the style it is based on`}
                onClick={() => drop(k)}
              >
                {NAMES[k as keyof CharProps]} <Icon name="close" />
              </button>
            ))}
          </span>
        </div>
      )}
    </div>
  );
};

const StyleRow = ({
  kind,
  s,
  on,
  char,
}: {
  kind: "para" | "char";
  s: { id: Id; name: string };
  on: boolean;
  char: CharProps;
}) => {
  const open = () => setLocal({ style: { kind, id: s.id } });
  return (
    <div className={on ? "style-item on" : "style-item"}>
      <button
        type="button"
        className="style-name"
        title={`Use ${s.name}. Double-click to edit it.`}
        aria-pressed={on}
        onClick={() => (kind === "para" ? a.applyParaStyle(s.id) : a.applyCharStyle(s.id))}
        onDoubleClick={open}
      >
        <TextSample text={s.name} look={char} size={Math.min(19, Math.max(12, char.size))} />
        <small>{char.size} pt</small>
      </button>
      <IconButton label={`Edit ${s.name}`} onClick={open}>
        <Icon name="caret" />
      </IconButton>
    </div>
  );
};
const Styles = () => {
  const doc = useDoc(),
    open = useLocal((s) => s.style);
  useStore((s) => s.sel);
  useStore((s) => s.text);
  const look = a.currentLook();
  if (
    open &&
    (open.kind === "para" ? doc.paraStyles : doc.charStyles).some((s) => s.id === open.id)
  )
    return <StyleEditor key={open.id} {...open} />;
  const add = (kind: "para" | "char") => {
    const id = kind === "para" ? a.addParaStyle(look) : a.addCharStyle();
    setLocal({ style: { kind, id } });
  };
  return (
    <>
      <header className="list-head">
        <h3>Paragraph</h3>
        <IconButton label="New paragraph style" onClick={() => add("para")}>
          <Icon name="plus" />
        </IconButton>
      </header>
      {doc.paraStyles.map((s) => (
        <StyleRow
          key={s.id}
          kind="para"
          s={s}
          on={!!look && !look.mixed.has("paraStyle") && look.paraStyle === s.id}
          char={styleProps(doc, s.id).char}
        />
      ))}
      <header className="list-head">
        <h3>Letters</h3>
        <IconButton label="New letter style" onClick={() => add("char")}>
          <Icon name="plus" />
        </IconButton>
      </header>
      {doc.charStyles.map((s) => (
        <StyleRow
          key={s.id}
          kind="char"
          s={s}
          on={!!look && !look.mixed.has("charStyle") && look.charStyle === s.id}
          char={charStyleProps(doc.charStyles, s.id)}
        />
      ))}
      {!doc.charStyles.length && (
        <p className="note">For words inside a paragraph, such as names or key terms.</p>
      )}
    </>
  );
};

/* ---------- colors ---------- */

const fromHex = (text: string): Color | null => {
  const m = /^#?([\da-f]{3}|[\da-f]{6})$/i.exec(text.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join("") : m[1];
  const at = (i: number) => Number.parseInt(h.slice(i, i + 2), 16);
  return { space: "rgb", r: at(0), g: at(2), b: at(4) };
};
/** The same look in the other model, worked out for the paper the document is printed on. */
const asSpace = (doc: Doc, color: Color, space: Color["space"]): Color => {
  if (color.space === space) return color;
  if (space === "cmyk") {
    const [c, m, y, k] = inksOf(doc, color).map(Math.round);
    return { space, c, m, y, k };
  }
  const [r, g, b] = screenRgb(doc, color);
  return { space: "rgb", r, g, b };
};
const PARTS = {
  cmyk: [
    ["c", "Cyan"],
    ["m", "Magenta"],
    ["y", "Yellow"],
    ["k", "Black"],
  ],
  rgb: [
    ["r", "Red"],
    ["g", "Green"],
    ["b", "Blue"],
  ],
} as const;
const inkNames = (inks: number[]) => inks.map((v, i) => `${"CMYK"[i]}${Math.round(v)}`).join(" ");
const describe = (doc: Doc, c: Color) =>
  c.space === "cmyk" ? inkNames(inksOf(doc, c)) : hex(screenRgb(doc, c));

/** What a color takes to print, and what to do when that does not work. */
const InPrint = ({ s }: { s: Swatch }) => {
  const doc = useDoc(),
    profile = profileOf(doc);
  // Nothing to say about colors that are not mixed from the four inks, or never printed.
  if (!profile || s.spot) return null;
  const inks = inksOf(doc, s.color),
    total = Math.round(inks.reduce((a, b) => a + b, 0)),
    limit = inkLimit(doc);
  const { color } = s;
  const rgb = color.space === "rgb" ? screenRgb(doc, color) : null;
  return (
    <>
      <p className={total > limit ? "note low" : "note"}>
        {rgb ? `Prints as ${inkNames(inks)}. ` : ""}Total ink: {total}%.
        {total > limit && ` More than ${limit}% may smear on this paper.`}
      </p>
      {rgb && !inGamut(profile, rgb) && (
        <div className="unprintable" role="status">
          <Icon name="warning" />
          <p>
            Inks cannot make this color. It will look duller in print, more like this:{" "}
            <i style={{ background: hex(inksToRgb(profile, rgbToInks(profile, rgb))) }} />
          </p>
          <Button
            onClick={() => {
              const [r, g, b] = inksToRgb(profile, rgbToInks(profile, rgb));
              a.patchSwatch(s.id, { color: { space: "rgb", r, g, b } });
            }}
          >
            Use the closest printable color
          </Button>
        </div>
      )}
    </>
  );
};

const SwatchEditor = ({ s }: { s: Swatch }) => {
  const fixed = s.id === PAPER || s.id === BLACK;
  const doc = useDoc(),
    shown = useCss(doc, { swatch: s.id, tint: 100 }),
    code = hex(screenRgb(doc, s.color));
  const put = (p: Partial<Swatch>, merge?: string) => a.patchSwatch(s.id, p, merge);
  return (
    <div className="editor">
      <header className="editor-head">
        <IconButton label="Back to all colors" onClick={() => setLocal({ swatch: null })}>
          <Icon name="back" />
        </IconButton>
        <span className="big-chip" style={{ background: shown }} />
        <h3 className="cut">{s.name}</h3>
        {!fixed && (
          <IconButton
            label="Delete color. What uses it turns black."
            onClick={() => {
              setLocal({ swatch: null });
              a.removeSwatch(s.id);
            }}
          >
            <Icon name="trash" />
          </IconButton>
        )}
      </header>
      {fixed ? (
        <p className="note">
          {s.id === PAPER
            ? "The color of the bare sheet. Nothing is printed where it is used."
            : "Pure black ink. It stays as it is, so that text prints sharp."}
        </p>
      ) : (
        <>
          <TextField label="Name" value={s.name} onChange={(name) => name && put({ name })} />
          <Kinds
            label="Color model"
            value={s.color.space}
            options={[
              ["cmyk", "CMYK for print"],
              ["rgb", "RGB for screen"],
            ]}
            onChange={(space) => put({ color: asSpace(doc, s.color, space) })}
          />
          {/* biome-ignore lint/a11y/noStaticElementInteractions: only notes when a drag has ended. */}
          <div className="channels" onPointerUp={breakMerge} onBlur={breakMerge}>
            {PARTS[s.color.space].map(([k, label]) => (
              <Slider
                key={k}
                label={label}
                min={0}
                max={s.color.space === "cmyk" ? 100 : 255}
                unit={s.color.space === "cmyk" ? "%" : ""}
                value={Math.round((s.color as unknown as Record<string, number>)[k])}
                onChange={(v) =>
                  put({ color: { ...s.color, [k]: v } as Color }, `swatch ${s.id} ${k}`)
                }
              />
            ))}
          </div>
          <InPrint s={s} />
          <TextField
            label="Hex"
            value={code}
            onChange={(t) => {
              const c = fromHex(t);
              if (c) put({ color: asSpace(doc, c, s.color.space) });
            }}
          />
          <Switch
            label="Spot ink, printed on its own"
            checked={s.spot}
            onChange={(spot) => put({ spot })}
          />
        </>
      )}
    </div>
  );
};
const Colors = () => {
  const doc = useDoc(),
    open = useLocal((s) => s.swatch);
  // Numbers worked out through the profile, once it has loaded.
  useStore((s) => s.colorRev);
  const s = doc.swatches.find((x) => x.id === open);
  if (s) return <SwatchEditor key={s.id} s={s} />;
  return (
    <>
      <header className="list-head">
        <h3>Swatches</h3>
        <IconButton
          label="New color"
          onClick={() => {
            const id = a.addSwatch({
              name: `Color ${doc.swatches.length + 1}`,
              color: asSpace(
                doc,
                { space: "cmyk", c: 60, m: 20, y: 30, k: 0 },
                doc.setup.profile ? "cmyk" : "rgb",
              ),
              spot: false,
            });
            setLocal({ swatch: id });
          }}
        >
          <Icon name="plus" />
        </IconButton>
      </header>
      {doc.swatches.map((x) => (
        <button
          type="button"
          key={x.id}
          className="swatch-row"
          title={`Edit ${x.name}`}
          onClick={() => setLocal({ swatch: x.id })}
        >
          <Chip doc={doc} paint={{ swatch: x.id, tint: 100 }} />
          <span className="cut">{x.name}</span>
          {x.spot && <small className="badge">Spot</small>}
          <small>{describe(doc, x.color)}</small>
        </button>
      ))}
    </>
  );
};

/* ---------- layers ---------- */

const Flag = ({
  on,
  label,
  icon,
  onClick,
}: {
  on: boolean;
  label: string;
  icon: string;
  onClick(): void;
}) => (
  <button
    type="button"
    className={on ? "flag on" : "flag"}
    aria-label={label}
    title={label}
    onClick={(e) => {
      e.stopPropagation();
      onClick();
    }}
  >
    <Icon name={icon} />
  </button>
);
let draggedLayer: Id | null = null;

const LayerRow = ({ id, index }: { id: Id; index: number }) => {
  const l = useStore((s) => s.doc.layers[index]),
    active = useStore((s) => s.layer === id),
    [naming, setNaming] = useState(false),
    [drop, setDrop] = useState<"above" | "below" | null>(null);
  if (!l) return null;
  const where = (e: React.DragEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 ? "above" : "below";
  };
  return (
    <div
      role="treeitem"
      aria-level={1}
      aria-selected={active}
      tabIndex={0}
      className={`layer top${active ? " active" : ""}${l.hidden ? " off" : ""}${drop ? ` drop-${drop}` : ""}`}
      draggable={!naming}
      onClick={() => set({ layer: id })}
      onDoubleClick={() => setNaming(true)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "F2" || e.key === "Enter") setNaming(true);
        else if (e.altKey && e.key === "ArrowUp")
          a.moveLayer(id, Math.min(get().doc.layers.length - 1, index + 1));
        else if (e.altKey && e.key === "ArrowDown") a.moveLayer(id, Math.max(0, index - 1));
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onDragStart={(e) => {
        draggedLayer = id;
        e.dataTransfer.setData("text/plain", l.name);
        e.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(e) => {
        if (!draggedLayer) return;
        e.preventDefault();
        setDrop(where(e));
      }}
      onDragLeave={() => setDrop(null)}
      onDragEnd={() => {
        draggedLayer = null;
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (draggedLayer) {
          // The list shows the topmost layer first, the document keeps it last.
          const from = get().doc.layers.findIndex((x) => x.id === draggedLayer),
            gap = where(e) === "above" ? index + 1 : index;
          a.moveLayer(draggedLayer, gap > from ? gap - 1 : gap);
        }
        draggedLayer = null;
        setDrop(null);
      }}
    >
      <label className="layer-color" title="Color of the frames on this layer">
        <span style={{ background: l.color }} />
        <input
          type="color"
          aria-label={`Color of ${l.name}`}
          value={l.color}
          onChange={(e) => {
            const color = e.target.value;
            edit(
              (d) => ({ ...d, layers: d.layers.map((x) => (x.id === id ? { ...x, color } : x)) }),
              {},
              `layer ${id}`,
            );
          }}
        />
      </label>
      <span className="layer-name">
        <EditableName
          name={l.name}
          editing={naming}
          onDone={(name) => {
            if (name) a.patchLayer(id, { name });
            setNaming(false);
          }}
        />
      </span>
      <Flag
        on={l.locked}
        label={l.locked ? "Unlock layer" : "Lock layer"}
        icon={l.locked ? "lock" : "unlock"}
        onClick={() => a.patchLayer(id, { locked: !l.locked })}
      />
      <Flag
        on={l.hidden}
        label={l.hidden ? "Show layer" : "Hide layer"}
        icon={l.hidden ? "eyeOff" : "eye"}
        onClick={() => a.patchLayer(id, { hidden: !l.hidden })}
      />
    </div>
  );
};
const ICONS: Record<Item["type"], string> = {
  text: "text",
  image: "image",
  shape: "rect",
  line: "line",
  table: "table",
};
const ItemRow = ({ item }: { item: Item }) => {
  const doc = useDoc(),
    picked = useStore((s) => s.sel.includes(item.id)),
    [naming, setNaming] = useState(false),
    row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (picked) row.current?.scrollIntoView({ block: "nearest" });
  }, [picked]);
  return (
    <div
      ref={row}
      role="treeitem"
      aria-level={2}
      aria-selected={picked}
      tabIndex={0}
      className={`layer item${picked ? " picked" : ""}${item.hidden ? " off" : ""}`}
      onClick={(e) => {
        const { sel } = get();
        select(
          e.shiftKey || e.metaKey || e.ctrlKey
            ? picked
              ? sel.filter((x) => x !== item.id)
              : [...sel, item.id]
            : [item.id],
        );
      }}
      onDoubleClick={() => setNaming(true)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") select([item.id]);
        else if (e.key === "F2") setNaming(true);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <Icon name={item.type === "shape" ? item.shape : ICONS[item.type]} />
      <span className="layer-name">
        <EditableName
          name={itemName(doc, item)}
          editing={naming}
          onDone={(name) => {
            if (name) a.patchItems([item.id], (i) => ({ ...i, name }));
            setNaming(false);
          }}
        />
      </span>
      <Flag
        on={item.locked}
        label={item.locked ? "Unlock" : "Lock"}
        icon={item.locked ? "lock" : "unlock"}
        onClick={() => a.patchItems([item.id], (i) => ({ ...i, locked: !i.locked }))}
      />
      <Flag
        on={item.hidden}
        label={item.hidden ? "Show" : "Hide"}
        icon={item.hidden ? "eyeOff" : "eye"}
        onClick={() => a.patchItems([item.id], (i) => ({ ...i, hidden: !i.hidden }))}
      />
    </div>
  );
};
const Layers = () => {
  const doc = useDoc(),
    page = useStore((s) => s.page),
    active = useStore((s) => s.layer),
    chosen = useStore((s) => s.sel.length > 0);
  const items = surfaceById(doc, page)?.items ?? [];
  return (
    <>
      <header className="list-head">
        <h3>Layers</h3>
        <IconButton
          label="Move the selection to this layer"
          disabled={!chosen}
          onClick={() => a.patchSel({ layer: active })}
        >
          <Icon name="toLayer" />
        </IconButton>
        <IconButton
          label="Delete layer and everything on it"
          disabled={doc.layers.length < 2}
          onClick={() => a.removeLayer(active)}
        >
          <Icon name="trash" />
        </IconButton>
        <IconButton
          label="New layer"
          onClick={() => a.addLayer(LAYER_COLORS[doc.layers.length % LAYER_COLORS.length])}
        >
          <Icon name="plus" />
        </IconButton>
      </header>
      <div role="tree" aria-label="Layers">
        {doc.layers
          .map((l, i) => ({ l, i }))
          .reverse()
          .map(({ l, i }) => (
            <div key={l.id}>
              <LayerRow id={l.id} index={i} />
              {items
                .filter((x) => x.layer === l.id)
                .reverse()
                .map((x) => (
                  <ItemRow key={x.id} item={x} />
                ))}
            </div>
          ))}
      </div>
    </>
  );
};

/* ---------- checks ---------- */

const place = (issue: Issue) => {
  const { doc } = get();
  if (!issue.surface.includes("/")) return `Page ${pageLabel(doc, issue.surface)}`;
  return doc.bases.find((b) => issue.surface.startsWith(`${b.id}/`))?.name ?? "Base page";
};
const Checks = () => {
  const issues = useLocal((s) => s.issues);
  const sorted = useMemo(
    () => [...issues].sort((x, y) => +(y.level === "error") - +(x.level === "error")),
    [issues],
  );
  if (!issues.length)
    return (
      <div className="all-good">
        <Icon name="ok" />
        <p>Nothing to fix. This document is ready to export.</p>
      </div>
    );
  return (
    <>
      {sorted.map((i) => (
        <button
          type="button"
          key={i.id}
          className={`issue ${i.level}`}
          onClick={() => (i.item ? reveal(i.item) : goToPage(i.surface))}
        >
          <Icon name={i.level === "error" ? "error" : "warning"} />
          <span>
            <b>{i.text}</b>
            <small>
              {place(i)}. {i.hint}
            </small>
          </span>
        </button>
      ))}
    </>
  );
};

const TABS: [Tab, string][] = [
  ["styles", "Styles"],
  ["colors", "Colors"],
  ["layers", "Layers"],
  ["checks", "Checks"],
];
export const Tabs = () => {
  const tab = useLocal((s) => s.tab),
    count = useLocal((s) => s.issues.length),
    tall = useLocal((s) => (s.tab === "styles" && !!s.style) || (s.tab === "colors" && !!s.swatch));
  // A different list starts at its top.
  useEffect(() => {
    document.querySelector("#tab-body")?.scrollTo(0, 0);
  }, [tab, tall]);
  return (
    <section className={tall ? "tabs tall" : "tabs"}>
      <div
        role="tablist"
        aria-label="Lists"
        className="tab-bar"
        onKeyDown={(e) => {
          const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
          if (!by) return;
          e.preventDefault();
          e.stopPropagation();
          const at = TABS.findIndex(([t]) => t === local().tab);
          const next = TABS[(at + by + TABS.length) % TABS.length][0];
          setLocal({ tab: next });
          document.querySelector<HTMLElement>(`#tab-${next}`)?.focus();
        }}
      >
        {TABS.map(([t, label]) => (
          <button
            type="button"
            role="tab"
            key={t}
            id={`tab-${t}`}
            aria-selected={tab === t}
            aria-controls="tab-body"
            tabIndex={tab === t ? 0 : -1}
            onClick={() =>
              setLocal({ tab: t, ...(tab === t ? { style: null, swatch: null } : {}) })
            }
          >
            {label}
            {t === "checks" && count > 0 && <span className="count">{count}</span>}
          </button>
        ))}
      </div>
      <div className="tab-body" id="tab-body" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === "styles" ? (
          <Styles />
        ) : tab === "colors" ? (
          <Colors />
        ) : tab === "layers" ? (
          <Layers />
        ) : (
          <Checks />
        )}
      </div>
    </section>
  );
};

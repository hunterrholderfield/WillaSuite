import { Button, IconButton } from "@willasuite/ui";
import { type ReactNode, useEffect, useState } from "react";
import { cellOf, fillFrame, itemName, layerOf, pageLabel, withBox } from "../model/doc";
import { itemBounds, union } from "../model/geometry";
import {
  BLACK,
  type ImageItem,
  type Item,
  type LineItem,
  type Paint,
  type Setup,
  type Sides,
  type Stroke,
  type TableItem,
  type TextItem,
} from "../model/types";
import * as a from "../state/actions";
import { command, run } from "../state/commands";
import { placePicture } from "../state/files";
import { edit, get, set, useStore } from "../state/store";
import { Action, Check, Fold, Len, Num, PaintField, Select, TextField } from "./controls";
import { type Fmt, TextBasics, TextMore } from "./Format";
import { Icon } from "./icons";
import { leaveBase } from "./local";
import { BaseSelect, Numbering } from "./Pages";
import { PrintingOn } from "./PrintingOn";
import { sizeLabel, UNITS } from "./units";

const solid = (swatch: string, tint = 100): Paint => ({ swatch, tint });
/** One value for a property of several items, or null when they differ. */
const shared = <T, V>(items: T[], pick: (i: T) => V): V | null => {
  const first = pick(items[0]);
  return items.every((i) => JSON.stringify(pick(i)) === JSON.stringify(first)) ? first : null;
};
const patch = <T extends Item>(props: Partial<T> | ((i: T) => Partial<T>), merge?: string) =>
  a.patchSel(props as Partial<Item>, merge);

/* ---------- position ---------- */

const Position = ({ items }: { items: Item[] }) => {
  const [locked, setLocked] = useState(false);
  const one = items.length === 1 ? items[0] : null,
    box = one ?? union(items.map(itemBounds));
  if (!box) return null;
  const turned = !one && items.some((i) => i.rot);
  const place = (axis: "x" | "y") => (v: number, merge?: string) => {
    const by = v - box[axis];
    patch((i: Item) => ({ [axis]: i[axis] + by }), merge);
  };
  /** Several items grow together, from the top left corner around them all. */
  const size = (side: "w" | "h") => (v: number, merge?: string) => {
    const f = box[side] ? v / box[side] : 1;
    const fx = side === "w" || locked ? f : 1,
      fy = side === "h" || locked ? f : 1;
    patch(
      (i: Item) =>
        withBox(i, {
          x: box.x + (i.x - box.x) * fx,
          y: box.y + (i.y - box.y) * fy,
          w: side === "w" && one ? v : i.w * fx,
          h: side === "h" && one ? v : i.h * fy,
        }),
      merge,
    );
  };
  const line = one?.type === "line";
  return (
    <div className="grid2">
      <Len label="X" value={box.x} onChange={place("x")} />
      <Len label="Y" value={box.y} onChange={place("y")} />
      <Len
        label={line ? "Length" : "Width"}
        value={box.w}
        min={0.1}
        disabled={turned}
        onChange={size("w")}
      />
      {line ? (
        <span />
      ) : (
        <Len label="Height" value={box.h} min={0.1} disabled={turned} onChange={size("h")} />
      )}
      <Num
        label="Turn"
        after="°"
        min={-360}
        max={360}
        value={shared(items, (i) => i.rot)}
        onChange={(rot, merge) => patch({ rot: ((rot % 360) + 360) % 360 }, merge)}
      />
      <div className="row end">
        {!line && (
          <IconButton label="Keep proportions" pressed={locked} onClick={() => setLocked(!locked)}>
            <Icon name="link" />
          </IconButton>
        )}
        <Action id="turnLeft" icon="turnLeft" />
        <Action id="turnRight" icon="turnRight" />
      </div>
    </div>
  );
};

const LineUp = ({ count }: { count: number }) => {
  const [to, setTo] = useState<"selection" | "margins" | "page">("selection");
  const target = count === 1 && to === "selection" ? "margins" : to;
  return (
    <Fold id="lineup" title="Line up" open={count > 1}>
      <div className="row spread">
        {(["left", "center", "right", "top", "middle", "bottom"] as const).map((k) => (
          <IconButton
            key={k}
            label={command(`align.${k}`).label}
            onClick={() => a.align(k, target)}
          >
            <Icon name={k} />
          </IconButton>
        ))}
        <Action id="spreadX" icon="spreadX" />
        <Action id="spreadY" icon="spreadY" />
      </div>
      <Select
        label="Line up with"
        value={target}
        options={[
          ...(count > 1 ? [["selection", "Each other"] as const] : []),
          ["margins", "Page margins"] as const,
          ["page", "Page edges"] as const,
        ]}
        onChange={(t) => setTo(t)}
      />
    </Fold>
  );
};

/* ---------- look ---------- */

const StrokeFields = ({
  label,
  value,
  mixed,
  onChange,
}: {
  label: string;
  value: Stroke | null;
  mixed?: boolean;
  onChange(s: Stroke | null, merge?: string): void;
}) => (
  <>
    <PaintField
      label={label}
      none
      mixed={mixed}
      value={value?.paint ?? null}
      onChange={(paint, merge) =>
        onChange(paint && { width: 1, dash: "solid", ...value, paint }, merge)
      }
    />
    {value && (
      <div className="grid2">
        <Num
          label="Width"
          unit="pt"
          min={0}
          max={1000}
          step={0.25}
          value={value.width}
          onChange={(width, merge) => onChange({ ...value, width }, merge)}
        />
        <Select
          label="Style"
          value={value.dash}
          options={[
            ["solid", "Solid"],
            ["dashed", "Dashed"],
            ["dotted", "Dotted"],
          ]}
          onChange={(dash) => onChange({ ...value, dash })}
        />
      </div>
    )}
  </>
);

const Look = ({ items, open }: { items: Item[]; open: boolean }) => {
  const lines = items.every((i) => i.type === "line"),
    fill = shared(items, (i) => i.fill),
    stroke = shared(items, (i) => i.stroke);
  const mixedFill = !fill && items.some((i) => i.fill),
    mixedStroke = !stroke && items.some((i) => i.stroke);
  const round = items.every((i) => i.type !== "line" && !("shape" in i && i.shape !== "rect"));
  const polygon = items.every((i) => i.type === "shape" && i.shape === "polygon");
  return (
    <Fold id={open ? "look.open" : "look"} title={lines ? "Line" : "Fill and line"} open={open}>
      {!lines && (
        <PaintField
          label="Fill"
          none
          mixed={mixedFill}
          value={fill}
          onChange={(p, merge) => patch((i: Item) => (i.type === "line" ? {} : { fill: p }), merge)}
        />
      )}
      <StrokeFields
        label={lines ? "Color" : "Line"}
        value={stroke}
        mixed={mixedStroke}
        onChange={(s, merge) => patch({ stroke: s }, merge)}
      />
      {lines && <LineEnds items={items as LineItem[]} />}
      <div className="grid2">
        <Num
          label="Opacity"
          after="%"
          min={0}
          max={100}
          step={5}
          value={shared(items, (i) => i.opacity)}
          onChange={(opacity, merge) => patch({ opacity }, merge)}
        />
        {round && (
          <Len
            label="Corners"
            title="How round the corners are"
            min={0}
            value={shared(items, (i) => i.radius)}
            onChange={(radius, merge) => patch({ radius }, merge)}
          />
        )}
        {polygon && (
          <Num
            label="Sides"
            min={3}
            max={60}
            value={shared(items, (i) => (i.type === "shape" ? i.sides : 0))}
            onChange={(v, merge) => patch({ sides: Math.round(v) }, merge)}
          />
        )}
      </div>
    </Fold>
  );
};
const ENDS = [
  ["none", "Plain"],
  ["arrow", "Arrow"],
  ["dot", "Dot"],
] as const;
const LineEnds = ({ items }: { items: LineItem[] }) => (
  <div className="grid2">
    <Select
      label="Start"
      value={shared(items, (i) => i.start)}
      options={ENDS}
      onChange={(start) => patch<LineItem>({ start })}
    />
    <Select
      label="End"
      value={shared(items, (i) => i.end)}
      options={ENDS}
      onChange={(end) => patch<LineItem>({ end })}
    />
  </div>
);

const ShadowFold = ({ items }: { items: Item[] }) => {
  const s = items[0].shadow;
  const put = (p: Partial<NonNullable<Item["shadow"]>>, merge?: string) =>
    patch((i: Item) => (i.shadow ? { shadow: { ...i.shadow, ...p } } : {}), merge);
  return (
    <Fold id="shadow" title="Shadow" note={s ? "On" : undefined}>
      <Check
        label="Cast a shadow"
        checked={!!s}
        mixed={items.some((i) => !!i.shadow !== !!s)}
        onChange={(on) =>
          patch((i: Item) => ({
            shadow: on
              ? (i.shadow ?? { paint: solid(BLACK), x: 2, y: 3, blur: 6, opacity: 35 })
              : null,
          }))
        }
      />
      {s && (
        <>
          <PaintField
            label="Color"
            value={s.paint}
            onChange={(paint, m) => paint && put({ paint }, m)}
          />
          <div className="grid2">
            <Len label="Right" value={s.x} onChange={(x, m) => put({ x }, m)} />
            <Len label="Down" value={s.y} onChange={(y, m) => put({ y }, m)} />
            <Len
              label="Blur"
              min={0}
              max={500}
              value={s.blur}
              onChange={(blur, m) => put({ blur }, m)}
            />
            <Num
              label="Strength"
              after="%"
              min={0}
              max={100}
              step={5}
              value={s.opacity}
              onChange={(opacity, m) => put({ opacity }, m)}
            />
          </div>
        </>
      )}
    </Fold>
  );
};

/** Four distances that change together while linked. */
const SidesFields = ({
  value,
  onChange,
}: {
  value: Sides;
  onChange(s: Sides, merge?: string): void;
}) => {
  const [linked, setLinked] = useState(
    value.t === value.r && value.t === value.b && value.t === value.l,
  );
  const field = (k: keyof Sides, label: string) => (
    <Len
      label={label}
      min={0}
      value={value[k]}
      onChange={(v, merge) =>
        onChange(linked ? { t: v, r: v, b: v, l: v } : { ...value, [k]: v }, merge)
      }
    />
  );
  return (
    <>
      <div className="grid2">
        {field("t", "Top")}
        {field("b", "Bottom")}
        {field("l", "Left")}
        {field("r", "Right")}
      </div>
      <Check
        label="Same on all sides"
        checked={linked}
        onChange={(on) => {
          setLinked(on);
          if (on) onChange({ t: value.t, r: value.t, b: value.t, l: value.t });
        }}
      />
    </>
  );
};
const WrapFold = ({ items }: { items: Item[] }) => {
  const mode = shared(items, (i) => i.wrap.mode);
  const names = {
    none: undefined,
    box: "Around the box",
    shape: "Around the shape",
    jump: "Jump over",
  };
  return (
    <Fold id="wrap" title="Text wrap" note={mode ? names[mode] : "Mixed"}>
      <Select
        label="Other text"
        value={mode}
        options={[
          ["none", "Runs underneath"],
          ["box", "Goes around the box"],
          ["shape", "Goes around the shape"],
          ["jump", "Jumps over it"],
        ]}
        onChange={(m) =>
          patch((i: Item) => {
            const o = i.wrap.offset;
            const bare = i.wrap.mode === "none" && !o.t && !o.r && !o.b && !o.l;
            // Text that touches a picture is never what is wanted, so start with some room.
            return { wrap: { mode: m, offset: bare ? { t: 8, r: 8, b: 8, l: 8 } : o } };
          })
        }
      />
      {mode && mode !== "none" && (
        <SidesFields
          key={items[0].id}
          value={items[0].wrap.offset}
          onChange={(offset, merge) => patch((i: Item) => ({ wrap: { ...i.wrap, offset } }), merge)}
        />
      )}
    </Fold>
  );
};

/* ---------- by kind ---------- */

const FrameFold = ({ items }: { items: TextItem[] }) => (
  <Fold
    id="frame"
    title="Text frame"
    note={items[0].columns > 1 ? `${items[0].columns} columns` : undefined}
  >
    <div className="grid2">
      <Num
        label="Columns"
        min={1}
        max={20}
        value={shared(items, (i) => i.columns)}
        onChange={(v, merge) => patch<TextItem>({ columns: Math.round(v) }, merge)}
      />
      <Len
        label="Gutter"
        title="Space between columns"
        min={0}
        value={shared(items, (i) => i.gutter)}
        onChange={(gutter, merge) => patch<TextItem>({ gutter }, merge)}
      />
    </div>
    <Select
      label="Text sits"
      value={shared(items, (i) => i.valign)}
      options={[
        ["top", "At the top"],
        ["middle", "In the middle"],
        ["bottom", "At the bottom"],
        ["spread", "Spread to fill"],
      ]}
      onChange={(valign) => patch<TextItem>({ valign })}
    />
    <p className="sub-head">Space inside the frame</p>
    <SidesFields
      key={items[0].id}
      value={items[0].inset}
      onChange={(inset, merge) => patch<TextItem>({ inset }, merge)}
    />
  </Fold>
);

const PictureSection = ({ item }: { item: ImageItem }) => {
  const doc = useStore((s) => s.doc),
    cropping = useStore((s) => s.cropping === item.id);
  const asset = item.asset ? doc.assets[item.asset] : null;
  if (!asset)
    return (
      <section className="block">
        <p className="note">This frame is empty.</p>
        <Button onClick={() => void placePicture()}>Place a picture…</Button>
      </section>
    );
  const vector = asset.mime === "image/svg+xml",
    ppi = Math.round(72 / item.content.scale);
  return (
    <section className="block">
      <p className="asset-name">
        <span className="cut" title={asset.name}>
          {asset.name}
        </span>
        <span className="note">{vector ? "Vector" : `${asset.w} × ${asset.h} px`}</span>
      </p>
      <div className="row buttons">
        <Button onClick={() => void placePicture()}>Replace…</Button>
        <Button
          aria-pressed={cropping}
          title="Move and scale the picture inside its frame"
          onClick={() => set({ cropping: cropping ? null : item.id, text: null })}
        >
          {cropping ? "Done" : "Adjust"}
        </Button>
      </div>
      <div className="row buttons">
        {(
          [
            ["fill", "Fill"],
            ["fit", "Fit"],
            ["center", "Center"],
          ] as const
        ).map(([id, label]) => (
          <Button
            key={id}
            title={command(id === "center" ? "centerPicture" : id).label}
            onClick={() => a.fitPicture(id)}
          >
            {label}
          </Button>
        ))}
        <Button
          title="Make the frame as large as the picture"
          onClick={() => a.fitPicture("frame")}
        >
          Frame to fit
        </Button>
      </div>
      <div className="grid2">
        <Num
          label="Scale"
          title="100% is the size at which the picture just fills the frame"
          after="%"
          min={1}
          max={5000}
          step={5}
          value={+((item.content.scale / fillFrame(item, asset).scale) * 100).toFixed(1)}
          onChange={(v, merge) =>
            patch<ImageItem>((i) => {
              const scale = (fillFrame(i, asset).scale * v) / 100,
                f = scale / i.content.scale;
              return {
                content: {
                  scale,
                  x: i.w / 2 - (i.w / 2 - i.content.x) * f,
                  y: i.h / 2 - (i.h / 2 - i.content.y) * f,
                },
              };
            }, merge)
          }
        />
        <span
          className={!vector && ppi < 200 ? "ppi low" : "ppi"}
          title="Pixels per inch at this size"
        >
          {vector ? "Sharp at any size" : `${ppi} ppi`}
        </span>
      </div>
      {!vector && ppi < 200 && (
        <p className="note low">
          {ppi < 100 ? "Too few pixels for print." : "May look soft in print."} Aim for 200 ppi or
          more, or make the picture smaller.
        </p>
      )}
    </section>
  );
};

const TableSection = ({ item }: { item: TableItem }) => {
  const doc = useStore((s) => s.doc),
    text = useStore((s) => s.text);
  const cell = text ? cellOf(doc, text.story) : null;
  const put = (p: Partial<TableItem>, merge?: string) =>
    a.patchItems([item.id], (i) => ({ ...i, ...p }) as Item, merge);
  const here = cell && cell.table.id === item.id ? cell : null;
  const setSize = (kind: "rows" | "cols", at: number) => (v: number, merge?: string) => {
    const list = item[kind].with(at, v);
    put({ [kind]: list, [kind === "rows" ? "h" : "w"]: list.reduce((x, y) => x + y, 0) }, merge);
  };
  return (
    <Fold id="table" title="Table" open note={`${item.rows.length} × ${item.cols.length}`}>
      <div className="row buttons">
        <Button title={command("addRow").label} onClick={() => run(command("addRow"))}>
          + Row
        </Button>
        <Button title={command("addCol").label} onClick={() => run(command("addCol"))}>
          + Column
        </Button>
        <Button
          title={here ? "Delete the row with the cursor" : "Delete the last row"}
          disabled={item.rows.length < 2}
          onClick={() => run(command("removeRow"))}
        >
          − Row
        </Button>
        <Button
          title={here ? "Delete the column with the cursor" : "Delete the last column"}
          disabled={item.cols.length < 2}
          onClick={() => run(command("removeCol"))}
        >
          − Column
        </Button>
      </div>
      {here ? (
        <>
          <PaintField
            label="Cell"
            none
            value={item.cells[here.row][here.col].fill}
            onChange={(fill, merge) =>
              put(
                {
                  cells: item.cells.map((r, y) =>
                    y === here.row ? r.map((k, x) => (x === here.col ? { ...k, fill } : k)) : r,
                  ),
                },
                merge,
              )
            }
          />
          <div className="grid2">
            <Len
              label="Row"
              title="Height of this row"
              min={4}
              value={item.rows[here.row]}
              onChange={setSize("rows", here.row)}
            />
            <Len
              label="Column"
              title="Width of this column"
              min={4}
              value={item.cols[here.col]}
              onChange={setSize("cols", here.col)}
            />
          </div>
        </>
      ) : (
        <p className="note">Double-click a cell to type in it or to change its fill and size.</p>
      )}
      <StrokeFields
        label="Grid lines"
        value={item.border}
        onChange={(border, merge) => put({ border }, merge)}
      />
      <PaintField
        label="Header fill"
        none
        value={item.headerFill}
        onChange={(headerFill, merge) => put({ headerFill }, merge)}
      />
      <PaintField
        label="Stripes fill"
        none
        value={item.stripe}
        onChange={(stripe, merge) => put({ stripe }, merge)}
      />
      <div className="grid2">
        <Num
          label="Header"
          title="Rows at the top that count as the header"
          after="rows"
          min={0}
          max={item.rows.length}
          value={item.headerRows}
          onChange={(v, merge) => put({ headerRows: Math.round(v) }, merge)}
        />
        <Len
          label="Padding"
          title="Space inside each cell"
          min={0}
          max={200}
          value={item.inset}
          onChange={(inset, merge) => put({ inset }, merge)}
        />
      </div>
      <div className="row buttons">
        <Button onClick={() => put({ cols: item.cols.map(() => item.w / item.cols.length) })}>
          Even columns
        </Button>
        <Button onClick={() => put({ rows: item.rows.map(() => item.h / item.rows.length) })}>
          Even rows
        </Button>
      </div>
    </Fold>
  );
};

/* ---------- text ---------- */

const TextSection = () => {
  // The look depends on the document, the selection and the caret, so read it on each change of those.
  useStore((s) => s.doc);
  useStore((s) => s.sel);
  useStore((s) => s.text);
  const look = a.currentLook();
  if (!look) return null;
  const { doc } = get();
  const f: Fmt = { ...look, setChar: a.formatChar, setPara: a.formatPara };
  return (
    <>
      <section className="block">
        <div className="style-row">
          <Select
            label="Paragraph style"
            bare
            value={look.mixed.has("paraStyle") ? null : look.paraStyle}
            options={doc.paraStyles.map((s) => [s.id, s.name] as const)}
            onChange={a.applyParaStyle}
          />
          <Select
            label="Character style"
            bare
            value={look.mixed.has("charStyle") ? null : (look.charStyle ?? "")}
            options={[
              ["", "No letter style"],
              ...doc.charStyles.map((s) => [s.id, s.name] as const),
            ]}
            onChange={(id) => a.applyCharStyle(id || null)}
          />
        </div>
        {look.changed && (
          <div className="changed">
            <span className="dot" />
            <span>Changed from style</span>
            <button
              type="button"
              title="Update the style to match this text"
              onClick={() => run(command("redefine"))}
            >
              Update style
            </button>
            <button
              type="button"
              title="Clear the changes, so that the text looks like its style"
              onClick={() => run(command("clear"))}
            >
              Clear
            </button>
          </div>
        )}
        <TextBasics f={f} />
      </section>
      <TextMore f={f} id="text" />
    </>
  );
};

/* ---------- nothing selected ---------- */

const DocumentPanel = () => {
  const doc = useStore((s) => s.doc),
    page = useStore((s) => s.page),
    base = useStore((s) => s.base);
  const { setup } = doc,
    { margins } = setup;
  const margin = (k: keyof typeof margins, label: string) => (
    <Len
      label={label}
      min={0}
      value={margins[k]}
      onChange={(v, m) => setSetup({ margins: { ...margins, [k]: v } }, m && `${m} ${k}`)}
    />
  );
  const b = doc.bases.find((x) => x.id === base);
  return (
    <>
      {b ? (
        <section className="block">
          <Head title="Base page" />
          <TextField
            label="Name"
            value={b.name}
            onChange={(name) => name && a.renameBase(b.id, name)}
          />
          <p className="note">
            Used by {doc.pages.filter((p) => p.base === b.id).length} of {doc.pages.length} pages.
          </p>
          <div className="row buttons">
            <Button onClick={leaveBase}>Done</Button>
            <Button
              onClick={() => {
                a.removeBase(b.id);
                leaveBase();
              }}
            >
              Delete base page
            </Button>
          </div>
        </section>
      ) : (
        <section className="block">
          <Head title={`Page ${pageLabel(doc, page)}`} />
          <BaseSelect pages={[page]} />
          <Numbering page={page} />
        </section>
      )}
      <Fold id="doc" title="Document" open>
        <div className="row spread">
          <span>{sizeLabel(setup.w, setup.h, setup.unit)}</span>
          <Button onClick={() => run(command("setup"))}>Setup…</Button>
        </div>
        <Select
          label="Measure in"
          value={setup.unit}
          options={UNITS}
          onChange={(unit) => a.setSetup({ unit })}
        />
        <Check
          label="Facing pages"
          checked={setup.facing}
          onChange={(facing) => a.setSetup({ facing })}
        />
        <PrintingOn
          value={{ profile: setup.profile, customProfile: doc.customProfile }}
          onChange={a.setProfile}
        />
      </Fold>
      <Fold id="margins" title="Margins and columns" open>
        <div className="grid2">
          {margin("top", "Top")}
          {margin("bottom", "Bottom")}
          {margin("inside", setup.facing ? "Inside" : "Left")}
          {margin("outside", setup.facing ? "Outside" : "Right")}
          <Num
            label="Columns"
            min={1}
            max={40}
            value={setup.columns}
            onChange={(v, m) => setSetup({ columns: Math.round(v) }, m)}
          />
          <Len
            label="Gutter"
            title="Space between columns"
            min={0}
            value={setup.gutter}
            onChange={(gutter, m) => setSetup({ gutter }, m)}
          />
        </div>
      </Fold>
      <Fold id="grid" title="Bleed and baseline grid">
        <div className="grid2">
          <Len
            label="Bleed"
            title="Extra around the page that is cut off after printing"
            min={0}
            max={300}
            value={setup.bleed}
            onChange={(bleed, m) => setSetup({ bleed }, m)}
          />
          <span />
          <Len
            label="Starts at"
            min={0}
            value={setup.baseline.start}
            onChange={(start, m) => setSetup({ baseline: { ...setup.baseline, start } }, m)}
          />
          <Num
            label="Every"
            unit="pt"
            min={1}
            max={1000}
            value={setup.baseline.step}
            onChange={(step, m) => setSetup({ baseline: { ...setup.baseline, step } }, m)}
          />
        </div>
      </Fold>
    </>
  );
};
const setSetup = (setup: Partial<Setup>, merge?: string) =>
  edit((d) => ({ ...d, setup: { ...d.setup, ...setup } }), {}, merge);

const Head = ({ title, children }: { title: string; children?: ReactNode }) => (
  <header className="head">
    <h2 title={title}>{title}</h2>
    {children}
  </header>
);

const TYPE = { text: "Text frame", image: "Picture", shape: "Shape", line: "Line", table: "Table" };
export const Inspector = () => {
  const doc = useStore((s) => s.doc),
    sel = useStore((s) => s.sel),
    text = useStore((s) => s.text);
  let items = a.selected();
  // In a cell or frame that is being edited, the panel is about that frame.
  if (text && !items.length) {
    const cell = cellOf(doc, text.story);
    if (cell) items = [cell.table];
  }
  useEffect(() => {
    if (sel.length || text) document.querySelector(".inspector")?.scrollTo(0, 0);
  }, [sel, text?.story]);
  if (!items.length && !text)
    return (
      <div className="inspector">
        <DocumentPanel />
      </div>
    );
  const one = items.length === 1 ? items[0] : null;
  const locked = items.some((i) => i.locked || layerOf(doc, i)?.locked);
  const all = <T extends Item>(type: T["type"]) =>
    items.length && items.every((i) => i.type === type) ? (items as T[]) : null;
  const texts = all<TextItem>("text"),
    images = all<ImageItem>("image");
  return (
    <div className="inspector">
      <section className="block">
        <Head
          title={
            one
              ? one.name || one.type === "shape"
                ? itemName(doc, one)
                : TYPE[one.type]
              : items.length
                ? `${items.length} items`
                : "Text"
          }
        >
          {items.length > 1 && <Action id="group" icon="group" />}
          {items.length > 0 && (
            <IconButton
              label={items.every((i) => i.locked) ? "Unlock" : "Lock"}
              pressed={items.every((i) => i.locked)}
              onClick={() =>
                a.patchItems(sel.length ? sel : items.map((i) => i.id), (i) => ({
                  ...i,
                  locked: !items.every((x) => x.locked),
                }))
              }
            >
              <Icon name={items.every((i) => i.locked) ? "lock" : "unlock"} />
            </IconButton>
          )}
        </Head>
        {locked && (
          <p className="note">
            {items.some((i) => i.locked)
              ? "Locked. Unlock it to make changes."
              : "The layer is locked. Unlock it to make changes."}
          </p>
        )}
      </section>
      <fieldset className="plain" disabled={locked}>
        {!text && items.length > 0 && (
          <section className="block">
            <Position items={items} />
          </section>
        )}
        {images?.length === 1 && <PictureSection key={images[0].id} item={images[0]} />}
        {one?.type === "table" && <TableSection item={one} />}
        <TextSection />
        {texts && <FrameFold items={texts} />}
        {items.length > 0 && !text && (
          <>
            <Look items={items} open={!texts && !images && one?.type !== "table"} />
            <WrapFold items={items} />
            <ShadowFold items={items} />
            <LineUp count={items.length} />
          </>
        )}
      </fieldset>
    </div>
  );
};

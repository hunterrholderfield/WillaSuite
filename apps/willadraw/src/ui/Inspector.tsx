import { Button, IconButton, NumberField, Panel, Slider, Switch } from "@willasuite/ui";
import { type ReactNode, useEffect, useId, useState } from "react";
import { rememberText } from "../canvas/tools";
import { listFonts } from "../io/files";
import { boundsOfAll, frameOf } from "../model/geometry";
import { angleOf } from "../model/matrix";
import { leaves, pick } from "../model/tree";
import {
  type Artboard,
  BLEND_MODES,
  isStyled,
  type Node,
  type Paint,
  type TextNode,
} from "../model/types";
import * as a from "../state/actions";
import { canRun, command, run } from "../state/commands";
import { set, useStore } from "../state/store";
import { Icon } from "./icons";
import { asOneStep, Chip, PaintEditor } from "./PaintEditor";

const round = (v: number) => +v.toFixed(2);
const Select = <T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange(v: T): void;
}) => (
  <label className="field">
    <span>{label}</span>
    <select
      value={String(value)}
      onChange={(e) => onChange(options.find(([v]) => String(v) === e.target.value)![0])}
    >
      {options.map(([v, l]) => (
        <option key={v} value={String(v)}>
          {l}
        </option>
      ))}
    </select>
  </label>
);
const Action = ({ id, icon }: { id: string; icon: string }) => {
  const x = command(id),
    on = useStore((s) => canRun(x, s));
  return (
    <IconButton label={x.label} disabled={!on} onClick={() => run(x)}>
      <Icon name={icon} />
    </IconButton>
  );
};

const Frame = ({ ns }: { ns: Node[] }) => {
  const [lock, setLock] = useState(false),
    b = boundsOfAll(ns),
    f = frameOf(ns);
  if (!b || !f) return null;
  return (
    <div className="grid2">
      <NumberField
        label="X"
        value={round(b.x)}
        min={-1e6}
        max={1e6}
        onChange={(x) => a.setFrame({ x })}
      />
      <NumberField
        label="Y"
        value={round(b.y)}
        min={-1e6}
        max={1e6}
        onChange={(y) => a.setFrame({ y })}
      />
      <NumberField
        label="W"
        value={round(f.box.w)}
        min={0}
        max={1e6}
        onChange={(w) => a.setFrame({ w }, lock)}
      />
      <NumberField
        label="H"
        value={round(f.box.h)}
        min={0}
        max={1e6}
        onChange={(h) => a.setFrame({ h }, lock)}
      />
      <NumberField
        label="Turn"
        unit="°"
        value={round(angleOf(f.f))}
        min={-360}
        max={360}
        onChange={(angle) => a.setFrame({ angle })}
      />
      <div className="row end">
        <IconButton label="Keep proportions" pressed={lock} onClick={() => setLock(!lock)}>
          <Icon name="link" />
        </IconButton>
        <Action id="flipX" icon="flipX" />
        <Action id="flipY" icon="flipY" />
      </div>
    </div>
  );
};

const Arrange = ({ count }: { count: number }) => (
  <Panel title={count > 1 ? "Line up" : "Line up with board"}>
    <div className="row wrap">
      {(["left", "center", "right", "top", "middle", "bottom"] as const).map((k) => (
        <IconButton
          key={k}
          label={
            {
              left: "Left edges",
              center: "Centers, side to side",
              right: "Right edges",
              top: "Top edges",
              middle: "Centers, up and down",
              bottom: "Bottom edges",
            }[k]
          }
          onClick={() => a.align(k)}
        >
          <Icon name={k} />
        </IconButton>
      ))}
      <IconButton
        label="Even gaps side to side"
        disabled={count < 3}
        onClick={() => a.distribute("x")}
      >
        <Icon name="spreadX" />
      </IconButton>
      <IconButton
        label="Even gaps up and down"
        disabled={count < 3}
        onClick={() => a.distribute("y")}
      >
        <Icon name="spreadY" />
      </IconButton>
    </div>
  </Panel>
);

const Section = ({
  title,
  paint,
  open,
  onToggle,
  children,
}: {
  title: string;
  paint: Paint;
  open: boolean;
  onToggle(): void;
  children: ReactNode;
}) => (
  <section className="paint-section">
    <button type="button" className="paint-head" aria-expanded={open} onClick={onToggle}>
      <Chip paint={paint} ring={title === "Stroke"} />
      <h2>{title}</h2>
      <Icon name="caret" />
    </button>
    {open && children}
  </section>
);

const Paints = ({ ns }: { ns: Node[] }) => {
  const [open, setOpen] = useState<"fill" | "stroke" | null>("fill"),
    own = useStore((s) => s.style);
  const first = ns.flatMap(leaves).find(isStyled),
    st = first ? first.style : own;
  if (ns.length && !first) return null;
  const flip = (k: "fill" | "stroke") => () => setOpen(open === k ? null : k);
  return (
    <>
      <Section title="Fill" paint={st.fill} open={open === "fill"} onToggle={flip("fill")}>
        <PaintEditor paint={st.fill} fallback="#f2b45c" onChange={(p) => a.setPaint("fill", p)} />
      </Section>
      <Section title="Stroke" paint={st.stroke} open={open === "stroke"} onToggle={flip("stroke")}>
        <PaintEditor
          paint={st.stroke}
          fallback="#23303a"
          onChange={(p) => a.setPaint("stroke", p)}
        />
        {st.stroke.type !== "none" && (
          <div className="grid2">
            <NumberField
              label="Width"
              value={round(st.strokeWidth)}
              min={0}
              max={2000}
              onChange={(strokeWidth) => a.setStyle({ strokeWidth })}
            />
            <Select
              label="Ends"
              value={st.cap}
              options={[
                ["butt", "Flat"],
                ["round", "Round"],
                ["square", "Square"],
              ]}
              onChange={(cap) => a.setStyle({ cap })}
            />
            <NumberField
              label="Dash"
              value={round(st.dash[0] ?? 0)}
              min={0}
              max={2000}
              onChange={(d) => a.setStyle({ dash: d ? [d, st.dash[1] || d] : [] })}
            />
            <Select
              label="Joins"
              value={st.join}
              options={[
                ["miter", "Sharp"],
                ["round", "Round"],
                ["bevel", "Cut"],
              ]}
              onChange={(join) => a.setStyle({ join })}
            />
            {st.dash.length > 0 && (
              <NumberField
                label="Gap"
                value={round(st.dash[1] ?? st.dash[0])}
                min={0}
                max={2000}
                onChange={(g) => a.setStyle({ dash: [st.dash[0], g] })}
              />
            )}
          </div>
        )}
      </Section>
    </>
  );
};

let fontCache: Promise<string[]> | null = null;
const TextPanel = ({ n }: { n: TextNode }) => {
  const [fonts, setFonts] = useState<string[]>([]),
    [draft, setDraft] = useState<string | null>(null),
    id = useId();
  useEffect(() => {
    fontCache ??= listFonts();
    void fontCache.then(setFonts);
  }, []);
  const put = (change: Partial<TextNode>) => {
    rememberText(change);
    a.patch(change);
  };
  const setFont = (font: string) => {
    setDraft(null);
    if (font.trim() && font !== n.font) put({ font: font.trim() });
  };
  return (
    <Panel title="Text">
      <label className="field wide">
        <span>Font</span>
        <input
          type="text"
          list={id}
          value={draft ?? n.font}
          onChange={(e) => {
            if (fonts.includes(e.target.value)) setFont(e.target.value);
            else setDraft(e.target.value);
          }}
          onBlur={() => draft !== null && setFont(draft)}
          onKeyDown={(e) => {
            if (e.key === "Enter") setFont(e.currentTarget.value);
          }}
        />
        <datalist id={id}>
          {fonts.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
      </label>
      <div className="grid2">
        <NumberField
          label="Size"
          value={round(n.size)}
          min={1}
          max={5000}
          onChange={(size) => put({ size })}
        />
        <Select
          label="Weight"
          value={n.weight}
          options={[
            [300, "Light"],
            [400, "Regular"],
            [500, "Medium"],
            [600, "Semibold"],
            [700, "Bold"],
            [900, "Black"],
            ...([300, 400, 500, 600, 700, 900].includes(n.weight)
              ? []
              : [[n.weight, String(n.weight)] as const]),
          ]}
          onChange={(weight) => put({ weight })}
        />
        <NumberField
          label="Lines"
          value={round(n.leading)}
          min={0.5}
          max={5}
          step={0.05}
          onChange={(leading) => put({ leading })}
        />
        <NumberField
          label="Spacing"
          value={round(n.tracking)}
          min={-100}
          max={500}
          step={0.5}
          onChange={(tracking) => put({ tracking })}
        />
        <Select
          label="Align"
          value={n.align}
          options={[
            ["left", "Left"],
            ["center", "Center"],
            ["right", "Right"],
          ]}
          onChange={(align) => put({ align })}
        />
        <Switch label="Italic" checked={n.italic} onChange={(italic) => put({ italic })} />
      </div>
    </Panel>
  );
};

const BoardPanel = ({ b, count }: { b: Artboard; count: number }) => (
  <Panel
    title="Board"
    actions={
      <span className="row">
        <IconButton label="New board" onClick={a.addBoard}>
          <Icon name="plus" />
        </IconButton>
        <IconButton
          label="Delete this board"
          disabled={count < 2}
          onClick={() => a.deleteBoard(b.id)}
        >
          <Icon name="trash" />
        </IconButton>
      </span>
    }
  >
    {count > 1 && <BoardList />}
    <div className="grid2">
      <NumberField
        label="W"
        value={round(b.w)}
        min={1}
        max={50000}
        onChange={(w) => a.patchBoard(b.id, { w })}
      />
      <NumberField
        label="H"
        value={round(b.h)}
        min={1}
        max={50000}
        onChange={(h) => a.patchBoard(b.id, { h })}
      />
      <NumberField
        label="X"
        value={round(b.x)}
        min={-1e6}
        max={1e6}
        onChange={(x) => a.patchBoard(b.id, { x })}
      />
      <NumberField
        label="Y"
        value={round(b.y)}
        min={-1e6}
        max={1e6}
        onChange={(y) => a.patchBoard(b.id, { y })}
      />
    </div>
    <label className="field">
      <span>Name</span>
      <input
        type="text"
        key={b.id + b.name}
        defaultValue={b.name}
        onBlur={(e) => {
          const name = e.target.value.trim();
          if (name && name !== b.name) a.patchBoard(b.id, { name });
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </label>
    <Switch
      label="Transparent background"
      checked={b.color === null}
      onChange={(on) => a.patchBoard(b.id, { color: on ? null : "#ffffff" })}
    />
    {b.color !== null && (
      <label className="field">
        <span>Background</span>
        <input
          type="color"
          value={b.color}
          onChange={(e) => a.patchBoard(b.id, { color: e.target.value })}
        />
      </label>
    )}
    <Button onClick={a.fitBoardToArt}>Fit board to artwork</Button>
  </Panel>
);
const BoardList = () => {
  const boards = useStore((s) => s.doc.artboards),
    on = useStore((s) => s.board);
  return (
    <fieldset className="kinds wrap" aria-label="Boards">
      {boards.map((b) => (
        <button
          type="button"
          aria-pressed={b.id === on}
          key={b.id}
          onClick={() => {
            set({ board: b.id });
            a.zoomTo(b);
          }}
        >
          {b.name}
        </button>
      ))}
    </fieldset>
  );
};

export const Inspector = () => {
  const doc = useStore((s) => s.doc),
    sel = useStore((s) => s.sel),
    board = useStore((s) => s.board),
    tool = useStore((s) => s.tool);
  const sides = useStore((s) => s.polygonSides),
    points = useStore((s) => s.starPoints),
    anchors = useStore((s) => s.anchors.length);
  const ns = pick(doc, sel),
    one = ns.length === 1 ? ns[0] : null,
    all = ns.flatMap(leaves);
  const text = ns.find((n): n is TextNode => n.type === "text"),
    star = one?.type === "star" ? one : null;
  const b = doc.artboards.find((x) => x.id === board) ?? doc.artboards[0];
  if (!ns.length)
    return (
      <div className="inspector">
        {(tool === "polygon" || tool === "star") && (
          <Panel title={tool === "star" ? "Next star" : "Next polygon"}>
            {tool === "star" ? (
              <NumberField
                label="Points"
                value={points}
                min={3}
                max={60}
                onChange={(starPoints) => set({ starPoints })}
              />
            ) : (
              <NumberField
                label="Sides"
                value={sides}
                min={3}
                max={60}
                onChange={(polygonSides) => set({ polygonSides })}
              />
            )}
          </Panel>
        )}
        <BoardPanel b={b} count={doc.artboards.length} />
        <Paints ns={ns} />
      </div>
    );
  return (
    <div className="inspector">
      <Panel title={one ? one.name : `${ns.length} objects`}>
        <Frame ns={ns} />
      </Panel>
      {anchors > 0 && (
        <Panel title={anchors === 1 ? "1 point" : `${anchors} points`}>
          <div className="row wrap">
            {["corner", "smooth", "cutPath"].map((id) => (
              <Button
                key={id}
                disabled={id === "cutPath" && anchors !== 1}
                onClick={() => run(command(id))}
              >
                {{ corner: "Corner", smooth: "Smooth", cutPath: "Cut here" }[id]}
              </Button>
            ))}
          </div>
        </Panel>
      )}
      {one?.type === "rect" && (
        <div onPointerDown={asOneStep}>
          <Slider
            label="Round corners"
            value={round(Math.min(one.radius, one.w / 2, one.h / 2))}
            min={0}
            max={Math.max(1, Math.round(Math.min(one.w, one.h) / 2))}
            onChange={(radius) => a.patch({ radius })}
          />
        </div>
      )}
      {star && (
        <NumberField
          label={star.inner < 1 ? "Points" : "Sides"}
          value={star.points}
          min={3}
          max={60}
          onChange={(p) => {
            a.patch({ points: Math.round(p) });
            set(star.inner < 1 ? { starPoints: Math.round(p) } : { polygonSides: Math.round(p) });
          }}
        />
      )}
      {star && star.inner < 1 && (
        <div onPointerDown={asOneStep}>
          <Slider
            label="Depth"
            value={Math.round((1 - star.inner) * 100)}
            min={1}
            max={95}
            unit="%"
            onChange={(v) => a.patch({ inner: 1 - v / 100 })}
          />
        </div>
      )}
      {text && <TextPanel n={text} />}
      <Paints ns={ns} />
      <Panel title="Look">
        <div onPointerDown={asOneStep}>
          <Slider
            label="Opacity"
            value={Math.round(ns[0].opacity * 100)}
            min={0}
            max={100}
            unit="%"
            onChange={(v) => a.patch({ opacity: v / 100 })}
          />
        </div>
        <Select
          label="Blend"
          value={ns[0].blend}
          options={BLEND_MODES.map(
            (m) => [m, m[0].toUpperCase() + m.slice(1).replace("-", " ")] as const,
          )}
          onChange={(blend) => a.patch({ blend })}
        />
      </Panel>
      <Arrange count={ns.length} />
      {all.length > 1 && (
        <Panel title="Combine shapes">
          <div className="row wrap">
            {["unite", "subtract", "intersect", "exclude", "divide"].map((k) => (
              <Action key={k} id={k} icon={k} />
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
};

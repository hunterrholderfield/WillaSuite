/** What can be set for the tool in hand, or for what is selected. */
import { Button, IconButton } from "@willasuite/ui";
import { useEffect, useState } from "react";
import { boxMatrix } from "../model/geometry";
import { fitText, naturalWidth } from "../model/marks";
import type { BlockEdit, Family, Mark, TextBox } from "../model/types";
import { deleteSelected } from "../state/commands";
import {
  changeMark,
  editPage,
  findMark,
  get,
  type Prefs,
  pageById,
  set,
  setPrefs,
  useStore,
} from "../state/store";
import { contentOf } from "../view/blocksOf";
import { changeBlock } from "../view/ContentLayer";
import { Icon } from "./icons";

const SWATCHES: Record<string, string[]> = {
  highlight: ["#ffd84d", "#9be38c", "#8fd0ff", "#ffb0d0", "#ffb870"],
  line: ["#d4372c", "#3a45b8", "#2f9468", "#1d1c22", "#e0861f"],
};
const Colors = ({
  value,
  set: put,
  kind,
  label = "Color",
}: {
  value: string | null;
  set(c: string | null): void;
  kind: string;
  label?: string;
}) => {
  const list = SWATCHES[kind] ?? SWATCHES.line;
  return (
    <fieldset className="swatches" aria-label={label}>
      {label !== "Color" && <span className="opt-label">{label}</span>}
      {label === "Fill" && (
        <button
          type="button"
          className="swatch none"
          aria-label="No fill"
          title="No fill"
          aria-pressed={value === null}
          onClick={() => put(null)}
        />
      )}
      {list.map((c) => (
        <button
          key={c}
          type="button"
          className="swatch"
          aria-label={c}
          aria-pressed={value?.toLowerCase() === c}
          style={{ background: c }}
          onClick={() => put(c)}
        />
      ))}
      <label
        className={`swatch any${value && !list.includes(value.toLowerCase()) ? " on" : ""}`}
        title="Another color"
        style={value && !list.includes(value.toLowerCase()) ? { background: value } : undefined}
      >
        <input
          type="color"
          aria-label="Another color"
          value={value ?? "#ffffff"}
          onChange={(e) => put(e.target.value)}
        />
      </label>
    </fieldset>
  );
};
const Width = ({ value, set: put }: { value: number; set(n: number): void }) => (
  <label className="opt">
    <span className="opt-label">Width</span>
    <select value={value} onChange={(e) => put(Number(e.target.value))}>
      {[...new Set([0.5, 1, 2, 3, 4, 6, 8, 12, value])]
        .sort((a, b) => a - b)
        .map((n) => (
          <option key={n} value={n}>
            {n} pt
          </option>
        ))}
    </select>
  </label>
);
const FAMILIES: [Family, string][] = [
  ["sans", "Sans"],
  ["serif", "Serif"],
  ["mono", "Mono"],
];
const Size = ({ value, set: put }: { value: number; set(n: number): void }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const done = () => {
    const n = Number(draft?.replace(",", "."));
    if (draft && n > 0) put(Math.min(400, Math.max(2, n)));
    setDraft(null);
  };
  return (
    <label className="opt size">
      <input
        type="text"
        inputMode="decimal"
        aria-label="Text size"
        list="sizes"
        value={draft ?? String(Math.round(value * 10) / 10)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === "Enter") done();
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            setDraft(null);
            put(Math.max(2, Math.round(value) + (e.key === "ArrowUp" ? 1 : -1)));
          }
        }}
      />
      <span>pt</span>
      <datalist id="sizes">
        {[8, 9, 10, 11, 12, 14, 18, 24, 36, 48].map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
    </label>
  );
};
interface Look {
  family: Family;
  size: number;
  bold: boolean;
  italic: boolean;
  color: string;
}
const TextLook = ({ look, set: put }: { look: Look; set(l: Partial<Look>): void }) => (
  <>
    <select
      aria-label="Font"
      value={look.family}
      onChange={(e) => put({ family: e.target.value as Family })}
    >
      {FAMILIES.map(([f, name]) => (
        <option key={f} value={f}>
          {name}
        </option>
      ))}
    </select>
    <Size value={look.size} set={(size) => put({ size })} />
    <IconButton label="Bold" pressed={look.bold} onClick={() => put({ bold: !look.bold })}>
      <Icon name="bold" />
    </IconButton>
    <IconButton label="Italic" pressed={look.italic} onClick={() => put({ italic: !look.italic })}>
      <Icon name="italic" />
    </IconButton>
    <Colors kind="text" value={look.color} set={(c) => c && put({ color: c })} />
  </>
);
const Align = ({
  value,
  set: put,
}: {
  value: TextBox["align"];
  set(a: TextBox["align"]): void;
}) => (
  <>
    {(["left", "center", "right"] as const).map((a) => (
      <IconButton key={a} label={`Align ${a}`} pressed={value === a} onClick={() => put(a)}>
        <Icon name={{ left: "alignLeft", center: "alignCenter", right: "alignRight" }[a]} />
      </IconButton>
    ))}
  </>
);
const STAMPS = [
  "APPROVED",
  "DRAFT",
  "CONFIDENTIAL",
  "PAID",
  "RECEIVED",
  "FINAL",
  "COPY",
  "VOID",
  "SIGN HERE",
];
const StampLabel = ({ value, set: put }: { value: string; set(s: string): void }) => (
  <label className="opt">
    <span className="opt-label">Says</span>
    <input
      type="text"
      list="stamps"
      maxLength={40}
      value={value}
      onChange={(e) => put(e.target.value.toUpperCase())}
    />
    <datalist id="stamps">
      {STAMPS.map((s) => (
        <option key={s} value={s} />
      ))}
    </datalist>
  </label>
);
const Remove = () => (
  <IconButton label="Delete (Del)" onClick={deleteSelected}>
    <Icon name="trash" />
  </IconButton>
);
const FieldOptions = ({ m }: { m: Extract<Mark, { kind: "field" }> }) => {
  const [draft, setDraft] = useState(m.options.join(", "));
  useEffect(() => setDraft(m.options.join(", ")), [m.id]);
  return (
    <>
      <label className="opt">
        <span className="opt-label">Name</span>
        <input
          type="text"
          value={m.name}
          onChange={(e) => changeMark(m.id, { name: e.target.value }, `name-${m.id}`)}
        />
      </label>
      {m.type === "choice" && (
        <label className="opt wide">
          <span className="opt-label">Choices</span>
          <input
            type="text"
            value={draft}
            placeholder="First, Second"
            onChange={(e) => {
              setDraft(e.target.value);
              changeMark(
                m.id,
                {
                  options: [
                    ...new Set(
                      e.target.value
                        .split(",")
                        .map((x) => x.trim())
                        .filter(Boolean),
                    ),
                  ],
                },
                `options-${m.id}`,
              );
            }}
          />
        </label>
      )}
      {m.type === "text" && (
        <label className="opt">
          <input
            type="checkbox"
            checked={m.multiline}
            onChange={(e) => changeMark(m.id, { multiline: e.target.checked })}
          />
          Many lines
        </label>
      )}
      <label className="opt">
        <input
          type="checkbox"
          checked={m.required}
          onChange={(e) => changeMark(m.id, { required: e.target.checked })}
        />
        Required
      </label>
    </>
  );
};
const COLOR_OF: Record<string, keyof Prefs["colors"]> = {
  highlight: "highlight",
  underline: "underline",
  strike: "strike",
  note: "note",
  ink: "ink",
  rect: "shape",
  ellipse: "shape",
  line: "shape",
  arrow: "shape",
  stamp: "stamp",
};
/** The last choice is also the one for the next mark. */
const colorPref = (kind: string, color: string) => {
  const key = COLOR_OF[kind];
  if (key) setPrefs({ colors: { ...get().prefs.colors, [key]: color } });
};
const MarkOptions = ({ m }: { m: Mark }) => {
  const change = (c: Partial<Mark>, tag?: string) =>
    changeMark<Mark>(m.id, c, tag && `${tag}-${m.id}`);
  return (
    <>
      {m.kind === "text" && (
        <>
          <TextLook
            look={m}
            set={(l) => {
              let next = { ...m, ...l };
              // A single line of text keeps being one line when its letters grow.
              const single = naturalWidth(m.text, m) <= m.box.w + 0.5 && !("color" in l);
              const need = naturalWidth(next.text, next) + 1;
              if (single && need > next.box.w) {
                const k = (need - next.box.w) / 2,
                  t = boxMatrix(m.box);
                if (m.align === "left")
                  next = {
                    ...next,
                    box: {
                      ...next.box,
                      w: need,
                      cx: next.box.cx + k * t[0],
                      cy: next.box.cy + k * t[1],
                    },
                  };
                else next = { ...next, box: { ...next.box, w: need } };
              }
              change(fitText(next), "look");
              const { color, ...rest } = l;
              setPrefs({
                ...rest,
                ...(color ? { colors: { ...get().prefs.colors, text: color } } : {}),
              });
            }}
          />
          <Align
            value={m.align}
            set={(align) => {
              change({ align });
              setPrefs({ align });
            }}
          />
        </>
      )}
      {m.kind === "field" && <FieldOptions m={m} />}
      {m.kind === "stamp" && (
        <StampLabel value={m.label} set={(label) => change({ label }, "label")} />
      )}
      {"color" in m && m.kind !== "text" && (
        <Colors
          kind={m.kind}
          value={m.color}
          set={(c) => {
            if (!c) return;
            change({ color: c }, "color");
            colorPref(m.kind, c);
          }}
        />
      )}
      {(m.kind === "ink" || "from" in m) && (
        <Width
          value={m.width}
          set={(width) => {
            change({ width });
            setPrefs(m.kind === "ink" ? { inkWidth: width } : { shapeWidth: width });
          }}
        />
      )}
      {(m.kind === "rect" || m.kind === "ellipse") && (
        <Colors
          kind="highlight"
          label="Fill"
          value={m.fill}
          set={(fill) => {
            change({ fill }, "fill");
            setPrefs({ fill });
          }}
        />
      )}
      {m.kind === "redact" && (
        <span className="opt-note">What is under it leaves the file when you save.</span>
      )}
      <Remove />
    </>
  );
};
const PickOptions = () => {
  const pick = useStore((s) => s.pick),
    page = useStore((s) => (s.pick ? pageById(s.pick.page, s.doc) : undefined));
  if (!pick || !page) return null;
  const edit = pick.kind === "block" ? page.blocks[pick.id] : page.images[pick.id];
  const reset = () => {
    editPage(page.id, (p) => {
      const key = pick.kind === "block" ? "blocks" : "images",
        { [pick.id]: _, ...rest } = p[key];
      return { ...p, [key]: rest };
    });
  };
  const back = edit && (
    <Button variant="plain" onClick={reset}>
      Put back
    </Button>
  );
  if (pick.kind === "image")
    return (
      <>
        {back}
        <Remove />
      </>
    );
  const b = contentOf(page).blocks.find((x) => x.id === pick.id);
  if (!b) return null;
  const e = edit as BlockEdit | undefined,
    style = b.lines[0].chars[0].style;
  return (
    <>
      <Button onClick={() => set({ typing: `block-${pick.id}` })}>Edit text</Button>
      <TextLook
        look={{
          family: e?.family ?? style.font.family,
          size: e?.size ?? b.size,
          bold: e?.bold ?? style.font.bold,
          italic: e?.italic ?? style.font.italic,
          color: e?.color ?? style.color ?? "#000000",
        }}
        set={(l) => changeBlock(page.id, pick.id, l, `block-${pick.id}`)}
      />
      {back}
      <Remove />
    </>
  );
};
const ToolOptions = () => {
  const tool = useStore((s) => s.tool),
    p = useStore((s) => s.prefs);
  const kind = COLOR_OF[tool];
  if (tool === "text")
    return (
      <>
        <TextLook
          look={{ ...p, color: p.colors.text }}
          set={({ color, ...l }) =>
            setPrefs({ ...l, ...(color ? { colors: { ...p.colors, text: color } } : {}) })
          }
        />
        <Align value={p.align} set={(align) => setPrefs({ align })} />
      </>
    );
  if (!kind) return null;
  return (
    <>
      {tool === "stamp" && <StampLabel value={p.stamp} set={(stamp) => setPrefs({ stamp })} />}
      <Colors kind={tool} value={p.colors[kind]} set={(c) => c && colorPref(tool, c)} />
      {tool === "ink" && <Width value={p.inkWidth} set={(inkWidth) => setPrefs({ inkWidth })} />}
      {kind === "shape" && (
        <Width value={p.shapeWidth} set={(shapeWidth) => setPrefs({ shapeWidth })} />
      )}
      {(tool === "rect" || tool === "ellipse") && (
        <Colors kind="highlight" label="Fill" value={p.fill} set={(fill) => setPrefs({ fill })} />
      )}
    </>
  );
};
export const Options = () => {
  const mark = useStore((s) => findMark(s.sel, s.doc)?.mark),
    picked = useStore((s) => !!s.pick);
  return (
    <div className="options">
      {mark ? <MarkOptions m={mark} /> : picked ? <PickOptions /> : <ToolOptions />}
    </div>
  );
};

/** Controls for how text looks. The inspector uses them for text on the page, the Styles tab for a style. */
import { IconButton } from "@willasuite/ui";
import { useMemo, useState } from "react";
import { BLACK, type CharProps, type ParaProps, type Rule, type Tab } from "../model/types";
import { useStore } from "../state/store";
import { families } from "../text/fonts";
import { Check, Fold, Icons, Len, Num, PaintField, Popover, Select, TextField } from "./controls";
import { Icon } from "./icons";
import { TextSample } from "./TextSample";

export interface Fmt {
  char: CharProps;
  para: ParaProps;
  /** Names of properties that differ within the text. */
  mixed: Set<string>;
  setChar(p: Partial<CharProps>, merge?: string): void;
  setPara(p: Partial<ParaProps>, merge?: string): void;
}

const WEIGHTS: Record<number, string> = {
  100: "Thin",
  200: "Extra light",
  300: "Light",
  400: "Regular",
  500: "Medium",
  600: "Semibold",
  700: "Bold",
  800: "Extra bold",
  900: "Black",
};
const useFamilies = () => {
  const rev = useStore((s) => s.fontsRev);
  return useMemo(() => families(), [rev]);
};

const FontList = ({ value, onPick }: { value: string | null; onPick(family: string): void }) => {
  const all = useFamilies(),
    [q, setQ] = useState(""),
    [at, setAt] = useState(-1);
  const word = q.trim().toLowerCase(),
    starts = (f: { family: string }) => +f.family.toLowerCase().startsWith(word);
  const found = all
    .filter((f) => f.family.toLowerCase().includes(word))
    .sort((x, y) => starts(y) - starts(x));
  const current = at >= 0 ? at : Math.max(0, q ? 0 : found.findIndex((f) => f.family === value));
  const move = (to: number) => {
    setAt(to);
    document.querySelector(`#font-${to}`)?.scrollIntoView({ block: "nearest" });
  };
  return (
    <>
      <input
        type="text"
        className="find small"
        placeholder="Search fonts"
        role="combobox"
        aria-label="Search fonts"
        aria-expanded="true"
        aria-controls="font-list"
        aria-activedescendant={`font-${current}`}
        ref={(el) => {
          if (el && !el.dataset.ready) {
            el.dataset.ready = "1";
            requestAnimationFrame(() => {
              el.focus();
              document.querySelector(`#font-${current}`)?.scrollIntoView({ block: "center" });
            });
          }
        }}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setAt(-1);
        }}
        onKeyDown={(e) => {
          const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
          if (by && found.length) {
            e.preventDefault();
            move((current + by + found.length) % found.length);
          } else if (e.key === "Enter" && found[current]) {
            e.preventDefault();
            onPick(found[current].family);
          }
        }}
      />
      <div className="font-list" id="font-list" role="listbox" aria-label="Fonts">
        {found.map((f, i) => (
          <button
            type="button"
            key={f.family}
            id={`font-${i}`}
            role="option"
            tabIndex={-1}
            aria-selected={i === current}
            className={f.family === value ? "on" : ""}
            onClick={() => onPick(f.family)}
          >
            {f.bundled ? (
              <TextSample
                text={f.family}
                look={{ family: f.family, weight: 400, italic: false }}
                size={16}
              />
            ) : (
              <span className="cut" style={{ fontFamily: `"${f.family}"`, fontSize: 16 }}>
                {f.family}
              </span>
            )}
          </button>
        ))}
        {!found.length && <p className="note">No font has that name.</p>}
      </div>
    </>
  );
};

/** What is used all the time. */
export const TextBasics = ({ f, only }: { f: Fmt; only?: "char" }) => {
  const { char: c, para: p, mixed, setChar, setPara } = f;
  const all = useFamilies(),
    face = all.find((x) => x.family === c.family);
  const has = (k: keyof CharProps | keyof ParaProps) => !mixed.has(k);
  const weights = [...new Set(face?.weights.map((w) => w.weight) ?? [])].sort((a, b) => a - b);
  if (!weights.includes(c.weight)) weights.push(c.weight);
  const toggle = (label: string, icon: string, on: boolean, run: () => void, off = false) => (
    <IconButton label={label} pressed={on} disabled={off} onClick={run}>
      <Icon name={icon} />
    </IconButton>
  );
  return (
    <>
      <Popover
        label={`Font: ${has("family") ? c.family : "mixed"}`}
        className="font-button"
        width={268}
        button={
          <>
            <span className={face ? "cut" : "cut missing"}>
              {has("family") ? c.family : "Mixed fonts"}
            </span>
            <Icon name="down" />
          </>
        }
      >
        {(close) => (
          <FontList
            value={has("family") ? c.family : null}
            onPick={(family) => {
              setChar({ family });
              close();
            }}
          />
        )}
      </Popover>
      <div className="grid2">
        <Select
          label="Weight"
          bare
          value={has("weight") ? c.weight : null}
          options={weights.map((w) => [w, WEIGHTS[w] ?? String(w)] as const)}
          onChange={(weight) => setChar({ weight })}
        />
        <Num
          label="Size"
          unit="pt"
          min={1}
          max={2000}
          value={has("size") ? c.size : null}
          onChange={(size, merge) => setChar({ size: +size.toFixed(2) }, merge)}
        />
        <Num
          label="Lines"
          title="Line spacing, from baseline to baseline. Empty for automatic."
          unit="pt"
          min={0}
          max={5000}
          base={c.size * 1.2}
          empty={has("leading") ? "Auto" : "Mixed"}
          value={has("leading") && c.leading !== "auto" ? c.leading : null}
          onEmpty={() => setChar({ leading: "auto" })}
          onChange={(leading, merge) => setChar({ leading: +leading.toFixed(2) }, merge)}
        />
        <Num
          label="Letters"
          title="Letter spacing, in thousandths of the text size"
          min={-300}
          max={2000}
          step={5}
          value={has("tracking") ? c.tracking : null}
          onChange={(tracking, merge) => setChar({ tracking }, merge)}
        />
      </div>
      <div className="row format-row">
        {toggle("Bold", "bold", has("weight") && c.weight >= 600, () =>
          setChar({ weight: c.weight >= 600 ? 400 : 700 }),
        )}
        {toggle(
          "Italic",
          "italic",
          has("italic") && c.italic,
          () => setChar({ italic: !c.italic }),
          !c.italic && !!face && !face.weights.some((w) => w.italic),
        )}
        {toggle("Underline", "underline", has("underline") && c.underline, () =>
          setChar({ underline: !c.underline }),
        )}
        {toggle("Strikethrough", "strike", has("strike") && c.strike, () =>
          setChar({ strike: !c.strike }),
        )}
        <span className="push">
          <ColorButton f={f} />
        </span>
      </div>
      {only !== "char" && (
        <Icons
          label="Alignment"
          value={has("align") ? p.align : null}
          options={[
            ["left", "Align left", "alignLeft"],
            ["center", "Align center", "alignCenter"],
            ["right", "Align right", "alignRight"],
            ["justify", "Justify", "alignJustify"],
            ["force", "Justify every line", "alignForce"],
          ]}
          onChange={(align) => setPara({ align })}
        />
      )}
    </>
  );
};
const ColorButton = ({ f }: { f: Fmt }) => (
  <PaintField
    label="Color"
    value={f.char.color}
    mixed={f.mixed.has("color")}
    onChange={(color, merge) => color && f.setChar({ color }, merge)}
  />
);

/** A typed address, ready for a PDF. */
const asLink = (text: string): string | null => {
  const t = text.trim();
  if (!t) return null;
  if (/^[a-z][a-z\d+.-]*:/i.test(t)) return t;
  return /^[^\s@/]+@[^\s@/]+$/.test(t) ? `mailto:${t}` : `https://${t}`;
};

const RuleFields = ({
  label,
  rule,
  onChange,
}: {
  label: string;
  rule: Rule | null;
  onChange(r: Rule | null, merge?: string): void;
}) => (
  <>
    <Check
      label={label}
      checked={!!rule}
      onChange={(on) =>
        onChange(on ? { width: 0.5, color: { swatch: BLACK, tint: 100 }, offset: 4 } : null)
      }
    />
    {rule && (
      <div className="sub">
        <div className="grid2">
          <Num
            label="Width"
            unit="pt"
            min={0.1}
            max={200}
            step={0.25}
            value={rule.width}
            onChange={(width, merge) => onChange({ ...rule, width }, merge)}
          />
          <Num
            label="Gap"
            title="Distance from the baseline of the text"
            unit="pt"
            min={-500}
            max={500}
            value={rule.offset}
            onChange={(offset, merge) => onChange({ ...rule, offset }, merge)}
          />
        </div>
        <PaintField
          label="Color"
          value={rule.color}
          onChange={(color, merge) => color && onChange({ ...rule, color }, merge)}
        />
      </div>
    )}
  </>
);

const TabsEditor = ({ f }: { f: Fmt }) => {
  const { tabs } = f.para,
    put = (next: Tab[], merge?: string) =>
      f.setPara({ tabs: [...next].sort((a, b) => a.pos - b.pos) }, merge);
  const patch = (i: number, p: Partial<Tab>, merge?: string) =>
    put(
      tabs.map((t, k) => (k === i ? { ...t, ...p } : t)),
      merge,
    );
  return (
    <div className="tabs-editor">
      <div className="sub-head">
        <span>Tab stops</span>
        <IconButton
          label="Add a tab stop"
          onClick={() =>
            put([...tabs, { pos: (tabs.at(-1)?.pos ?? 0) + 72, align: "left", leader: "" }])
          }
        >
          <Icon name="plus" />
        </IconButton>
      </div>
      {f.mixed.has("tabs") && <p className="note">The paragraphs have different tab stops.</p>}
      {tabs.map((t, i) => (
        <div className="tab-row" key={i}>
          <Len
            label="At"
            min={0}
            value={t.pos}
            onChange={(pos, merge) => patch(i, { pos }, merge)}
          />
          <Select
            label="Tab alignment"
            bare
            value={t.align}
            options={[
              ["left", "Left"],
              ["center", "Center"],
              ["right", "Right"],
              ["decimal", "Decimal"],
            ]}
            onChange={(align) => patch(i, { align })}
          />
          <Select
            label="Fill the gap with"
            bare
            value={t.leader}
            options={[
              ["", "No fill"],
              [".", "....."],
              ["_", "_____"],
              ["-", "-----"],
              ["·", "·····"],
              ...(["", ".", "_", "-", "·"].includes(t.leader)
                ? []
                : [[t.leader, t.leader] as const]),
            ]}
            onChange={(leader) => patch(i, { leader })}
          />
          <IconButton label="Delete tab stop" onClick={() => put(tabs.filter((_, k) => k !== i))}>
            <Icon name="close" />
          </IconButton>
        </div>
      ))}
    </div>
  );
};

/** Everything else, in sections that stay closed until they are needed. */
export const TextMore = ({ f, id, only }: { f: Fmt; id: string; only?: "char" }) => {
  const { char: c, para: p, mixed, setChar, setPara } = f;
  const has = (k: keyof CharProps | keyof ParaProps) => !mixed.has(k);
  const len = (k: "left" | "right" | "first" | "before" | "after", label: string, min = 0) => (
    <Len
      label={label}
      min={min}
      max={5000}
      value={has(k) ? p[k] : null}
      onChange={(v, merge) => setPara({ [k]: v }, merge)}
    />
  );
  return (
    <>
      {only !== "char" && (
        <Fold id={`${id}.para`} title="Paragraph">
          <div className="grid2">
            {len("before", "Before")}
            {len("after", "After")}
            {len("left", "Left")}
            {len("right", "Right")}
            {len("first", "First line", -5000)}
            <span />
            <Num
              label="Drop cap"
              title="Lines that the first letter is tall. 0 for none."
              after="lines"
              min={0}
              max={20}
              value={has("dropLines") ? p.dropLines : null}
              onChange={(v, merge) => setPara({ dropLines: Math.round(v) }, merge)}
            />
            {p.dropLines > 1 && (
              <Num
                label="Letters"
                title="Letters in the drop cap"
                min={1}
                max={30}
                value={has("dropChars") ? p.dropChars : null}
                onChange={(v, merge) => setPara({ dropChars: Math.round(v) }, merge)}
              />
            )}
          </div>
          <Check
            label="Hyphenate words"
            checked={p.hyphenate}
            mixed={!has("hyphenate")}
            onChange={(hyphenate) => setPara({ hyphenate })}
          />
        </Fold>
      )}
      {only !== "char" && (
        <Fold
          id={`${id}.list`}
          title="Lists and tabs"
          note={p.list === "none" ? undefined : p.list === "bullet" ? "Bullets" : "Numbers"}
        >
          <Icons
            label="List"
            value={has("list") ? p.list : null}
            options={[
              ["none", "No list", "noList"],
              ["bullet", "Bullets", "bullets"],
              ["number", "Numbers", "numbers"],
            ]}
            onChange={(list) =>
              setPara({
                list,
                // Room for the marker, unless an indent was set already.
                ...(list !== "none" && !p.left && !p.first ? { left: 14, first: -14 } : {}),
                ...(list === "none" && p.left === 14 && p.first === -14
                  ? { left: 0, first: 0 }
                  : {}),
              })
            }
          />
          {p.list === "bullet" && (
            <Select
              label="Bullet"
              value={has("bullet") ? p.bullet : null}
              options={[...new Set(["•", "◦", "▪", "–", "→", "✓", p.bullet])].map((b) => [b, b])}
              onChange={(bullet) => setPara({ bullet })}
            />
          )}
          <TabsEditor f={f} />
        </Fold>
      )}
      <Fold id={`${id}.char`} title="More about letters">
        <div className="row spread">
          <Icons
            label="Capitals"
            value={has("caps") ? c.caps : null}
            options={[
              ["none", "Normal capitals", "text"],
              ["all", "All capitals", "caps"],
              ["small", "Small capitals", "smallCaps"],
            ]}
            onChange={(caps) => setChar({ caps })}
          />
          <Icons
            label="Position"
            value={has("position") ? c.position : null}
            options={[
              ["normal", "On the line", "text"],
              ["super", "Superscript", "super"],
              ["sub", "Subscript", "sub"],
            ]}
            onChange={(position) => setChar({ position })}
          />
        </div>
        <div className="grid2">
          <Num
            label="Raise"
            title="Moves the letters up from the baseline, or down when negative"
            unit="pt"
            min={-500}
            max={500}
            step={0.5}
            value={has("shift") ? c.shift : null}
            onChange={(shift, merge) => setChar({ shift }, merge)}
          />
          <Check
            label="Ligatures"
            checked={c.ligatures}
            mixed={!has("ligatures")}
            onChange={(ligatures) => setChar({ ligatures })}
          />
        </div>
        <TextField
          label="Link"
          placeholder={has("link") ? "Web or mail address" : "Mixed"}
          value={has("link") ? (c.link ?? "") : ""}
          onChange={(v) => setChar({ link: asLink(v) })}
        />
      </Fold>
      {only !== "char" && (
        <Fold id={`${id}.keep`} title="Rules and breaks">
          <RuleFields
            label="Rule above"
            rule={p.ruleAbove}
            onChange={(ruleAbove, merge) => setPara({ ruleAbove }, merge)}
          />
          <RuleFields
            label="Rule below"
            rule={p.ruleBelow}
            onChange={(ruleBelow, merge) => setPara({ ruleBelow }, merge)}
          />
          <Check
            label="Keep all lines together"
            checked={p.together}
            mixed={!has("together")}
            onChange={(together) => setPara({ together })}
          />
          <Check
            label="Keep with the next paragraph"
            checked={p.withNext}
            mixed={!has("withNext")}
            onChange={(withNext) => setPara({ withNext })}
          />
          <Check
            label="Sit on the baseline grid"
            checked={p.grid}
            mixed={!has("grid")}
            onChange={(grid) => setPara({ grid })}
          />
        </Fold>
      )}
    </>
  );
};

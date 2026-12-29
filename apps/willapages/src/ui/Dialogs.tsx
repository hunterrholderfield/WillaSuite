import { Button, Dialog, Segmented } from "@willasuite/ui";
import { useState } from "react";
import { newDoc } from "../model/doc";
import type { CustomProfile, Setup } from "../model/types";
import { setSetup, typeAtCaret } from "../state/actions";
import { COMMANDS, canRun, keyLabel, run } from "../state/commands";
import { confirmDiscard, newFile } from "../state/files";
import { get, set, setTheme, useStore, zoomToFit } from "../state/store";
import { LANGUAGES } from "../text/hyphenate";
import { Check, Icons, Kinds, Num, Select } from "./controls";
import { ExportDialog } from "./Export";
import { local, setLocal, useLocal } from "./local";
import { Mascot } from "./mascot";
import { PrintingOn } from "./PrintingOn";
import { PRESETS, type Preset, presetSize, setupFor, setupProblem } from "./presets";
import { UNITS } from "./units";

export const close = () => set({ dialog: null });

/** Makes a document, unless there is unsaved work that the person wants to keep. */
export const create = async (
  setup: Setup,
  pages = 1,
  customProfile: CustomProfile | null = null,
) => {
  if (!(await confirmDiscard())) return;
  await newFile({ ...newDoc(setup, pages), customProfile });
  close();
};

export const Sheet = ({ w, h, box = 44 }: { w: number; h: number; box?: number }) => {
  const k = box / Math.max(w, h);
  return (
    <span className="sheet" style={{ height: box + 6 }}>
      <i style={{ width: Math.max(6, w * k), height: Math.max(6, h * k) }} />
    </span>
  );
};

const SetupFields = ({ s, put }: { s: Setup; put(p: Partial<Setup>): void }) => {
  const len = (label: string, value: number, on: (v: number) => void, min = 0) => (
    <Num label={label} unit={s.unit} min={min} max={14400} value={value} onChange={on} />
  );
  const margin = (k: keyof Setup["margins"], label: string) =>
    len(label, s.margins[k], (v) => put({ margins: { ...s.margins, [k]: v } }));
  return (
    <div className="setup">
      <fieldset>
        <legend>Page</legend>
        {len("Width", s.w, (w) => put({ w }), 9)}
        {len("Height", s.h, (h) => put({ h }), 9)}
        <div className="field">
          <span>Direction</span>
          <Icons
            label="Direction"
            value={s.w > s.h ? "wide" : "tall"}
            options={[
              ["tall", "Upright", "tall"],
              ["wide", "Sideways", "wide"],
            ]}
            onChange={(d) => {
              if ((d === "wide") !== s.w > s.h) put({ w: s.h, h: s.w });
            }}
          />
        </div>
        <Select
          label="Measure in"
          value={s.unit}
          options={UNITS}
          onChange={(unit) => put({ unit })}
        />
        {len("Bleed", s.bleed, (bleed) => put({ bleed }))}
      </fieldset>
      <fieldset>
        <legend>Margins</legend>
        {margin("top", "Top")}
        {margin("bottom", "Bottom")}
        {margin("inside", s.facing ? "Inside" : "Left")}
        {margin("outside", s.facing ? "Outside" : "Right")}
        <Check label="Facing pages" checked={s.facing} onChange={(facing) => put({ facing })} />
      </fieldset>
      <fieldset>
        <legend>Columns</legend>
        <Num
          label="Count"
          min={1}
          max={40}
          value={s.columns}
          onChange={(v) => put({ columns: Math.round(v) })}
        />
        {len("Gutter", s.gutter, (gutter) => put({ gutter }))}
        <legend className="second">Baseline grid</legend>
        {len("Starts at", s.baseline.start, (start) => put({ baseline: { ...s.baseline, start } }))}
        <Num
          label="Every"
          unit="pt"
          min={1}
          max={1000}
          value={s.baseline.step}
          onChange={(step) => put({ baseline: { ...s.baseline, step } })}
        />
      </fieldset>
    </div>
  );
};

const NewDialog = () => {
  const first = PRESETS.find((p) => p.id === local().preset) ?? PRESETS[0];
  const [use, setUse] = useState(first.use),
    [picked, setPicked] = useState<string | null>(first.id),
    [s, setS] = useState(() => setupFor(first)),
    [pages, setPages] = useState(1),
    [own, setOwn] = useState<CustomProfile | null>(null);
  const pick = (p: Preset) => {
    setPicked(p.id);
    setS({ ...setupFor(p), facing: s.facing });
  };
  const problem = setupProblem(s);
  return (
    <Dialog
      open
      title="New document"
      onClose={close}
      footer={
        <Button variant="primary" disabled={!!problem} onClick={() => void create(s, pages, own)}>
          Create
        </Button>
      }
    >
      <div className="wide-dialog" hidden />
      <Kinds
        label="Made for"
        value={use}
        options={[
          ["print", "Print"],
          ["screen", "Screen"],
        ]}
        onChange={(u) => {
          setUse(u);
          pick(PRESETS.find((p) => p.use === u)!);
        }}
      />
      <div className="sizes">
        {PRESETS.filter((p) => p.use === use).map((p) => (
          <button
            type="button"
            key={p.id}
            aria-pressed={picked === p.id}
            onClick={() => pick(p)}
            onDoubleClick={() => void create({ ...setupFor(p), facing: s.facing }, pages)}
          >
            <Sheet w={p.w} h={p.h} />
            {p.name}
            <small>{presetSize(p)}</small>
          </button>
        ))}
      </div>
      <div className="grid-pages">
        <Num
          label="Pages"
          min={1}
          max={500}
          value={pages}
          onChange={(v) => setPages(Math.round(v))}
        />
      </div>
      <PrintingOn
        value={{ profile: s.profile, customProfile: own }}
        onChange={(profile, custom) => {
          if (custom) setOwn(custom);
          setS((s) => ({ ...s, profile }));
        }}
      />
      <SetupFields
        s={s}
        put={(p) => {
          if ("w" in p || "h" in p) setPicked(null);
          setS({ ...s, ...p });
        }}
      />
      {problem && <p className="note low">{problem}</p>}
    </Dialog>
  );
};

const SetupDialog = () => {
  const [s, setS] = useState(() => get().doc.setup),
    [own, setOwn] = useState(() => get().doc.customProfile);
  const put = (p: Partial<Setup>) => setS({ ...s, ...p }),
    problem = setupProblem(s);
  return (
    <Dialog
      open
      title="Document setup"
      onClose={close}
      footer={
        <Button
          variant="primary"
          disabled={!!problem}
          onClick={() => {
            const { w, h, facing } = get().doc.setup;
            setSetup(s, own);
            close();
            if (w !== s.w || h !== s.h || facing !== s.facing) zoomToFit();
          }}
        >
          Apply
        </Button>
      }
    >
      <div className="wide-dialog" hidden />
      <SetupFields s={s} put={put} />
      <PrintingOn
        value={{ profile: s.profile, customProfile: own }}
        onChange={(profile, custom) => {
          if (custom) setOwn(custom);
          setS((s) => ({ ...s, profile }));
        }}
      />
      <Select
        label="Hyphenate words as"
        value={s.language}
        options={[
          ...LANGUAGES.map((l) => [l.id, l.name] as const),
          ...(LANGUAGES.some((l) => l.id === s.language)
            ? []
            : [[s.language, s.language] as const]),
        ]}
        onChange={(language) => put({ language })}
      />
      <p className={problem ? "note low" : "note"}>
        {problem ??
          "Items stay where they are, measured from the top left of each page. A different paper changes how colors look, never their inks."}
      </p>
    </Dialog>
  );
};

/* ---------- characters ---------- */

const CHARACTERS: [string, [string, string][]][] = [
  [
    "Dashes and spaces",
    [
      ["–", "En dash"],
      ["—", "Em dash"],
      ["\u2011", "Hyphen that does not break"],
      ["\u00ad", "Hyphen only at a line end"],
      ["\u00a0", "Space that does not break"],
      ["\u2003", "Wide space"],
      ["\u2009", "Thin space"],
    ],
  ],
  ["Quotes and marks", [..."“”‘’«»‹›„‚…•·†‡§¶©®™№°′″"].map((c): [string, string] => [c, ""])],
  ["Math and money", [..."×÷±−≈≠≤≥∞½¼¾⅓⅔¹²³‰€£¥¢"].map((c): [string, string] => [c, ""])],
  ["Arrows and shapes", [..."←→↑↓↗↘■□▪●○◆★☆✓✗♥"].map((c): [string, string] => [c, ""])],
];
/** What to show for characters that cannot be seen. */
const STAND_IN: Record<string, string> = {
  "\u2011": "‑",
  "\u00ad": "soft -",
  "\u00a0": "nbsp",
  "\u2003": "wide",
  "\u2009": "thin",
};
const CharactersDialog = () => (
  <Dialog open title="Special characters" onClose={() => setLocal({ characters: false })}>
    {CHARACTERS.map(([title, list]) => (
      <section key={title} className="characters">
        <h3>{title}</h3>
        <div>
          {list.map(([ch, name]) => (
            <button
              type="button"
              key={ch}
              title={name || undefined}
              aria-label={name || undefined}
              className={STAND_IN[ch]?.length > 1 ? "word" : ""}
              onClick={() => {
                typeAtCaret(ch);
                setLocal({ characters: false });
              }}
            >
              {STAND_IN[ch] ?? ch}
            </button>
          ))}
        </div>
      </section>
    ))}
  </Dialog>
);

/* ---------- help ---------- */

const CommandDialog = () => {
  const [q, setQ] = useState(""),
    [at, setAt] = useState(0);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = COMMANDS.filter(
    (x) =>
      x.id !== "commands" && canRun(x) && words.every((w) => x.label.toLowerCase().includes(w)),
  ).slice(0, 9);
  const go = (i: number) => {
    const x = found[i];
    if (x) {
      close();
      run(x);
    }
  };
  return (
    <Dialog open title="Find a command" onClose={close}>
      <input
        type="text"
        className="find"
        ref={(el) => {
          if (el && !q) setTimeout(() => el.focus());
        }}
        placeholder="Type what you want to do"
        role="combobox"
        aria-label="Command"
        aria-expanded="true"
        aria-controls="found"
        aria-activedescendant={found[at] && `found-${at}`}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            go(at);
          }
          const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
          if (d && found.length) {
            e.preventDefault();
            setAt((at + d + found.length) % found.length);
          }
        }}
      />
      <div className="found" id="found" role="listbox" aria-label="Commands">
        {found.map((x, i) => (
          <button
            type="button"
            role="option"
            id={`found-${i}`}
            aria-selected={i === at}
            key={x.id}
            onPointerMove={() => setAt(i)}
            onClick={() => go(i)}
          >
            {x.label}
            <kbd>{x.key && keyLabel(x.key)}</kbd>
          </button>
        ))}
        {!found.length && <p className="note">No command matches that. Try a shorter word.</p>}
      </div>
    </Dialog>
  );
};
const ShortcutsDialog = () => (
  <Dialog open title="Keyboard shortcuts" onClose={close}>
    <div className="wide-dialog" hidden />
    <div className="keys-scroll">
      <dl className="keys">
        {COMMANDS.filter((x) => x.key).map((x) => (
          <div key={x.id}>
            <dt>{x.label}</dt>
            <dd>
              <kbd>{keyLabel(x.key!)}</kbd>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  </Dialog>
);
const AboutDialog = () => {
  const theme = useStore((s) => s.theme);
  return (
    <Dialog open title="WillaPages" onClose={close}>
      <div className="about">
        <Mascot size={148} animated />
        <p>
          Lay out magazines, books, flyers and reports. Part of WillaSuite, open source under the
          MIT License.
        </p>
        <p>Made by ANOMALIZING LLC.</p>
      </div>
      <Segmented
        label="Theme"
        value={theme}
        onChange={setTheme}
        options={[
          { value: "system", label: "System" },
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
        ]}
      />
    </Dialog>
  );
};
export const Dialogs = () => {
  const d = useStore((s) => s.dialog),
    characters = useLocal((s) => s.characters);
  return d === "new" ? (
    <NewDialog />
  ) : d === "setup" ? (
    <SetupDialog />
  ) : d === "export" ? (
    <ExportDialog />
  ) : d === "commands" ? (
    <CommandDialog />
  ) : d === "shortcuts" ? (
    <ShortcutsDialog />
  ) : d === "about" ? (
    <AboutDialog />
  ) : characters ? (
    <CharactersDialog />
  ) : null;
};

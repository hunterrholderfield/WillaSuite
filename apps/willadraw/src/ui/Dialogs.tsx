import { Button, Dialog, NumberField, Segmented, Switch } from "@willasuite/ui";
import { useState } from "react";
import { MAX_PNG_SIDE } from "../io/svgExport";
import { activeBoard, createDoc, type ExportOptions, exportArt } from "../state/actions";
import { COMMANDS, canRun, keyLabel, run } from "../state/commands";
import { set, setTheme, useStore } from "../state/store";
import { Mascot } from "./mascot";

const close = () => set({ dialog: null });
const SIZES: [string, number, number][] = [
  ["Canvas", 1200, 800],
  ["Icon", 512, 512],
  ["Square post", 1080, 1080],
  ["Tall post", 1080, 1920],
  ["Screen", 1920, 1080],
  ["A4 page", 794, 1123],
  ["Letter page", 816, 1056],
  ["Business card", 336, 192],
];

const NewDialog = () => {
  const [w, setW] = useState(1200),
    [h, setH] = useState(800);
  const make = (x: number, y: number) => {
    close();
    void createDoc(x, y);
  };
  return (
    <Dialog
      open
      title="New drawing"
      onClose={close}
      footer={
        <Button variant="primary" onClick={() => make(w, h)}>
          Create
        </Button>
      }
    >
      <div className="sizes">
        {SIZES.map(([name, x, y]) => {
          const k = 44 / Math.max(x, y);
          return (
            <button
              type="button"
              key={name}
              aria-pressed={x === w && y === h}
              onClick={() => {
                setW(x);
                setH(y);
              }}
              onDoubleClick={() => make(x, y)}
            >
              <span className="sheet">
                <i style={{ width: x * k, height: y * k }} />
              </span>
              {name}
              <small>
                {x} × {y}
              </small>
            </button>
          );
        })}
      </div>
      <div className="grid2">
        <NumberField label="Width" unit="px" value={w} min={1} max={50000} onChange={setW} />
        <NumberField label="Height" unit="px" value={h} min={1} max={50000} onChange={setH} />
      </div>
    </Dialog>
  );
};

const ExportDialog = () => {
  const boards = useStore((s) => s.doc.artboards.length),
    picked = useStore((s) => s.sel.length > 0),
    [busy, setBusy] = useState(false);
  const [o, setO] = useState<ExportOptions>({
    what: "board",
    format: "svg",
    scale: 1,
    background: true,
  });
  const put = (c: Partial<ExportOptions>) => setO({ ...o, ...c }),
    b = activeBoard();
  const max = Math.max(0.1, Math.floor((MAX_PNG_SIDE / Math.max(b.w, b.h)) * 10) / 10);
  const go = async () => {
    setBusy(true);
    await exportArt(o);
    setBusy(false);
  };
  return (
    <Dialog
      open
      title="Export"
      onClose={close}
      footer={
        <Button variant="primary" disabled={busy} onClick={() => void go()}>
          {busy ? "Exporting…" : "Export"}
        </Button>
      }
    >
      <Segmented
        label="What"
        value={o.what}
        onChange={(what) => put({ what })}
        options={[
          { value: "board", label: boards > 1 ? "This board" : "Board" },
          ...(boards > 1 ? [{ value: "boards" as const, label: "All boards" }] : []),
          ...(picked ? [{ value: "selection" as const, label: "Selection" }] : []),
        ]}
      />
      <Segmented
        label="Format"
        value={o.format}
        onChange={(format) => put({ format })}
        options={[
          { value: "svg", label: "SVG" },
          { value: "png", label: "PNG" },
          { value: "pdf", label: "PDF" },
        ]}
      />
      {o.format === "png" && (
        <NumberField
          label="Scale"
          unit="×"
          value={o.scale}
          min={0.1}
          max={o.what === "selection" ? 16 : max}
          step={0.5}
          onChange={(scale) => put({ scale })}
        />
      )}
      {o.what !== "selection" && (
        <Switch
          label="Include the board's background"
          checked={o.background}
          onChange={(background) => put({ background })}
        />
      )}
      <p className="note">
        {o.format === "svg"
          ? "SVG stays sharp at any size and can be edited again. Text keeps its font only where that font is installed."
          : o.format === "pdf"
            ? `PDF is for printing and sharing. Shapes stay sharp and text can be searched.${o.what === "boards" ? " Each board becomes a page." : ""}`
            : o.what === "selection"
              ? "PNG keeps empty areas transparent."
              : `The PNG will be ${Math.round(b.w * o.scale)} × ${Math.round(b.h * o.scale)} pixels.`}
      </p>
    </Dialog>
  );
};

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
        autoFocus
        ref={(el) => {
          if (el && !q) setTimeout(() => el.focus());
        }}
        placeholder="Type what you want to do"
        aria-label="Command"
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
      <div className="found" role="listbox" aria-label="Commands">
        {found.map((x, i) => (
          <button
            type="button"
            role="option"
            aria-selected={i === at}
            key={x.id}
            onPointerEnter={() => setAt(i)}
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
    <Dialog open title="WillaDraw" onClose={close}>
      <div className="about">
        <Mascot size={148} animated />
        <p>Draw logos and illustrations. Part of WillaSuite, open source under the MIT License.</p>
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
  const d = useStore((s) => s.dialog);
  return d === "new" ? (
    <NewDialog />
  ) : d === "export" ? (
    <ExportDialog />
  ) : d === "commands" ? (
    <CommandDialog />
  ) : d === "shortcuts" ? (
    <ShortcutsDialog />
  ) : d === "about" ? (
    <AboutDialog />
  ) : null;
};

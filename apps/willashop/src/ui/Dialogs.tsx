import { Button, Dialog } from "@willasuite/ui";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { sizeProblem } from "../engine/canvas";
import { type ExportOptions, exportImage, renderExport, saveProject } from "../io/files";
import { openWebsite, quitNow } from "../io/platform";
import { resizeCanvas, resizeImage } from "../state/actions";
import {
  closeSession,
  type Dialog as DialogState,
  get,
  isDirty,
  newDocument,
  session,
  set,
  toast,
  useEditor,
} from "../state/store";
import { COMMANDS, enabled, keyLabel, runCommand } from "./commands";
import { Check, Choice, ColorWell, Field, NumberBox, Range } from "./controls";
import { TOOLS } from "./tools";

const close = () => set({ dialog: null });

const PRESETS: [string, string, number, number][] = [
  ["hd", "Screen, 1920 × 1080", 1920, 1080],
  ["4k", "4K screen, 3840 × 2160", 3840, 2160],
  ["square", "Square post, 1080 × 1080", 1080, 1080],
  ["portrait", "Portrait post, 1080 × 1350", 1080, 1350],
  ["story", "Story, 1080 × 1920", 1080, 1920],
  ["a4", "A4 at 300 dpi, 2480 × 3508", 2480, 3508],
  ["letter", "US Letter at 300 dpi, 2550 × 3300", 2550, 3300],
  ["photo", "Photo print 6 × 4 in, 1800 × 1200", 1800, 1200],
];

function NewDialog() {
  const [name, setName] = useState("Untitled"),
    [w, setW] = useState(1920),
    [h, setH] = useState(1080),
    [bg, setBg] = useState<"white" | "color" | "none">("white"),
    color = useEditor((s) => s.bg);
  const problem = sizeProblem(w, h),
    create = () => {
      if (!problem)
        newDocument(
          name.trim() || "Untitled",
          w,
          h,
          bg === "white" ? "#ffffff" : bg === "color" ? color : null,
        );
    };
  return (
    <Dialog
      open
      title="New image"
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!!problem} onClick={create}>
            Create
          </Button>
        </>
      }
    >
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <Field label="Name">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onFocus={(e) => e.target.select()}
          />
        </Field>
        <Choice
          label="Preset"
          value={PRESETS.find((p) => p[2] === w && p[3] === h)?.[0] ?? "custom"}
          options={[["custom", "Custom size"], ...PRESETS.map((p) => [p[0], p[1]] as const)]}
          onChange={(id) => {
            const p = PRESETS.find((x) => x[0] === id);
            if (p) {
              setW(p[2]);
              setH(p[3]);
            }
          }}
        />
        <Field label="Width">
          <NumberBox label="Width" value={w} min={1} max={16384} unit="px" onChange={setW} />
        </Field>
        <Field label="Height">
          <NumberBox label="Height" value={h} min={1} max={16384} unit="px" onChange={setH} />
        </Field>
        <Choice
          label="Background"
          value={bg}
          options={[
            ["white", "White"],
            ["color", "Back color"],
            ["none", "Transparent"],
          ]}
          onChange={setBg}
        />
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function SizeDialog({ canvas }: { canvas: boolean }) {
  const { width, height } = session()!.state,
    [w, setW] = useState(width),
    [h, setH] = useState(height),
    [keep, setKeep] = useState(!canvas),
    [anchor, setAnchor] = useState<[number, number]>([0.5, 0.5]);
  const problem = sizeProblem(w, h),
    other = (n: number, k: number) => Math.max(1, Math.round(n * k));
  const go = () => {
    if (problem) return;
    close();
    if (w !== width || h !== height) {
      if (canvas) resizeCanvas(w, h, ...anchor);
      else resizeImage(w, h);
    }
  };
  return (
    <Dialog
      open
      title={canvas ? "Resize canvas" : "Resize image"}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!!problem} onClick={go}>
            Resize
          </Button>
        </>
      }
    >
      <div className="form">
        <p className="note">
          {canvas
            ? "Adds or removes space around the picture. The picture itself keeps its size."
            : "Scales the whole picture."}{" "}
          It is {width} × {height} px now.
        </p>
        <Field label="Width">
          <NumberBox
            label="Width"
            value={w}
            min={1}
            max={16384}
            unit="px"
            onChange={(v) => {
              setW(v);
              if (keep) setH(other(v, height / width));
            }}
          />
        </Field>
        <Field label="Height">
          <NumberBox
            label="Height"
            value={h}
            min={1}
            max={16384}
            unit="px"
            onChange={(v) => {
              setH(v);
              if (keep) setW(other(v, width / height));
            }}
          />
        </Field>
        <Check
          label="Keep proportions"
          checked={keep}
          onChange={(k) => {
            setKeep(k);
            if (k) setH(other(w, height / width));
          }}
        />
        {!canvas && (
          <div className="row">
            {[25, 50, 200].map((p) => (
              <Button
                key={p}
                onClick={() => {
                  setW(other(width, p / 100));
                  setH(other(height, p / 100));
                }}
              >
                {p}%
              </Button>
            ))}
          </div>
        )}
        {canvas && (
          <Field label="Keep picture at">
            <span className="anchor">
              {[0, 0.5, 1].flatMap((y) =>
                [0, 0.5, 1].map((x) => (
                  <button
                    key={`${x}${y}`}
                    type="button"
                    aria-pressed={anchor[0] === x && anchor[1] === y}
                    aria-label={`${["Top", "Middle", "Bottom"][y * 2]} ${["left", "center", "right"][x * 2]}`}
                    onClick={() => setAnchor([x, y])}
                  />
                )),
              )}
            </span>
          </Field>
        )}
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
      </div>
    </Dialog>
  );
}

const bytes = (n: number) =>
  n < 1e6 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1e6).toFixed(1)} MB`;

function ExportDialog() {
  const { width, height } = session()!.state;
  const [o, setO] = useState<ExportOptions>({
      format: "png",
      quality: 0.9,
      factor: 1,
      background: "#ffffff",
    }),
    [out, setOut] = useState<{ o: ExportOptions; blob: Blob } | null>(null),
    [error, setError] = useState<string | null>(null);
  const url = useMemo(
    () => (out && out.o.format !== "psd" ? URL.createObjectURL(out.blob) : null),
    [out],
  );
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  const put = (p: Partial<ExportOptions>) => setO((x) => ({ ...x, ...p }));
  const slow = useDeferredValue(o),
    w = Math.max(1, Math.round(width * o.factor)),
    h = Math.max(1, Math.round(height * o.factor)),
    problem = sizeProblem(w, h);
  useEffect(() => {
    let stale = false;
    setError(null);
    // Wait for the slider to settle, because large images take a while to encode.
    const t = setTimeout(() => {
      if (!sizeProblem(width * slow.factor, height * slow.factor))
        renderExport(slow)
          .then((blob) => {
            if (!stale && blob) setOut({ o: slow, blob });
          })
          .catch((e) => {
            if (!stale) {
              setOut(null);
              setError(e instanceof Error ? e.message : "The preview failed.");
            }
          });
    }, 180);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [slow, width, height]);
  const fresh = out?.o === o ? out.blob : null;
  return (
    <Dialog
      open
      title="Export image"
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!!problem || !!error}
            onClick={() => void exportImage(o, fresh).then((ok) => ok && close())}
          >
            Export
          </Button>
        </>
      }
    >
      <div className="form">
        <div className="export-preview">
          {url ? (
            <img src={url} alt="Preview of the exported file" />
          ) : (
            <span className="note">
              {o.format === "psd"
                ? "PSD files keep your layers and cannot be previewed."
                : "Making a preview"}
            </span>
          )}
        </div>
        <Choice
          label="Format"
          value={o.format}
          options={[
            ["png", "PNG, exact and transparent"],
            ["jpeg", "JPEG, small photos"],
            ["webp", "WebP, small and transparent"],
            ["psd", "PSD, layers for other editors"],
          ]}
          onChange={(format) => put({ format })}
        />
        {(o.format === "jpeg" || o.format === "webp") && (
          <Range
            label="Quality"
            value={Math.round(o.quality * 100)}
            min={10}
            max={100}
            unit="%"
            onChange={(q) => put({ quality: q / 100 })}
          />
        )}
        {o.format !== "psd" && (
          <Choice
            label="Size"
            value={String(o.factor)}
            options={[
              ["0.25", "25%"],
              ["0.5", "50%"],
              ["1", "Full size"],
              ["2", "200%"],
            ]}
            onChange={(f) => put({ factor: Number(f) })}
          />
        )}
        {o.format === "jpeg" && (
          <Field label="Behind transparent areas">
            <ColorWell
              label="Background"
              value={o.background}
              onChange={(background) => put({ background })}
            />
          </Field>
        )}
        {problem || error ? (
          <p className="problem" role="alert">
            {problem ?? error}
          </p>
        ) : (
          <p className="note" aria-live="polite">
            {o.format === "psd"
              ? `${width} × ${height} px. Adjustment layers are baked into the picture.`
              : `${w} × ${h} px`}
            {fresh ? `, ${bytes(fresh.size)}` : ""}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function AmountDialog({ d }: { d: Extract<DialogState, { type: "amount" }> }) {
  const [n, setN] = useState(d.value),
    go = () => {
      close();
      d.run(n);
    };
  return (
    <Dialog
      open
      title={d.title}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" onClick={go}>
            Apply
          </Button>
        </>
      }
    >
      <Range label={d.label} value={n} min={1} max={d.max} unit="px" onChange={setN} />
    </Dialog>
  );
}

function Palette() {
  const [q, setQ] = useState(""),
    [at, setAt] = useState(0),
    list = useRef<HTMLDivElement>(null);
  // Availability depends on the state before this dialog opened, so check it once.
  const all = useMemo(
    () => [
      ...TOOLS.map((t) => ({
        id: `tool-${t.id}`,
        label: `${t.label} tool`,
        path: "Tools",
        keys: t.key,
        doc: false,
        run: () => set({ tool: t.id }),
      })),
      ...COMMANDS.filter((c) => c.id !== "palette" && enabled(c)),
    ],
    [],
  );
  const words = q.toLowerCase().split(/\s+/).filter(Boolean),
    found = all
      .filter((c) => words.every((w) => `${c.label} ${c.path}`.toLowerCase().includes(w)))
      .slice(0, 60);
  const go = (i: number) => {
    const c = found[i];
    if (c) {
      close();
      runCommand(c);
    }
  };
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at]);
  return (
    <Dialog open title="What should Willa fetch?" onClose={close}>
      <input
        type="text"
        className="palette-input"
        placeholder="Type a tool, filter or command"
        aria-label="Find a command"
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={found[at] && `cmd-${found[at].id}`}
        ref={(el) => {
          if (el && !el.dataset.ready) {
            el.dataset.ready = "1";
            requestAnimationFrame(() => el.focus());
          }
        }}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setAt(Math.min(found.length - 1, at + 1));
          }
          if (e.key === "ArrowUp") {
            e.preventDefault();
            setAt(Math.max(0, at - 1));
          }
          if (e.key === "Enter") {
            e.preventDefault();
            go(at);
          }
        }}
      />
      <div ref={list} id="palette-list" className="palette" role="listbox" aria-label="Commands">
        {found.map((c, i) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: the text box above handles the keyboard.
          <div
            key={c.id}
            id={`cmd-${c.id}`}
            role="option"
            tabIndex={-1}
            aria-selected={i === at}
            onClick={() => go(i)}
            onPointerMove={() => i !== at && setAt(i)}
          >
            <span>{c.label}</span>
            <small>{c.path}</small>
            {c.keys && <kbd>{keyLabel(c.keys)}</kbd>}
          </div>
        ))}
        {!found.length && <div className="note">Nothing matches “{q}”.</div>}
      </div>
    </Dialog>
  );
}

function Shortcuts() {
  const extra: [string, string][] = [
    ["Pan", "Space and drag"],
    ["Zoom", "Ctrl and scroll"],
    ["Smaller or larger brush", "[ and ]"],
    ["Softer or harder brush", "{ and }"],
    ["Brush opacity", "1 to 9, 0 for full"],
    ["Swap colors", "X"],
    ["Move layer one pixel", "Arrow keys"],
    ["Select a layer’s shape", "Ctrl-click its picture"],
  ];
  return (
    <Dialog open title="Keyboard shortcuts" onClose={close}>
      <div className="shortcuts">
        <dl>
          {TOOLS.map((t) => (
            <div key={t.id}>
              <dt>{t.label}</dt>
              <dd>
                <kbd>{t.key.toUpperCase()}</kbd>
              </dd>
            </div>
          ))}
          {extra.map(([a, b]) => (
            <div key={a}>
              <dt>{a}</dt>
              <dd>{b}</dd>
            </div>
          ))}
        </dl>
        <dl>
          {COMMANDS.filter((c) => c.keys).map((c) => (
            <div key={c.id}>
              <dt>{c.label.replace("…", "")}</dt>
              <dd>
                <kbd>{keyLabel(c.keys!)}</kbd>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </Dialog>
  );
}

function About() {
  return (
    <Dialog open title="About WillaShop" onClose={close}>
      <div className="about">
        <img
          src="/willa/willashop-animated.svg"
          width="150"
          height="150"
          alt="Willa, a golden retriever, holding a paintbrush"
        />
        <div>
          <p>
            WillaShop is the photo editor of WillaSuite. It is free, open source and works offline.
          </p>
          <p className="note">Version {__APP_VERSION__}, MIT License</p>
          <p className="note">
            Made by{" "}
            <button type="button" className="link" onClick={() => void openWebsite()}>
              ANOMALIZING LLC
            </button>
          </p>
        </div>
      </div>
    </Dialog>
  );
}

function CloseDialog({ id }: { id: string }) {
  const name = get().sessions.find((s) => s.id === id)?.name;
  return (
    <Dialog
      open
      title={`Save changes to ${name}?`}
      onClose={close}
      footer={
        <>
          <Button onClick={() => closeSession(id)}>Close without saving</Button>
          <Button
            variant="primary"
            onClick={() => {
              close();
              void saveProject().then((ok) => ok && closeSession(id));
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <p>Your latest changes will be lost if you close it now.</p>
    </Dialog>
  );
}
function QuitDialog() {
  const names = get()
    .sessions.filter(isDirty)
    .map((s) => s.name);
  return (
    <Dialog
      open
      title="Quit without saving?"
      onClose={close}
      footer={
        <>
          <Button
            onClick={() => {
              quitNow().catch(() => toast("WillaShop could not close itself."));
            }}
          >
            Quit without saving
          </Button>
          <Button variant="primary" onClick={close}>
            Keep editing
          </Button>
        </>
      }
    >
      <p>
        {names.length === 1 ? `${names[0]} has` : `${names.join(", ")} have`} changes that are not
        saved.
      </p>
    </Dialog>
  );
}

export function Dialogs() {
  const d = useEditor((s) => s.dialog);
  switch (d?.type) {
    case "new":
      return <NewDialog />;
    case "imageSize":
      return <SizeDialog canvas={false} />;
    case "canvasSize":
      return <SizeDialog canvas />;
    case "export":
      return <ExportDialog />;
    case "amount":
      return <AmountDialog d={d} />;
    case "palette":
      return <Palette />;
    case "shortcuts":
      return <Shortcuts />;
    case "about":
      return <About />;
    case "close":
      return <CloseDialog id={d.sessionId} />;
    case "quit":
      return <QuitDialog />;
    default:
      return null;
  }
}

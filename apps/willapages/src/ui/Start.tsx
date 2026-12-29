import { Button, IconButton } from "@willasuite/ui";
import { useEffect, useRef, useState } from "react";
import { loadProfile } from "../color/profiles";
import { templates } from "../io/templates";
import { storyLength } from "../model/story";
import type { Doc, Page } from "../model/types";
import { paintPage, whenImagesReady } from "../render/paint";
import { command, run } from "../state/commands";
import { confirmDiscard, newFile } from "../state/files";
import { set, useStore } from "../state/store";
import { ensureFonts } from "../text/fonts";
import { create, Sheet } from "./Dialogs";
import { Icon } from "./icons";
import { setLocal } from "./local";
import { Mascot } from "./mascot";
import { PRESETS, presetSize, setupFor } from "./presets";

type Template = (typeof templates)[number];
const made = new Map<string, Doc>();
const docOf = (t: Template) => {
  let doc = made.get(t.id);
  if (!doc) {
    doc = t.make();
    made.set(t.id, doc);
  }
  return doc;
};

const HEIGHT = 168,
  WIDTH = 236;
/** The first pages of a template, drawn the same way as on the canvas. */
const Preview = ({ t }: { t: Template }) => {
  const ref = useRef<HTMLCanvasElement>(null),
    rev = useStore((s) => s.fontsRev),
    colors = useStore((s) => s.colorRev);
  useEffect(() => {
    let off = false;
    const paint = async () => {
      const doc = docOf(t);
      await Promise.all([
        ensureFonts(doc),
        whenImagesReady(doc),
        // Without its profile a page shows in plain colors.
        loadProfile(doc).catch(() => {}),
      ]);
      const el = ref.current,
        ctx = el?.getContext("2d");
      if (off || !el || !ctx) return;
      const { w, h, facing } = doc.setup;
      // The cover, and beside it what comes next when there is room. A bare title page says little,
      // so then it is the first pages with a design.
      const busy = (p: Page) =>
        p.items.some((i) => i.type !== "text") ||
        p.items.reduce(
          (n, i) => n + (i.type === "text" ? storyLength(doc.stories[i.story]) : 0),
          0,
        ) > 80;
      const from = busy(doc.pages[0]) ? 0 : Math.max(0, doc.pages.findIndex(busy));
      const start = facing && from % 2 === 0 && from > 0 ? from - 1 : from;
      const shown = doc.pages.slice(start, start + (facing && start ? 2 : 3));
      let k = (HEIGHT - 8) / h;
      const fits = (n: number) => (n * w + (n > 1 ? w * 0.08 : 0)) * k <= WIDTH - 8;
      while (shown.length > 1 && !fits(shown.length)) shown.pop();
      if (!fits(1)) k = (WIDTH - 8) / w;
      const gap = shown.length > 1 && !(facing && start) ? w * 0.08 : 0,
        dpr = window.devicePixelRatio || 1;
      el.width = WIDTH * dpr;
      el.height = HEIGHT * dpr;
      const scale = k * dpr;
      const left = (WIDTH / k - shown.length * w - gap) / 2,
        top = (HEIGHT / k - h) / 2;
      shown.forEach((p, i) => {
        const x = left + i * w + (i ? gap : 0);
        ctx.setTransform(scale, 0, 0, scale, x * scale, top * scale);
        ctx.save();
        ctx.shadowColor = "rgb(0 0 0 / 0.35)";
        ctx.shadowBlur = 5 * dpr;
        ctx.shadowOffsetY = 1.5 * dpr;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        ctx.clip();
        paintPage(ctx, doc, p.id, { scale, preview: true });
        ctx.restore();
      });
    };
    // After the screen itself, so that it appears at once.
    const timer = setTimeout(() => void paint().catch(() => {}), 20);
    return () => {
      off = true;
      clearTimeout(timer);
    };
  }, [t, rev, colors]);
  return <canvas ref={ref} style={{ width: WIDTH, height: HEIGHT }} />;
};

const use = async (t: Template) => {
  if (!(await confirmDiscard())) return;
  // Made again, so that every document has ids of its own.
  await newFile(t.make(), t.name);
  setLocal({ start: false });
};

/** Shown over the work area when the app opens with nothing to work on. */
export const Start = () => {
  const [ready, setReady] = useState(false),
    close = () => setLocal({ start: false });
  useEffect(() => setReady(true), []);
  return (
    <section className="start" aria-label="Start">
      <div className="start-inner">
        <header className="start-head" data-willa-hover="">
          <Mascot size={104} animated />
          <div>
            <h1>What are we making?</h1>
            <p className="note">Pick a page size, or start from a design and make it yours.</p>
          </div>
          <div className="row">
            <Button onClick={() => run(command("open"))}>Open…</Button>
            <IconButton label="Close and use the empty page" onClick={close}>
              <Icon name="close" />
            </IconButton>
          </div>
        </header>
        <h2>New document</h2>
        <div className="start-sizes">
          {PRESETS.filter((p) => !["A3", "Legal", "story"].includes(p.id)).map((p) => (
            <button
              type="button"
              key={p.id}
              onClick={async () => {
                await create(setupFor(p));
                close();
              }}
            >
              <Sheet w={p.w} h={p.h} box={40} />
              {p.name}
              <small>{presetSize(p)}</small>
            </button>
          ))}
          <button type="button" onClick={() => set({ dialog: "new" })}>
            <span className="sheet more">
              <Icon name="plus" />
            </span>
            Other
            <small>Set everything</small>
          </button>
        </div>
        <h2>Templates</h2>
        <div className="templates">
          {templates.map((t) => (
            <button type="button" key={t.id} onClick={() => void use(t)}>
              {ready ? <Preview t={t} /> : <span style={{ height: HEIGHT }} />}
              <b>{t.name}</b>
              <small>
                {t.summary.replace(/\.?$/, ".")}
                <br />
                {t.pages}
              </small>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};

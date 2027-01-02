/** Making a signature: drawn, typed, or from a picture. */
import { Button, Dialog, IconButton } from "@willasuite/ui";
import { useEffect, useRef, useState } from "react";
import { openFiles } from "../io/files";
import { smooth } from "../model/look";
import type { Point } from "../model/types";
import { loadFace } from "../pdf/fontFiles";
import {
  forgetSignature,
  type Kept,
  keepSignature,
  placeSignature,
  SIGN_COLOR,
  useSignatures,
  type Which,
} from "../state/signatures";
import { get, set, setMode, toast } from "../state/store";
import { Icon } from "./icons";

const n = (x: number) => Math.round(x * 100) / 100;
const PAD = { w: 480, h: 180 };
const strokePath = (strokes: Point[][], dx = 0, dy = 0) =>
  strokes
    .map((s) => {
      const p = s.map(([x, y]): Point => [x - dx, y - dy]);
      if (p.length === 1) return `M${n(p[0][0])} ${n(p[0][1])}L${n(p[0][0] + 0.1)} ${n(p[0][1])}`;
      const { start, curves } = smooth(p);
      return `M${start.map(n).join(" ")}${curves.map((c) => `C${c.flat().map(n).join(" ")}`).join("")}`;
    })
    .join("");
const fromStrokes = (strokes: Point[][]): Kept | null => {
  const all = strokes.flat();
  if (all.length < 3) return null;
  const pen = 3.2,
    xs = all.map((p) => p[0]),
    ys = all.map((p) => p[1]);
  const [x0, y0] = [Math.min(...xs) - pen, Math.min(...ys) - pen];
  return {
    id: crypto.randomUUID(),
    kind: "drawing",
    d: strokePath(strokes, x0, y0),
    vw: n(Math.max(...xs) + pen - x0),
    vh: n(Math.max(...ys) + pen - y0),
    stroke: pen,
  };
};
const FACES = [
  { file: "DancingScript", name: "Dancing Script" },
  { file: "Caveat", name: "Caveat" },
  { file: "Sacramento", name: "Sacramento" },
  { file: "MrDafoe", name: "Mr Dafoe" },
];
interface Step {
  command: string;
  args: number[];
}
const LETTER: Record<string, string> = {
  moveTo: "M",
  lineTo: "L",
  quadraticCurveTo: "Q",
  bezierCurveTo: "C",
  closePath: "Z",
};
const fromText = async (text: string, file: string): Promise<Kept | null> => {
  const face = await loadFace(`sign/${file}.ttf`),
    run = face.layout(text),
    k = 100 / face.unitsPerEm;
  const steps: Step[] = [];
  let x = 0;
  run.glyphs.forEach((g, i) => {
    const p = run.positions[i];
    for (const c of g.path.commands as Step[])
      steps.push({
        command: c.command,
        args: c.args.map((v, j) => (j % 2 ? -(v + p.yOffset) * k : (v + x + p.xOffset) * k)),
      });
    x += p.xAdvance;
  });
  const args = steps.flatMap((s) => s.args);
  if (!args.length) return null;
  const xs = args.filter((_, i) => i % 2 === 0),
    ys = args.filter((_, i) => i % 2 === 1);
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  return {
    id: crypto.randomUUID(),
    kind: "drawing",
    d: steps
      .map((s) => LETTER[s.command] + s.args.map((v, j) => n(v - (j % 2 ? y0 : x0))).join(" "))
      .join(""),
    vw: n(Math.max(...xs) - x0),
    vh: n(Math.max(...ys) - y0),
    stroke: 0,
  };
};
/** Cuts a photographed signature out of its paper. */
const fromPicture = async (bytes: Uint8Array): Promise<Kept> => {
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]));
  const k = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height)),
    w = Math.round(bitmap.width * k),
    h = Math.round(bitmap.height * k);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d") as CanvasRenderingContext2D;
  ctx.drawImage(bitmap, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h),
    d = img.data;
  const light = (i: number) => 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
  let clear = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 128) clear++;
  let [x0, y0, x1, y1] = [w, h, 0, 0];
  // The paper is compared with what is around each spot, so shadows on a photo do not stay.
  const cell = 24,
    cw = Math.ceil(w / cell),
    paper = new Float32Array(cw * Math.ceil(h / cell));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const at = Math.floor(y / cell) * cw + Math.floor(x / cell);
      paper[at] = Math.max(paper[at], light((y * w + x) * 4));
    }
  const cut = clear < (w * h) / 20;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (cut) {
        const p = paper[Math.floor(y / cell) * cw + Math.floor(x / cell)] || 255,
          dark = 1 - light(i) / p;
        d[i + 3] = Math.round(255 * Math.min(1, Math.max(0, (dark - 0.18) / 0.3)));
      }
      if (d[i + 3] > 60) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
  if (x1 <= x0 || y1 <= y0) throw new Error("No signature was found in that picture.");
  ctx.putImageData(img, 0, 0);
  const out = document.createElement("canvas");
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext("2d")?.drawImage(c, -x0, -y0);
  return {
    id: crypto.randomUUID(),
    kind: "picture",
    url: out.toDataURL("image/png"),
    w: out.width,
    h: out.height,
  };
};
export const SignatureArt = ({ s }: { s: Kept }) =>
  s.kind === "picture" ? (
    <img src={s.url} alt="" />
  ) : (
    <svg viewBox={`0 0 ${s.vw} ${s.vh}`} aria-hidden="true">
      <path
        d={s.d}
        fill={s.stroke ? "none" : SIGN_COLOR}
        stroke={s.stroke ? SIGN_COLOR : "none"}
        strokeWidth={s.stroke}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );

type Way = "draw" | "type" | "picture";
const WAYS: [Way, string][] = [
  ["draw", "Draw"],
  ["type", "Type"],
  ["picture", "Picture"],
];
export const SignDialog = ({ which }: { which: Which }) => {
  const kept = useSignatures((s) => s[which]),
    word = which === "signature" ? "signature" : "initials";
  const [way, setWay] = useState<Way>("draw"),
    [strokes, setStrokes] = useState<Point[][]>([]),
    [text, setText] = useState(() => {
      const { author } = get().prefs;
      return which === "signature"
        ? author
        : author
            .split(/\s+/)
            .map((w) => w[0] ?? "")
            .join("");
    }),
    [face, setFace] = useState(FACES[0].file),
    [picture, setPicture] = useState<Kept | null>(null),
    [remember, setRemember] = useState(true);
  const pad = useRef<SVGSVGElement>(null),
    down = useRef(false);
  useEffect(() => {
    for (const f of FACES) void loadFace(`sign/${f.file}.ttf`);
  }, []);
  const close = () => set({ dialog: null });
  const at = (e: React.PointerEvent): Point => {
    const r = (pad.current as SVGSVGElement).getBoundingClientRect();
    return [((e.clientX - r.left) * PAD.w) / r.width, ((e.clientY - r.top) * PAD.h) / r.height];
  };
  const use = (s: Kept) => {
    if (!get().doc.pages.length) return close();
    if (get().mode !== "sign") setMode("sign");
    void placeSignature(which, s);
  };
  const ready =
    way === "draw" ? strokes.flat().length > 2 : way === "type" ? !!text.trim() : !!picture;
  const done = async () => {
    const s =
      way === "draw"
        ? fromStrokes(strokes)
        : way === "type"
          ? await fromText(text.trim(), face)
          : picture;
    if (!s) return toast(`That makes no ${word} yet.`, true);
    if (remember) keepSignature(which, s);
    use(s);
  };
  return (
    <Dialog
      open
      title={which === "signature" ? "Your signature" : "Your initials"}
      onClose={close}
      footer={
        <>
          <label className="remember">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            Keep it on this computer
          </label>
          <Button variant="primary" disabled={!ready} onClick={() => void done()}>
            {get().doc.pages.length ? "Use it" : "Keep it"}
          </Button>
        </>
      }
    >
      {kept.length > 0 && (
        <div className="kept">
          {kept.map((s) => (
            <span key={s.id}>
              <button type="button" aria-label={`Use this ${word}`} onClick={() => use(s)}>
                <SignatureArt s={s} />
              </button>
              <IconButton label="Forget it" onClick={() => forgetSignature(which, s.id)}>
                <Icon name="close" />
              </IconButton>
            </span>
          ))}
        </div>
      )}
      <div className="ways" role="tablist" aria-label="How to make it">
        {WAYS.map(([w, label]) => (
          <button
            key={w}
            type="button"
            role="tab"
            aria-selected={way === w}
            onClick={() => setWay(w)}
          >
            {label}
          </button>
        ))}
      </div>
      {way === "draw" && (
        <div className="pad">
          <svg
            ref={pad}
            viewBox={`0 0 ${PAD.w} ${PAD.h}`}
            role="img"
            aria-label={`Draw your ${word} here`}
            onPointerDown={(e) => {
              down.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              const p = at(e);
              setStrokes((s) => [...s, [p]]);
            }}
            onPointerMove={(e) => {
              if (!down.current) return;
              const p = at(e);
              setStrokes((s) => {
                const last = s[s.length - 1],
                  q = last[last.length - 1];
                return Math.hypot(p[0] - q[0], p[1] - q[1]) < 2.5
                  ? s
                  : [...s.slice(0, -1), [...last, p]];
              });
            }}
            onPointerUp={() => {
              down.current = false;
            }}
          >
            <path d={`M30 ${PAD.h - 42}H${PAD.w - 30}`} className="rule" />
            <path
              d={strokes.length ? strokePath(strokes) : ""}
              fill="none"
              stroke={SIGN_COLOR}
              strokeWidth={3.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <Button variant="plain" disabled={!strokes.length} onClick={() => setStrokes([])}>
            Start over
          </Button>
        </div>
      )}
      {way === "type" && (
        <div className="type-sign">
          <input
            type="text"
            aria-label={`Type your ${word}`}
            placeholder={which === "signature" ? "Your name" : "Your initials"}
            value={text}
            maxLength={60}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="faces">
            {FACES.map((f) => (
              <button
                key={f.file}
                type="button"
                aria-pressed={face === f.file}
                aria-label={f.name}
                style={{ fontFamily: `"${f.name}"` }}
                onClick={() => setFace(f.file)}
              >
                {text.trim() || "Your name"}
              </button>
            ))}
          </div>
        </div>
      )}
      {way === "picture" && (
        <div className="picture-sign">
          {picture ? (
            <SignatureArt s={picture} />
          ) : (
            <p>A photo or scan of your {word} on white paper. The paper is taken away.</p>
          )}
          <Button
            onClick={async () => {
              const [f] = await openFiles(
                { name: "Pictures", extensions: ["png", "jpg", "jpeg", "webp"] },
                false,
              );
              if (f)
                await fromPicture(f.bytes).then(setPicture, (e) =>
                  toast(e instanceof Error ? e.message : "That picture could not be read.", true),
                );
            }}
          >
            Choose a picture…
          </Button>
        </div>
      )}
    </Dialog>
  );
};

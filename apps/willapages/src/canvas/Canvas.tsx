import { useEffect, useLayoutEffect, useRef } from "react";
import type { Pt } from "../model/types";
import { onImages } from "../render/images";
import { importFiles } from "../state/files";
import { get, select, set, useStore, zoomTo, zoomToFit } from "../state/store";
import "./canvas.css";
import { onThemeChange, readColors } from "./colors";
import {
  cancelDrag,
  focusHost,
  infoOf,
  isDragging,
  type PointerInfo,
  setHost,
  startDrag,
} from "./drag";
import { itemsAt } from "./hit";
import { live, onRedraw, pageNear, redraw, setLive } from "./live";
import { paintOverlay } from "./overlay";
import { Rulers } from "./Rulers";
import { dropPages, paintStage } from "./stage";
import { TextInput } from "./TextInput";
import { dragPan, toolDown, toolHover, wheelPicture } from "./tools";

const FIELDS = "input, textarea, select, button, a, dialog, [role=dialog], [role=menu]";

export const Canvas = () => {
  const host = useRef<HTMLDivElement>(null),
    pages = useRef<HTMLCanvasElement>(null),
    over = useRef<HTMLCanvasElement>(null),
    readout = useRef<HTMLDivElement>(null);
  const rulers = useStore((s) => s.rulers);

  // Painting: at most once per frame, and the pages only when they or the view have changed.
  useLayoutEffect(() => {
    const el = host.current as HTMLDivElement;
    let frame = 0,
      stage = true,
      caretOn = true,
      again = 0;
    const paint = () => {
      frame = 0;
      if (!pages.current || !over.current || !get().viewport.w) return;
      const colors = readColors(el);
      if (stage) {
        stage = false;
        const rough = paintStage(pages.current, colors);
        clearTimeout(again);
        if (rough) again = window.setTimeout(all, 160);
      }
      paintOverlay(over.current, colors, caretOn);
      const tip = readout.current;
      if (tip) {
        tip.hidden = !live.readout;
        if (live.readout) {
          tip.textContent = live.readout;
          tip.style.transform = `translate(${live.pointer.x + 16}px, ${live.pointer.y + 18}px)`;
        }
      }
    };
    const ask = () => {
      if (!frame && el.isConnected) frame = requestAnimationFrame(paint);
    };
    const all = () => {
      stage = true;
      ask();
    };
    onRedraw(ask);
    const stop = useStore.subscribe((s, p) => {
      if (s.text !== p.text) caretOn = true;
      if (
        s.doc !== p.doc ||
        s.view !== p.view ||
        s.viewport !== p.viewport ||
        s.fontsRev !== p.fontsRev ||
        s.colorRev !== p.colorRev ||
        s.proof !== p.proof ||
        s.guides !== p.guides ||
        s.base !== p.base ||
        s.cropping !== p.cropping
      )
        all();
      else ask();
    });
    const stopImages = onImages(all),
      stopTheme = onThemeChange(all);
    const blink = window.setInterval(() => {
      if (!get().text) return;
      // Without the keyboard the caret stays, to show where it was.
      const next = !el.contains(document.activeElement) || isDragging() || !caretOn;
      if (next !== caretOn) {
        caretOn = next;
        ask();
      }
    }, 530);

    const size = new ResizeObserver(() => {
      const first = !get().viewport.w;
      set({ viewport: { w: el.clientWidth, h: el.clientHeight } });
      if (first && el.clientWidth) zoomToFit();
      all();
    });
    size.observe(el);
    void document.fonts?.ready.then(ask);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(again);
      clearInterval(blink);
      size.disconnect();
      stop();
      stopImages();
      stopTheme();
      onRedraw(() => {});
      dropPages();
      set({ viewport: { w: 0, h: 0 } });
    };
  }, []);

  // Pointer, wheel and keys that only matter here.
  useEffect(() => {
    const el = host.current as HTMLDivElement;
    setHost(el);
    let space = false,
      last: PointerInfo | null = null,
      click = { t: 0, n: 0, x: 0, y: 0 };
    const touches = new Map<number, Pt>();
    let pinch: { d: number; at: Pt; z: number } | null = null;

    const hover = () => {
      if (isDragging() || !last) return;
      el.style.cursor = space ? "grab" : toolHover(get().tool, last);
    };
    const middle = () => {
      const [a, b] = [...touches.values()];
      return {
        d: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
    };
    const onArt = (e: Event) =>
      e.target === el || e.target === pages.current || e.target === over.current;

    const down = (e: PointerEvent) => {
      if (!onArt(e)) return;
      if (e.pointerType === "touch") {
        touches.set(e.pointerId, infoOf(e, e).s);
        if (touches.size === 2) {
          cancelDrag();
          pinch = { ...middle(), z: get().view.z };
          return;
        }
        if (touches.size > 2) return;
      }
      if (isDragging()) return;
      // Keeps the browser from moving the focus or selecting text.
      e.preventDefault();
      if (e.button === 2) {
        // A menu for what is under the pointer has to find it selected.
        const { p } = infoOf(e, e),
          hits = itemsAt(p);
        if (!get().text && !hits.some((h) => get().sel.includes(h.item.id)))
          select(hits.length ? [hits[0].item.id] : []);
        return;
      }
      if (e.button !== 0 && e.button !== 1) return;
      // Pointer events do not count clicks.
      const near = Math.hypot(e.clientX - click.x, e.clientY - click.y) < 5;
      const n = e.timeStamp - click.t < 420 && near ? click.n + 1 : 1;
      click = { t: e.timeStamp, n, x: e.clientX, y: e.clientY };
      const at = infoOf(e, e, n);
      last = at;
      const pan = e.button === 1 || space;
      const drag = pan ? dragPan(at) : toolDown(get().tool, at);
      const area = el.querySelector<HTMLElement>(".cv-input");
      if (get().text) area?.focus({ preventScroll: true });
      else focusHost();
      if (drag) {
        if (drag.cursor) el.style.cursor = drag.cursor;
        startDrag(e, drag, () => requestAnimationFrame(hover));
      } else hover();
      redraw();
    };
    const move = (e: PointerEvent) => {
      const info = infoOf(e, e);
      el.style.setProperty("--cv-x", `${info.s.x}px`);
      el.style.setProperty("--cv-y", `${info.s.y}px`);
      if (touches.has(e.pointerId)) {
        touches.set(e.pointerId, info.s);
        if (pinch && touches.size === 2) {
          const now = middle(),
            { view } = get();
          set({
            view: { ...view, x: view.x + now.at.x - pinch.at.x, y: view.y + now.at.y - pinch.at.y },
          });
          pinch.at = now.at;
          zoomTo((pinch.z * now.d) / pinch.d, now.at);
        }
        return;
      }
      last = info;
      if (onArt(e)) hover();
    };
    const gone = (e: PointerEvent) => {
      touches.delete(e.pointerId);
      if (touches.size < 2) pinch = null;
    };
    const leave = () => {
      last = null;
      if (live.hover) setLive({ hover: null });
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? get().viewport.h : 1,
        dx = e.deltaX * k,
        dy = e.deltaY * k,
        { view, cropping } = get(),
        { s, p } = infoOf(e, e);
      if (e.ctrlKey || e.metaKey) {
        zoomTo(view.z * Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.01), s);
        return;
      }
      if (cropping && wheelPicture(dy, p)) return;
      const flip = e.shiftKey && !dx;
      set({ view: { ...view, x: view.x - (flip ? dy : dx), y: view.y - (flip ? 0 : dy) } });
    };
    // Trackpad pinches in Safari and the Mac app come as gestures of their own.
    let z0 = 1;
    const gesture = (ev: Event) => {
      const e = ev as Event & { scale: number; clientX: number; clientY: number };
      e.preventDefault();
      if (e.type === "gesturestart") z0 = get().view.z;
      else {
        const r = el.getBoundingClientRect();
        zoomTo(z0 * e.scale, { x: e.clientX - r.left, y: e.clientY - r.top });
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.code === "Space" && !(e.target as HTMLElement).closest?.(FIELDS)) {
        e.preventDefault();
        space = e.type === "keydown";
        hover();
      }
      if (last && ["Shift", "Alt", "Control", "Meta"].includes(e.key)) {
        last = {
          ...last,
          shift: e.shiftKey,
          alt: e.altKey,
          mod: e.ctrlKey || e.metaKey,
        };
        hover();
      }
    };
    const blur = () => {
      space = false;
    };
    const stop = useStore.subscribe((s, p) => {
      if (s.tool !== p.tool || s.threading !== p.threading || s.cropping !== p.cropping) hover();
      // What was under the pointer may be gone.
      if (s.base !== p.base) setLive({ hover: null });
    });
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", gone);
    el.addEventListener("pointercancel", gone);
    el.addEventListener("pointerleave", leave);
    // React's wheel listener is passive, and this one has to stop the page from zooming.
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("gesturestart", gesture);
    el.addEventListener("gesturechange", gesture);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    window.addEventListener("blur", blur);
    return () => {
      cancelDrag();
      setHost(null);
      stop();
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", gone);
      el.removeEventListener("pointercancel", gone);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("gesturestart", gesture);
      el.removeEventListener("gesturechange", gesture);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      window.removeEventListener("blur", blur);
    };
  }, []);

  /** A picture dropped on a picture frame goes into it. */
  const target = (e: React.DragEvent) => {
    const { p } = infoOf(e, e);
    return itemsAt(p).find((h) => h.item.type === "image")?.item.id ?? null;
  };
  return (
    <div
      ref={host}
      className="cv"
      role="application"
      aria-label="Page layout area"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys move what is selected here.
      tabIndex={0}
      onBlur={(e) => {
        delete e.currentTarget.dataset.quiet;
      }}
      onContextMenu={(e) => e.preventDefault()}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        const id = target(e);
        if (id !== live.hover) setLive({ hover: id });
      }}
      onDragLeave={() => setLive({ hover: null })}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const files = [...e.dataTransfer.files];
        if (!files.length) return;
        const { p } = infoOf(e, e),
          page = pageNear(p),
          frame = target(e);
        const pictures = files.length === 1 && files[0].type.startsWith("image/");
        select(frame && pictures ? [frame] : []);
        set({ page: page.id });
        setLive({ hover: null });
        void importFiles(files, { surface: page.id, x: p.x - page.x, y: p.y - page.y });
      }}
    >
      <canvas ref={pages} />
      <canvas ref={over} />
      <TextInput />
      <div ref={readout} className="cv-readout" hidden />
      {rulers && <Rulers />}
    </div>
  );
};

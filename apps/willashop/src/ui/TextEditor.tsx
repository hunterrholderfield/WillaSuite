import { useLayoutEffect, useRef } from "react";
import { withScratch } from "../engine/canvas";
import { contentBounds, fontCss, fontString } from "../engine/content";
import { multiply } from "../engine/geometry";
import type { TextLayer } from "../engine/types";
import { setText } from "../state/actions";
import { set, useSession } from "../state/store";
import { viewMatrix } from "./interactions";

/**
 * An invisible text box placed exactly over a text layer. The canvas shows the real letters, and
 * this adds the caret, selection and keyboard input.
 */
export function TextEditor({ id }: { id: string }) {
  const layer = useSession(
    (s) => (s.state.layers.find((l) => l.id === id) ?? null) as TextLayer | null,
  );
  const view = useSession((s) => s.view);
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const t = ref.current;
    t?.focus({ preventScroll: true });
    t?.select();
  }, []);

  if (!layer || !view) return null;
  const t = layer.text,
    b = contentBounds(layer)!,
    wide = b.w + t.size,
    left = t.align === "left" ? 0 : t.align === "center" ? -wide / 2 : -wide;
  // Browsers center glyphs in the line box. Shift the box so both baselines meet.
  const shift = withScratch(1, 1, (c) => {
    c.font = fontString(t);
    const m = c.measureText("x"),
      up = m.fontBoundingBoxAscent,
      line = t.size * t.lineHeight;
    return t.size * 0.95 - ((line - up - m.fontBoundingBoxDescent) / 2 + up);
  });
  const m = multiply(viewMatrix({ view } as never), layer.matrix);
  return (
    <textarea
      ref={ref}
      className="text-editor"
      aria-label="Text"
      value={t.text}
      spellCheck={false}
      wrap="off"
      onChange={(e) => setText(id, { ...t, text: e.target.value })}
      onBlur={(e) => {
        if (!(e.relatedTarget as HTMLElement | null)?.closest(".inspector"))
          set({ editingText: null });
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          set({ editingText: null });
        }
        e.stopPropagation();
      }}
      style={{
        transform: `matrix(${m.join()}) translate(${left}px, ${shift}px)`,
        width: wide,
        height: t.size * t.lineHeight * t.text.split("\n").length + 2,
        fontFamily: fontCss(t.font),
        fontSize: t.size,
        fontWeight: t.bold ? 700 : 400,
        fontStyle: t.italic ? "italic" : "normal",
        lineHeight: t.lineHeight,
        letterSpacing: t.spacing,
        textAlign: t.align,
        caretColor: t.color,
        outlineWidth:
          1.5 / view.zoom / Math.max(0.01, Math.hypot(layer.matrix[0], layer.matrix[1])),
      }}
    />
  );
}

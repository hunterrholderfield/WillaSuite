import { useLayoutEffect, useRef } from "react";
import { fontStack, layoutText } from "../model/geometry";
import { css, mul } from "../model/matrix";
import { find } from "../model/tree";
import { patchNode } from "../state/actions";
import { finishEditing, get, useStore } from "../state/store";

/** A textarea laid exactly over the text being edited. */
export const TextEditor = () => {
  const id = useStore((s) => s.editing),
    v = useStore((s) => s.view),
    doc = useStore((s) => s.doc);
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!id || !el) return;
    // The click that opened the editor would otherwise take the focus back.
    const t = setTimeout(() => {
      el.focus();
      el.select();
    });
    return () => clearTimeout(t);
  }, [id]);
  const n = id ? find(doc, id) : null;
  if (n?.type !== "text") return null;
  const t = layoutText(n),
    f = n.style.fill;
  // Wider than the text, so that the caret has room.
  const width = t.box.w + n.size,
    shift = n.align === "left" ? 0 : n.align === "center" ? -width / 2 : -width;
  return (
    <textarea
      ref={ref}
      className="text-editor"
      aria-label="Edit text"
      spellCheck={false}
      value={n.text}
      wrap="off"
      onChange={(e) =>
        patchNode(n.id, {
          text: e.target.value,
          name: e.target.value.trim().split("\n")[0].slice(0, 40) || "Text",
        })
      }
      onBlur={() => {
        if (get().editing === n.id && document.hasFocus()) finishEditing();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          finishEditing();
        }
        e.stopPropagation();
      }}
      style={{
        transform: `${css(mul([v.z, 0, 0, v.z, v.x, v.y], n.m))} translateX(${shift}px)`,
        width,
        height: t.box.h,
        fontFamily: fontStack(n.font),
        fontSize: n.size,
        fontWeight: n.weight,
        fontStyle: n.italic ? "italic" : "normal",
        lineHeight: `${t.step}px`,
        letterSpacing: n.tracking,
        textAlign: n.align,
        color: f.type === "solid" ? f.color : f.type === "none" ? "#23303a" : f.stops[0].color,
      }}
    />
  );
};

import { useEffect, useState } from "react";
import { useStore } from "../state/store";
import { Icon } from "../ui/icons";
import { markSelection, selectedText } from "./selection";

/** Appears next to selected words. */
export const SelectionBar = () => {
  const on = useStore((s) => s.tool === "select" && s.mode !== "edit");
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!on) return setAt(null);
    let down = false;
    const look = () => {
      if (down) return;
      const parts = selectedText();
      const last = parts[parts.length - 1];
      setAt(
        last ? { x: last.box.left + last.box.width / 2, y: Math.max(64, parts[0].box.top) } : null,
      );
    };
    const press = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest(".selection-bar")) return;
      down = true;
      setAt(null);
    };
    const release = () => {
      down = false;
      setTimeout(look);
    };
    const scroll = () => setAt(null);
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("keyup", look);
    window.addEventListener("scroll", scroll, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("keyup", look);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [on]);
  if (!at) return null;
  const mark = (kind: "highlight" | "underline" | "strike", label: string) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={() => {
        markSelection(kind);
        setAt(null);
      }}
    >
      <Icon name={kind} />
    </button>
  );
  return (
    <div
      className="selection-bar"
      role="toolbar"
      aria-label="Selected text"
      style={{ left: at.x, top: at.y }}
    >
      {mark("highlight", "Highlight")}
      {mark("underline", "Underline")}
      {mark("strike", "Strike out")}
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard?.writeText(window.getSelection()?.toString() ?? "");
          setAt(null);
        }}
      >
        Copy
      </button>
    </div>
  );
};

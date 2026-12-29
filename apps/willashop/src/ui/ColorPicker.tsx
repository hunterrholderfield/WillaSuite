import { useState } from "react";
import { hsvToRgb, parseHex, rgbToHsv, toHex } from "../engine/color";
import { clamp } from "../engine/geometry";
import { useEditor } from "../state/store";

export function ColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (hex: string) => void;
}) {
  const swatches = useEditor((s) => s.swatches),
    [draft, setDraft] = useState<string | null>(null);
  // Hue has no meaning for grays, so remember the last one instead of jumping to red.
  const [hsv, setHsv] = useState(() => rgbToHsv(parseHex(value) ?? { r: 0, g: 0, b: 0 }));
  const live = toHex(hsvToRgb(hsv.h, hsv.s, hsv.v)),
    c = live === value.toLowerCase() ? hsv : rgbToHsv(parseHex(value) ?? { r: 0, g: 0, b: 0 });
  const put = (next: typeof hsv) => {
    setHsv(next);
    onChange(toHex(hsvToRgb(next.h, next.s, next.v)));
  };
  const pick = (e: React.PointerEvent<HTMLElement>) => {
    if (e.type === "pointerdown") e.currentTarget.setPointerCapture(e.pointerId);
    else if (!e.buttons) return;
    const r = e.currentTarget.getBoundingClientRect();
    put({
      h: c.h,
      s: clamp((e.clientX - r.left) / r.width, 0, 1),
      v: 1 - clamp((e.clientY - r.top) / r.height, 0, 1),
    });
  };
  const step = (e: React.KeyboardEvent) => {
    const d = e.shiftKey ? 0.1 : 0.01,
      m = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, d], ArrowDown: [0, -d] }[e.key];
    if (m) {
      e.preventDefault();
      e.stopPropagation();
      put({ h: c.h, s: clamp(c.s + m[0], 0, 1), v: clamp(c.v + m[1], 0, 1) });
    }
  };
  return (
    <div className="picker">
      <div
        className="picker-field"
        role="slider"
        tabIndex={0}
        aria-label="Color strength and brightness"
        aria-valuenow={Math.round(c.s * 100)}
        aria-valuetext={`Strength ${Math.round(c.s * 100)}%, brightness ${Math.round(c.v * 100)}%`}
        style={{ "--hue": `hsl(${c.h} 100% 50%)` } as React.CSSProperties}
        onPointerDown={pick}
        onPointerMove={pick}
        onKeyDown={step}
      >
        <i style={{ left: `${c.s * 100}%`, top: `${(1 - c.v) * 100}%`, background: value }} />
      </div>
      <input
        className="picker-hue"
        type="range"
        aria-label="Hue"
        min={0}
        max={359}
        value={Math.round(c.h) % 360}
        onChange={(e) => put({ ...c, h: Number(e.target.value) })}
      />
      <div className="picker-row">
        <span className="picker-now" style={{ background: value }} />
        <input
          type="text"
          aria-label="Hex color"
          value={draft ?? value.toUpperCase()}
          spellCheck={false}
          onChange={(e) => {
            setDraft(e.target.value);
            if (/^#?[0-9a-f]{6}$/i.test(e.target.value.trim()))
              onChange(toHex(parseHex(e.target.value)!));
          }}
          onBlur={() => {
            const rgb = draft && parseHex(draft);
            if (rgb) onChange(toHex(rgb));
            setDraft(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
      </div>
      <div className="picker-swatches">
        {swatches.map((s) => (
          <button
            key={s}
            type="button"
            aria-label={s}
            title={s}
            style={{ background: s }}
            onClick={() => onChange(s)}
          />
        ))}
      </div>
    </div>
  );
}

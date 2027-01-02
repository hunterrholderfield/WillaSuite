import { SlidersHorizontal } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { host } from "../../host";
import { labels, nameOf } from "../../model/library";
import { choose, open } from "../../state/actions";
import { useApp, visible } from "../../state/store";
import { useMenu } from "../controls";
import { photoMenu } from "../menus";

const STEP = 92;

/** The photos around the one on screen. */
export function Filmstrip() {
  const photos = useApp(visible),
    current = useApp((s) => s.current),
    selected = useApp((s) => s.selected),
    frame = useRef<HTMLDivElement>(null),
    [seen, setSeen] = useState({ left: 0, w: 2000 }),
    { menu, openMenu } = useMenu(),
    at = photos.findIndex((p) => p.id === current);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el || at < 0) return;
    el.scrollLeft = at * STEP - el.clientWidth / 2 + STEP / 2;
    setSeen({ left: el.scrollLeft, w: el.clientWidth });
  }, [at]);
  const from = Math.max(0, Math.floor(seen.left / STEP) - 6),
    to = Math.ceil((seen.left + seen.w) / STEP) + 6;
  return (
    <div
      ref={frame}
      className="filmstrip"
      onScroll={(e) =>
        setSeen({ left: e.currentTarget.scrollLeft, w: e.currentTarget.clientWidth })
      }
      onWheel={(e) => {
        if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY;
      }}
    >
      <div style={{ width: photos.length * STEP }}>
        {photos.slice(from, to).map((p, i) => (
          <button
            key={p.id}
            type="button"
            className={`frame ${p.id === current ? "is-active" : ""} ${selected.includes(p.id) ? "is-picked" : ""} ${p.flag < 0 ? "is-rejected" : ""}`}
            style={{ left: (from + i) * STEP }}
            aria-label={nameOf(p.path)}
            aria-current={p.id === current ? "true" : undefined}
            onClick={(e) => {
              if (e.ctrlKey || e.metaKey) {
                if (p.id !== current) choose(p.id, "toggle");
                if (current !== null) open(current);
              } else if (e.shiftKey) choose(p.id, "range");
              else open(p.id);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              open(p.id);
              openMenu(e, photoMenu());
            }}
          >
            <img src={host.thumb(p)} alt="" draggable={false} decoding="async" />
            {p.label > 0 && (
              <span className="tile-label" style={{ background: labels[p.label]?.show }} />
            )}
            {p.edited > 0 && <SlidersHorizontal aria-hidden="true" />}
          </button>
        ))}
      </div>
      {menu}
    </div>
  );
}

import { Check, CircleAlert, SlidersHorizontal, Star, X } from "lucide-react";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { host } from "../../host";
import { byDay, dayText, labels, layout, nameOf } from "../../model/library";
import type { Photo } from "../../model/types";
import { choose, chooseNone, open } from "../../state/actions";
import { useApp, visible } from "../../state/store";
import { useMenu } from "../controls";
import { photoMenu } from "../menus";
import { carry } from "./carry";

const GAP = 6;
const PAD = 16;

const Tile = memo(function Tile({
  photo: p,
  x,
  w,
  h,
  picked,
  active,
}: {
  photo: Photo;
  x: number;
  w: number;
  h: number;
  picked: boolean;
  active: boolean;
}) {
  return (
    <button
      type="button"
      className={`tile ${picked ? "is-picked" : ""} ${active ? "is-active" : ""} ${p.flag < 0 ? "is-rejected" : ""}`}
      style={{ left: x, width: w, height: h }}
      data-id={p.id}
      aria-pressed={picked}
      aria-label={nameOf(p.path)}
      tabIndex={active ? 0 : -1}
    >
      <img src={host.thumb(p)} alt="" draggable={false} decoding="async" />
      {p.label > 0 && <span className="tile-label" style={{ background: labels[p.label]?.show }} />}
      {p.flag !== 0 && (
        <span className={`tile-flag ${p.flag > 0 ? "pick" : "reject"}`}>
          {p.flag > 0 ? <Check aria-label="Picked" /> : <X aria-label="Rejected" />}
        </span>
      )}
      {(p.rating > 0 || p.edited > 0 || p.missing || p.version > 0) && (
        <span className="tile-foot">
          {p.rating > 0 && (
            <span>
              {p.rating}
              <Star aria-label="stars" />
            </span>
          )}
          {p.version > 0 && <span>v{p.version + 1}</span>}
          <b />
          {p.missing && <CircleAlert aria-label="File is missing" />}
          {p.edited > 0 && <SlidersHorizontal aria-label="Edited" />}
        </span>
      )}
    </button>
  );
});

export function Grid() {
  const photos = useApp(visible),
    { sort, size } = useApp((s) => s.settings),
    selected = useApp((s) => s.selected),
    current = useApp((s) => s.current),
    frame = useRef<HTMLDivElement>(null),
    [width, setWidth] = useState(0),
    [seen, setSeen] = useState({ top: 0, h: 1000 }),
    { menu, openMenu } = useMenu(),
    picked = useMemo(() => new Set(selected), [selected]),
    rows = useMemo(
      () => (width > 60 ? layout(byDay(photos, sort.by), width, size, GAP) : []),
      [photos, sort.by, width, size],
    ),
    last = rows.at(-1),
    height = last ? last.y + last.h + PAD : 0;

  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => {
        setWidth(el.clientWidth - PAD * 2);
        setSeen({ top: el.scrollTop, h: el.clientHeight });
      },
      watch = new ResizeObserver(measure);
    watch.observe(el);
    measure();
    return () => watch.disconnect();
  }, []);

  // Keeps the active photo in sight, also when the rows change around it.
  const spot = useMemo(
    () => rows.find((r) => r.kind === "photos" && r.cells.some((c) => c.photo.id === current)),
    [rows, current],
  );
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el || !spot) return;
    const top = spot.y + PAD - 60,
      bottom = spot.y + spot.h + PAD + 20;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
  }, [spot]);

  const from = seen.top - 600,
    to = seen.top + seen.h + 600,
    idAt = (e: { target: EventTarget }) => {
      const id = (e.target as Element).closest<HTMLElement>("[data-id]")?.dataset.id;
      return id ? Number(id) : null;
    };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: an empty spot clears the choice, as Ctrl+D does.
    <div
      ref={frame}
      className="grid"
      data-testid="grid"
      onScroll={(e) => {
        const el = e.currentTarget;
        // Small steps would only draw the same rows again.
        if (Math.abs(el.scrollTop - seen.top) > 200 || el.clientHeight !== seen.h)
          setSeen({ top: el.scrollTop, h: el.clientHeight });
      }}
      onPointerDown={(e) => {
        const id = idAt(e);
        if (e.button === 2 && id !== null && !picked.has(id)) choose(id, "one");
        if (e.button !== 0) return;
        if (id === null) {
          if (e.target === frame.current || (e.target as Element).closest(".sheet")) chooseNone();
          return;
        }
        if (e.shiftKey) choose(id, "range");
        else if (e.ctrlKey || e.metaKey) choose(id, "toggle");
        else {
          // A photo that is already picked may be the start of dragging all of them.
          const many = picked.has(id) && picked.size > 1;
          if (!many) choose(id, "one");
          carry(e, many ? selected : [id], () => many && choose(id, "one"));
        }
      }}
      onDoubleClick={(e) => {
        const id = idAt(e);
        if (id !== null) open(id, "one");
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (idAt(e) !== null) openMenu(e, photoMenu());
      }}
    >
      <div className="sheet" style={{ height }}>
        {rows.map((r) => {
          if (r.y + r.h < from || r.y > to) return null;
          if (r.kind === "day") {
            const { date, weekday } = dayText(r.day);
            return (
              <h2 key={`day${r.y}`} className="day" style={{ top: r.y }}>
                {date}
                <span>{weekday}</span>
                <small>{r.count}</small>
              </h2>
            );
          }
          return (
            <div key={r.cells[0].photo.id} className="row" style={{ top: r.y, height: r.h }}>
              {r.cells.map((c) => (
                <Tile
                  key={c.photo.id}
                  photo={c.photo}
                  x={c.x}
                  w={c.w}
                  h={r.h}
                  picked={picked.has(c.photo.id)}
                  active={c.photo.id === current}
                />
              ))}
            </div>
          );
        })}
      </div>
      {menu}
    </div>
  );
}

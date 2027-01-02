import { Star } from "lucide-react";
import { useEffect } from "react";
import { labels, nameOf, shotText } from "../../model/library";
import { show } from "../../state/actions";
import { warm } from "../../state/darkroom";
import { currentPhoto, editsOf, get, type Look, set, useApp, visible } from "../../state/store";
import { useMenu } from "../controls";
import { photoMenu } from "../menus";
import { Stage } from "../stage/Stage";

/** Gets the photos on both sides ready. */
export const useNeighbors = (id: number | undefined) =>
  useEffect(() => {
    if (id === undefined) return;
    const timer = setTimeout(() => {
      const list = visible(get()),
        at = list.findIndex((p) => p.id === id);
      warm(list[at + 1]);
      warm(list[at - 1]);
    }, 500);
    return () => clearTimeout(timer);
  }, [id]);

const onLook = (look: Look) => set({ look });

/** One photo as large as possible. */
export function One() {
  const photo = useApp(currentPhoto),
    look = useApp((s) => s.look),
    { menu, openMenu } = useMenu();
  useNeighbors(photo?.id);
  if (!photo) return null;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: every action here has a shortcut and a menu.
    <div
      className="one"
      onDoubleClick={() => look.zoom === 0 && show("grid")}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e, photoMenu());
      }}
    >
      <Stage photo={photo} edits={editsOf(get(), photo)} look={look} onLook={onLook} />
      {menu}
    </div>
  );
}

/** Up to four photos that zoom and move together. */
export function Compare() {
  const photos = useApp((s) => s.photos),
    selected = useApp((s) => s.selected),
    current = useApp((s) => s.current),
    look = useApp((s) => s.look),
    list = selected.slice(0, 4).flatMap((id) => photos.get(id) ?? []);
  return (
    <div className={`compare of-${list.length}`}>
      {list.map((p) => (
        <figure
          key={p.id}
          className={p.id === current ? "is-active" : ""}
          onPointerDown={() => set({ current: p.id })}
        >
          <Stage photo={p} edits={editsOf(get(), p)} look={look} onLook={onLook} margin={10} />
          <figcaption>
            <span>{nameOf(p.path)}</span>
            <span>{shotText(p)}</span>
            {p.label > 0 && <i className="dot" style={{ background: labels[p.label]?.show }} />}
            {p.flag !== 0 && <span>{p.flag > 0 ? "Picked" : "Rejected"}</span>}
            {p.rating > 0 && (
              <span className="given">
                {p.rating}
                <Star aria-label="stars" />
              </span>
            )}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}

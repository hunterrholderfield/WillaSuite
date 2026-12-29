import { useStore } from "../../state/store";
import { follow } from "./interact";
import { contentWidth, scrollTo, useView } from "./view";

export function Scrollbar() {
  const scrollX = useStore((s) => s.scrollX);
  const zoom = useStore((s) => s.zoom);
  useStore((s) => s.project);
  const width = useView((v) => v.width);
  const all = Math.max(contentWidth(zoom), scrollX + width);
  const size = Math.max(32, (width / all) * width);
  const free = Math.max(1, width - size);
  const most = Math.max(1, all - width);
  return (
    <div
      className="tl-scroll"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const box = e.currentTarget.getBoundingClientRect();
        const on = (e.target as HTMLElement) !== e.currentTarget;
        // Pressing beside the handle brings it under the pointer first.
        const from = on ? scrollX : ((e.clientX - box.left - size / 2) / free) * most;
        if (!on) scrollTo(from);
        follow(e, { move: (_e, dx) => scrollTo(from + (dx / free) * most), up: () => {} });
      }}
    >
      {width < all && <div style={{ width: size, translate: `${(scrollX / most) * free}px 0` }} />}
    </div>
  );
}

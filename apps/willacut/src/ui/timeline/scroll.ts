import { get } from "../../state/store";
import { scrollTo } from "./view";

/** The part of the timeline that holds the clips, below the ruler and right of the headers. */
class Lane {
  /** Scrolls up and down. */
  box: HTMLElement | null = null;
  /** Holds the drawing. Its left edge is frame `scrollX / zoom`. */
  field: HTMLElement | null = null;

  contains(x: number, y: number) {
    if (!this.box || !this.field) return false;
    const b = this.box.getBoundingClientRect();
    const left = this.field.getBoundingClientRect().left;
    return x >= left && x < b.right && y >= b.top && y < b.bottom;
  }
  /** A window position in px from the left of the view and the top of the first row. */
  point(x: number, y: number) {
    const r = this.field?.getBoundingClientRect();
    return { x: x - (r?.left ?? 0), y: y - (r?.top ?? 0) };
  }
}
export const lane = new Lane();

const NEAR = 28;
let timer = 0;

/** While a drag is held near an edge, scrolls and calls back so that it can catch up. */
export function autoscroll(x: number, y: number, then: () => void): void;
export function autoscroll(stop: null): void;
export function autoscroll(x: number | null, y = 0, then: () => void = () => {}) {
  cancelAnimationFrame(timer);
  if (x === null || !lane.box || !lane.field) return;
  const box = lane.box.getBoundingClientRect();
  const left = lane.field.getBoundingClientRect().left;
  const pull = (at: number, low: number, high: number) =>
    at < low + NEAR
      ? Math.max(-NEAR, at - low - NEAR)
      : at > high - NEAR
        ? Math.min(NEAR, at - high + NEAR)
        : 0;
  const dx = pull(x, left, box.right);
  const dy = pull(y, box.top, box.bottom);
  if (!dx && !dy) return;
  timer = requestAnimationFrame(() => {
    const before = [get().scrollX, lane.box?.scrollTop];
    if (dx) scrollTo(get().scrollX + dx * 0.6);
    if (dy && lane.box) lane.box.scrollTop += dy * 0.35;
    // Calling back starts the next step, until there is nothing left to scroll.
    if (before[0] !== get().scrollX || before[1] !== lane.box?.scrollTop) then();
  });
}

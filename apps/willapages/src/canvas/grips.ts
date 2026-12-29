/** Where the things to grab are on screen. Drawing and hit testing both use these. */
import { containers, findItem, surfaceOf } from "../model/doc";
import { centerOf, toPage } from "../model/geometry";
import type { Id, ImageItem, Item, Pt, TextItem } from "../model/types";
import { editable, selected } from "../state/actions";
import { get } from "../state/store";
import { layoutStory } from "../text/layout";
import { type Frame, framePoint, HANDLES, type Handle } from "./frame";
import { onBoard, placeOf, toScreen } from "./live";

export const boardItem = <T extends Item>(item: T): T =>
  onBoard(item, placeOf(surfaceOf(get().doc, item.id) as Id));
export const distance = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** The items that the handles change, placed on the pasteboard. None while text is edited: they would be in its way. */
export const gripped = (): Item[] =>
  get().cropping || get().text ? [] : editable().map(boardItem);

export const visibleHandles = (f: Frame, line: boolean): Handle[] => {
  if (line)
    return [
      [0, 0],
      [1, 0],
    ];
  const { z } = get().view;
  return HANDLES.filter(([x, y]) => (x !== 0.5 || f.w * z > 34) && (y !== 0.5 || f.h * z > 34));
};
/** The round handle above the frame, or below it when there is no room above. */
export const rotatePoint = (f: Frame): { from: Pt; at: Pt } => {
  const away = (h: Handle, sign: number) => {
    const from = toScreen(framePoint(f, h)),
      a = ((f.rot - 90) * Math.PI) / 180;
    return {
      from,
      at: { x: from.x + Math.cos(a) * 26 * sign, y: from.y + Math.sin(a) * 26 * sign },
    };
  };
  const top = away([0.5, 0], 1),
    { viewport: v, rulers } = get(),
    edge = rulers ? 28 : 8;
  const fits = (p: Pt) => p.x > edge && p.y > edge && p.x < v.w - 8 && p.y < v.h - 8;
  if (fits(top.at)) return top;
  const bottom = away([0.5, 1], -1);
  return fits(bottom.at) ? bottom : top;
};

export interface Port {
  item: TextItem;
  side: "in" | "out";
  at: Pt;
  /** The frame the text comes from or goes on in. */
  linked: Id | null;
  overset: boolean;
}
export const portsOf = (item: TextItem): Port[] => {
  const { doc } = get(),
    frames = doc.stories[item.story]?.frames ?? [];
  const on = boardItem(item),
    i = frames.indexOf(item.id),
    { z } = get().view;
  // Beside the frame, clear of the handles.
  const out = 14 / z,
    inn = Math.min(18 / z, item.h / 2);
  const last = i === frames.length - 1;
  return [
    {
      item,
      side: "in",
      at: toScreen(toPage(on, { x: -out, y: inn })),
      linked: frames[i - 1] ?? null,
      overset: false,
    },
    {
      item,
      side: "out",
      at: toScreen(toPage(on, { x: item.w + out, y: item.h - inn })),
      linked: frames[i + 1] ?? null,
      overset: last && layoutStory(doc, item.story).overset !== null,
    },
  ];
};
export const ports = (): Port[] => {
  const { cropping, sel } = get();
  if (cropping || sel.length > 20) return [];
  return selected().flatMap((i) => (i.type === "text" ? portsOf(i) : []));
};
/** Lines from frame to frame for the stories of the selected frames, on screen. */
export const links = (): [Pt, Pt][] => {
  const { doc } = get(),
    out: [Pt, Pt][] = [];
  const stories = new Set(selected().flatMap((i) => (i.type === "text" ? [i.story] : [])));
  for (const s of stories) {
    const frames = containers(doc, s).map((c) => portsOf(c.item as TextItem));
    for (let i = 1; i < frames.length; i++) out.push([frames[i - 1][1].at, frames[i][0].at]);
  }
  return out;
};

/** The picture of the frame that is being cropped. */
export const cropped = (): { item: ImageItem; on: ImageItem; frame: Frame } | null => {
  const { doc, cropping } = get();
  const item = cropping ? findItem(doc, cropping) : null;
  const asset = item?.type === "image" && item.asset ? doc.assets[item.asset] : null;
  if (item?.type !== "image" || !asset) return null;
  const on = boardItem(item),
    { x, y, scale } = item.content,
    w = asset.w * scale,
    h = asset.h * scale;
  const c = toPage(on, centerOf({ x, y, w, h }));
  return { item, on, frame: { x: c.x - w / 2, y: c.y - h / 2, w, h, rot: item.rot } };
};
export const CORNERS = HANDLES.filter(([x, y]) => x !== 0.5 && y !== 0.5);

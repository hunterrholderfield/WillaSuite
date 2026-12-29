import {
  baseOfSurface,
  cellOf,
  containers,
  layerOf,
  sideOf,
  storiesOf,
  surfaces,
} from "../model/doc";
import { itemBounds } from "../model/geometry";
import { charProps, paraProps, swatchOf } from "../model/style";
import type { Doc, Id, Item, Paint, Story, Stroke } from "../model/types";
import { layoutStory } from "../text/layout";
import { plainText } from "./headings";

export interface Issue {
  id: string;
  level: "error" | "warning";
  text: string;
  hint: string;
  surface: Id;
  item: Id | null;
}

const LOW = 200,
  TOO_LOW = 100,
  TINY = 5,
  HAIRLINE = 0.25;

interface TextFacts {
  /** Smallest size of visible text. */
  smallest: number;
  thinRule: boolean;
  paints: Paint[];
  empty: boolean;
}
/* A story that did not change has the same facts, so checks while typing only read the new text. */
const facts = new WeakMap<
  Story,
  { styles: Doc["paraStyles"]; chars: Doc["charStyles"]; is: TextFacts }
>();
const factsOf = (doc: Doc, story: Story): TextFacts => {
  const hit = facts.get(story);
  if (hit && hit.styles === doc.paraStyles && hit.chars === doc.charStyles) return hit.is;
  const is: TextFacts = { smallest: Infinity, thinRule: false, paints: [], empty: true };
  for (const p of story.paras) {
    const { ruleAbove, ruleBelow } = paraProps(doc, p);
    for (const r of [ruleAbove, ruleBelow])
      if (r) {
        if (r.width > 0 && r.width < HAIRLINE) is.thinRule = true;
        is.paints.push(r.color);
      }
    for (const r of p.runs) {
      if (!r.text.trim()) continue;
      const c = charProps(doc, p, r);
      is.smallest = Math.min(is.smallest, c.size);
      is.paints.push(c.color);
      is.empty = false;
    }
  }
  facts.set(story, { styles: doc.paraStyles, chars: doc.charStyles, is });
  return is;
};

const round = (n: number) => Math.round(n * 100) / 100;
const strokesOf = (item: Item): Stroke[] =>
  [item.stroke, item.type === "table" ? item.border : null].filter((s): s is Stroke => !!s);

/** Looks for what would go wrong in print. Text layout is cached, so this is cheap to repeat. */
export const preflight = (doc: Doc): Issue[] => {
  const out: Issue[] = [];
  const { w, h, bleed, facing } = doc.setup;
  const usedBases = new Set(doc.pages.map((p) => p.base));
  const add = (
    kind: string,
    level: Issue["level"],
    surface: Id,
    item: Id | null,
    text: string,
    hint: string,
  ) => out.push({ id: `${kind}:${item ?? surface}`, level, surface, item, text, hint });

  const missing = new Map<string, { surface: Id; item: Id }>();
  /** First place a swatch is used. */
  const swatchAt = new Map<Id, { surface: Id; item: Id }>();
  const doneStories = new Set<Id>();

  for (const { id: surface, items } of surfaces(doc)) {
    const base = baseOfSurface(surface);
    if (base && (!usedBases.has(base) || (!facing && surface.endsWith("/left")))) continue;
    for (const item of items) {
      if (item.hidden || layerOf(doc, item)?.hidden) continue;
      const see = (p: Paint | null) => {
        if (p && !swatchAt.has(p.swatch)) swatchAt.set(p.swatch, { surface, item: item.id });
      };
      see(item.fill);
      if (item.shadow) see(item.shadow.paint);
      for (const s of strokesOf(item)) see(s.paint);
      if (item.type === "table") {
        see(item.headerFill);
        see(item.stripe);
        for (const c of item.cells.flat()) see(c.fill);
      }

      if (item.type === "image") {
        const asset = item.asset ? doc.assets[item.asset] : null;
        if (!asset)
          add(
            "picture",
            item.asset ? "error" : "warning",
            surface,
            item.id,
            item.asset ? "A picture is missing" : "A picture frame is empty",
            "Place a picture in it, or delete the frame.",
          );
        else if (asset.mime !== "image/svg+xml") {
          const ppi = Math.round(72 / item.content.scale);
          if (ppi < LOW)
            add(
              "resolution",
              ppi < TOO_LOW ? "error" : "warning",
              surface,
              item.id,
              `“${asset.name}” is shown at ${ppi} ppi`,
              ppi < TOO_LOW
                ? "It will look blurry in print. Make it smaller or use a larger picture."
                : "It may look soft in print, where 300 ppi is usual.",
            );
        }
      }

      const thin = strokesOf(item).some((s) => s.width > 0 && s.width < HAIRLINE);
      const texts = storiesOf(item)
        .map((s) => doc.stories[s])
        .filter((s): s is Story => !!s);
      if (thin || texts.some((s) => !doneStories.has(s.id) && factsOf(doc, s).thinRule))
        add(
          "hairline",
          "warning",
          surface,
          item.id,
          `A line is thinner than ${HAIRLINE} pt`,
          "Such a line may vanish in print. Make it thicker.",
        );

      for (const story of texts) {
        if (doneStories.has(story.id)) continue;
        doneStories.add(story.id);
        const f = factsOf(doc, story);
        for (const p of f.paints) see(p);
        if (f.empty) {
          if (item.type === "text" && !item.fill && !item.stroke && !story.paras.some(plainText))
            add(
              "empty",
              "warning",
              surface,
              item.id,
              "A text frame is empty",
              "Type in it, or delete it. It does not print.",
            );
          continue;
        }
        if (f.smallest < TINY)
          add(
            "tiny",
            "warning",
            surface,
            item.id,
            `Text is only ${round(f.smallest)} pt tall`,
            `Text under ${TINY} pt is hard to read in print.`,
          );
        const layout = layoutStory(doc, story.id);
        if (layout.overset !== null) {
          const last = containers(doc, story.id).at(-1);
          const cell = item.type === "table" && !!cellOf(doc, story.id);
          add(
            cell ? `overset-${story.id}` : "overset",
            "error",
            last?.surface ?? surface,
            last?.item.id ?? item.id,
            cell ? "Text does not fit in a table cell" : "Text does not fit in its frame",
            cell
              ? "Make the row taller or the text shorter."
              : "Make the frame larger, link it to another frame, or shorten the text.",
          );
        }
        for (const family of layout.missing)
          if (!missing.has(family)) missing.set(family, { surface, item: item.id });
      }

      const inked =
        item.type === "image" || item.type === "line" || !!item.fill || strokesOf(item).length > 0;
      if (bleed > 0 && inked) {
        const b = itemBounds(item);
        const side = sideOf(doc, surface);
        /** How far the item sticks out past each edge that gets cut. */
        const past = [-b.y, b.y + b.h - h];
        if (!facing || side === "left") past.push(-b.x);
        if (!facing || side === "right") past.push(b.x + b.w - w);
        const onPage = b.x < w && b.y < h && b.x + b.w > 0 && b.y + b.h > 0;
        if (onPage && past.some((d) => d > -0.5 && d < bleed - 0.5))
          add(
            "bleed",
            "warning",
            surface,
            item.id,
            "An item stops at the edge of the page",
            "Pull it out to the bleed line, or a white sliver may show after cutting.",
          );
      }
    }
  }

  for (const [family, at] of missing)
    out.push({
      id: `font:${family}`,
      level: "error",
      text: `The font ${family} is not on this computer`,
      hint: "Install it, or choose another font. Until then the text is shown in a stand-in.",
      ...at,
    });
  // Without bleed a document is made for the screen, where RGB is right.
  if (bleed > 0)
    for (const [id, at] of swatchAt) {
      const s = swatchOf(doc, id);
      if (s?.color.space === "rgb" && !s.spot)
        out.push({
          id: `rgb:${id}`,
          level: "warning",
          text: `The color ${s.name} is made for screens`,
          hint: "It will be turned into printing inks and may look duller. Use a CMYK color to be sure.",
          ...at,
        });
    }
  return out.sort((a, b) => Number(a.level === "warning") - Number(b.level === "warning"));
};

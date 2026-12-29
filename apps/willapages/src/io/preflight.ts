import { inGamut, maxInk } from "../color/icc";
import { inksOf, screenRgb } from "../color/manage";
import { profileOf } from "../color/profiles";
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
import type { Doc, Id, Item, Paint, ProfileId, Story, Stroke } from "../model/types";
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
/** Letters below these sizes show colored edges when the plates of three or four inks are off a little. */
const SMALL_3 = 8,
  SMALL_4 = 12;

const LIMITS: Record<Exclude<ProfileId, "custom">, number> = {
  "coated-eu": 330,
  "coated-us": 320,
  "magazine-us": 300,
  "uncoated-eu": 300,
  news: 260,
};
/** The most ink in one place, in percent of one ink, that dries well on the paper of a document. */
export const inkLimit = (doc: Doc): number => {
  const id = doc.setup.profile;
  if (id && id !== "custom") return LIMITS[id];
  // A print shop builds its limit into its own profile.
  const profile = profileOf(doc);
  return profile ? Math.min(340, Math.max(240, maxInk(profile))) : 330;
};

interface Lettering {
  paint: Paint;
  /** Smallest size it is used at. */
  size: number;
}
interface TextFacts {
  /** Smallest size of visible text. */
  smallest: number;
  thinRule: boolean;
  /** Colors of rules. */
  paints: Paint[];
  letters: Map<string, Lettering>;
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
  const is: TextFacts = {
    smallest: Infinity,
    thinRule: false,
    paints: [],
    letters: new Map(),
    empty: true,
  };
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
      const key = `${c.color.swatch} ${c.color.tint}`,
        size = Math.min(c.size, is.letters.get(key)?.size ?? c.size);
      is.letters.set(key, { paint: c.color, size });
      is.empty = false;
    }
  }
  facts.set(story, { styles: doc.paraStyles, chars: doc.charStyles, is });
  return is;
};

const round = (n: number) => Math.round(n * 100) / 100;
const strokesOf = (item: Item): Stroke[] =>
  [item.stroke, item.type === "table" ? item.border : null].filter((s): s is Stroke => !!s);

/**
 * Looks for what would go wrong in print, or in general when the document is only for screens. Text
 * layout is cached, so this is cheap to repeat.
 */
export const preflight = (doc: Doc): Issue[] => {
  const out: Issue[] = [];
  const { w, h, bleed, facing } = doc.setup;
  const print = !!doc.setup.profile;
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
  /** Where a swatch is used at its strongest. */
  const swatchAt = new Map<Id, { surface: Id; item: Id; tint: number }>();
  const inkCounts = new Map<string, number>();
  const inkCount = (p: Paint) => {
    const key = `${p.swatch} ${p.tint}`;
    let n = inkCounts.get(key);
    if (n === undefined) {
      const s = swatchOf(doc, p.swatch);
      // Traces of an ink are too light to see at the edge of a letter.
      n = s && !s.spot ? inksOf(doc, s.color, p.tint).filter((v) => v >= 5).length : 1;
      inkCounts.set(key, n);
    }
    return n;
  };
  const doneStories = new Set<Id>();

  for (const { id: surface, items } of surfaces(doc)) {
    const base = baseOfSurface(surface);
    if (base && (!usedBases.has(base) || (!facing && surface.endsWith("/left")))) continue;
    for (const item of items) {
      if (item.hidden || layerOf(doc, item)?.hidden) continue;
      const see = (p: Paint | null) => {
        if (p && p.tint > (swatchAt.get(p.swatch)?.tint ?? 0))
          swatchAt.set(p.swatch, { surface, item: item.id, tint: p.tint });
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
          if (!print) {
            // One point is one pixel or more on a screen.
            if (ppi < 72)
              add(
                "resolution",
                "warning",
                surface,
                item.id,
                `“${asset.name}” is shown larger than it is`,
                "It will look blurry. Make it smaller or use a larger picture.",
              );
          } else if (ppi < LOW)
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
      if (print && (thin || texts.some((s) => !doneStories.has(s.id) && factsOf(doc, s).thinRule)))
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
        for (const l of f.letters.values()) see(l.paint);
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
        if (print && f.smallest < TINY)
          add(
            "tiny",
            "warning",
            surface,
            item.id,
            `Text is only ${round(f.smallest)} pt tall`,
            `Text under ${TINY} pt is hard to read in print.`,
          );
        const mixed = print
          ? [...f.letters.values()].find(
              (l) =>
                l.size < SMALL_4 &&
                inkCount(l.paint) > 2 &&
                (l.size < SMALL_3 || inkCount(l.paint) > 3),
            )
          : null;
        if (mixed)
          add(
            "mixed",
            "warning",
            surface,
            item.id,
            `Small text is printed in ${inkCount(mixed.paint)} inks`,
            `Its edges may look blurred. Use black, or a color of one or two inks instead of ${swatchOf(doc, mixed.paint.swatch)?.name ?? "this one"}.`,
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
      if (print && bleed > 0 && inked) {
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
  const profile = profileOf(doc);
  if (profile) {
    const limit = inkLimit(doc);
    for (const [id, { tint, ...at }] of swatchAt) {
      const s = swatchOf(doc, id);
      if (!s || s.spot) continue;
      if (s.color.space === "cmyk") {
        const total = Math.round(inksOf(doc, s.color, tint).reduce((a, b) => a + b, 0));
        if (total > limit)
          out.push({
            id: `ink:${id}`,
            level: "warning",
            text: `The color ${s.name} takes ${total}% ink`,
            hint: `More than ${limit}% dries slowly on this paper and may smear. Lower some of its inks.`,
            ...at,
          });
      } else if (!inGamut(profile, screenRgb(doc, s.color, tint)))
        out.push({
          id: `gamut:${id}`,
          level: "warning",
          text: `The color ${s.name} cannot be printed as it looks`,
          hint: "It will look duller. Open it under Colors to use the closest printable color.",
          ...at,
        });
    }
  }
  return out.sort((a, b) => Number(a.level === "warning") - Number(b.level === "warning"));
};

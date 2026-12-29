import type { Doc } from "../../model/types";
import { CH } from "../../model/types";
import { garden, harvest, sprig } from "./art";
import { c, Maker, p, palette, ps, style } from "./kit";

const W = 595.28,
  H = 841.89,
  L = 56,
  R = W - 56,
  WIDE = R - L;

/** A yearly report in six pages, with a chart and tables. */
export const report = (): Doc => {
  const m = new Maker(
    {
      w: W,
      h: H,
      margins: { top: 64, bottom: 72, inside: 56, outside: 56 },
      columns: 3,
      gutter: 18,
      baseline: { start: 64, step: 15 },
    },
    6,
    palette({
      forest: ["Forest", "#21402f", [59, 0, 55, 82]],
      leaf: ["Leaf", "#5b8c4f", [71, 31, 83, 0]],
      tomato: ["Tomato", "#cf4a2c", [17, 82, 89, 0]],
      squash: ["Squash", "#e9a13b", [8, 41, 83, 0]],
      straw: ["Straw", "#f4efe1", [5, 6, 13, 0]],
      soil: ["Soil", "#2b2623", [0, 0, 0, 100]],
    }),
    [
      style(
        "body",
        "Body",
        { family: "Inter", size: 9.2, leading: 15, color: c("soil") },
        { after: 7.5, hyphenate: false },
      ),
      style(
        "title",
        "Cover title",
        {
          family: "Zilla Slab",
          weight: 700,
          size: 76,
          leading: 72,
          tracking: -15,
          color: c("straw"),
        },
        { after: 0, hyphenate: false },
      ),
      style(
        "heading",
        "Heading",
        {
          family: "Zilla Slab",
          weight: 700,
          size: 38,
          leading: 42,
          tracking: -8,
          color: c("forest"),
        },
        { after: 0, hyphenate: false, withNext: true },
        1,
      ),
      style("quiet", "Heading, not in contents", {}, {}, 0, "heading"),
      style(
        "subheading",
        "Subheading",
        { family: "Zilla Slab", weight: 600, size: 15, leading: 20, color: c("forest") },
        { before: 8, after: 4, hyphenate: false, withNext: true },
      ),
      style(
        "intro",
        "Introduction",
        { family: "Zilla Slab", size: 17, leading: 25, color: c("forest") },
        { after: 0, hyphenate: false },
      ),
      style(
        "caption",
        "Caption",
        { size: 7.8, leading: 11.5, color: c("soil", 85) },
        { after: 0, hyphenate: false },
      ),
      style(
        "label",
        "Label",
        { weight: 600, size: 8, leading: 12, tracking: 60, caps: "all", color: c("leaf") },
        { after: 0, hyphenate: false },
      ),
      style(
        "figure",
        "Large figure",
        {
          family: "Zilla Slab",
          weight: 700,
          size: 50,
          leading: 50,
          tracking: -10,
          color: c("tomato"),
        },
        { after: 0, hyphenate: false },
      ),
      style("cell", "Table text", { size: 9, leading: 13 }, { after: 0, hyphenate: false }),
      style("cellnum", "Table number", {}, { align: "right" }, 0, "cell"),
      style("cellhead", "Table heading", { weight: 600, color: c("straw") }, {}, 0, "cell"),
      style("cellheadnum", "Table heading, right", {}, { align: "right" }, 0, "cellhead"),
      style(
        "step",
        "Step",
        { family: "Zilla Slab", weight: 600, size: 17, leading: 22, color: c("forest") },
        { after: 3, hyphenate: false },
      ),
      style(
        "toc1",
        "Contents 1",
        { family: "Zilla Slab", weight: 600, size: 10.8, leading: 16, color: c("forest") },
        { after: 0, before: 8, hyphenate: false },
      ),
      style(
        "toc2",
        "Contents 2",
        { size: 9, leading: 16 },
        { after: 0, left: 14, hyphenate: false },
      ),
    ],
  );
  const foot = m.on("right");
  foot.line(L, H - 50, WIDE, c("forest"), 0.5);
  foot.text(
    [L, H - 42, 300, 14],
    [p("caption", "Millrace Community Garden   Report on our fourth year")],
  );
  foot.text(
    [R - 80, H - 42, 80, 14],
    [p("caption", CH.pageNumber, { align: "right" }, { weight: 600, size: 8, color: c("forest") })],
    { name: "Page number" },
  );
  m.plain(1);

  /* 1 */
  const cover = m.on(1);
  cover.rect(cover.full(), c("forest"), { back: true, name: "Page color" });
  cover.ellipse([236, 330, 640, 640], c("leaf"), { back: true, name: "Circle" });
  cover.ellipse([310, 404, 492, 492], c("squash"), { back: true, name: "Circle" });
  cover.image([356, 430, 226, 412 + m.doc.setup.bleed], sprig("#21402f", "#5b8c4f"), {
    back: true,
    name: "Sprig",
  });
  cover.text(
    [L, 60, 300, 16],
    [p("label", "Millrace Community Garden", {}, { color: c("squash") })],
  );
  cover.text([L, 96, 480, 230], [p("title", "What forty plots can do")]);
  cover.text(
    [L, 646, 160, 150],
    [
      p(
        "intro",
        "Report on our fourth year, for members, neighbors and everyone who lent us a wheelbarrow",
        {},
        { color: c("straw"), size: 14, leading: 20 },
      ),
    ],
  );

  /* 2 */
  const second = m.on(2);
  second.text([L, 64, WIDE, 16], [p("label", "In short")]);
  second.text([L, 84, WIDE, 50], [p("heading", "A year of saying yes")]);
  second.text(
    [L, 150, WIDE, 104],
    [
      p(
        "intro",
        "We began the year with a leaking shed, a waiting list and more zucchini than any street can eat. We ended it with a greenhouse, a kitchen table that seats thirty, and a shorter list.",
      ),
    ],
  );
  second.text(
    [L, 268, 309, 450],
    [
      ...ps(
        "body",
        `The garden sits on a third of an acre between the old mill race and the bus lane. It was a car park until four years ago. Today it has forty plots, two shared beds, an orchard of nine young trees and one very confident robin.

This was the first year in which every plot was planted by the end of April. It was also the first in which we gave away more food than we kept. Both happened because of one small decision in January: whenever someone asked to help, we said yes first and worked out how afterwards.`,
      ),
      p("subheading", "What changed"),
      ...[
        "Plots are now shared by two households if both agree. Eleven are.",
        "The gate is open every day from eight until dusk, with a volunteer host at weekends.",
        "Surplus goes on the wall by the bus stop at five o’clock. It is usually gone by six.",
      ].map((t) => p("body", t, { list: "bullet", left: 13, first: -13, after: 4 })),
      p("subheading", "What did not"),
      ...ps(
        "body",
        `The path along the north wall still floods after heavy rain. We patched it twice and it won twice. It is the first job on the list for next year, and it now has its own line in the budget.`,
      ),
    ],
  );
  second.rect([389, 268, 150.3, 336], c("straw"), { name: "Box" });
  second.text(
    [404, 470, 121, 120],
    [
      p("figure", "40", { after: 10 }, { size: 60, leading: 60 }),
      p("body", "plots, every one of them planted by April"),
    ],
  );
  const view = second.image([L, 622, WIDE, 138], garden("spring"), {
    name: "The garden in spring",
  });
  view.content.y = -226;
  second.text(
    [404, 284, 121, 180],
    [
      p("label", "Contents"),
      p("toc1", "A year of saying yes\t2"),
      p("toc1", "The harvest\t3"),
      p("toc1", "What we grew\t4"),
      p("toc1", "Where the money went\t5"),
      p("toc1", "What comes next\t6"),
    ].map((q, i) =>
      i ? { ...q, over: { tabs: [{ pos: 121, align: "right" as const, leader: "" }] } } : q,
    ),
    { name: "Contents" },
  );

  /* 3: figures and a chart */
  const third = m.on(3);
  third.text([L, 64, WIDE, 16], [p("label", "In figures")]);
  third.text([L, 84, WIDE, 50], [p("heading", "The harvest")]);
  const facts: [string, string][] = [
    ["1,840 kg", "of fruit and vegetables, weighed on the shed scales"],
    ["212", "people with soil under their nails, up from 145"],
    ["61%", "of everything we picked was given away"],
  ];
  facts.forEach(([n, t], i) => {
    const x = L + i * 167.1;
    third.line(x, 156, 149, c("tomato"), 2);
    third.text([x, 168, 160, 54], [p("figure", n, {}, { size: 40 })]);
    third.text([x, 220, 140, 40], [p("body", t)]);
  });
  third.rect([L, 290, WIDE, 330], c("straw"), { name: "Chart background" });
  third.text(
    [L + 20, 306, 400, 40],
    [
      p("step", "Picked each month, in kilograms"),
      p("caption", "April to November. The dark part was given away."),
    ],
  );
  const months: [string, number, number][] = [
    ["Apr", 46, 12],
    ["May", 98, 40],
    ["Jun", 188, 96],
    ["Jul", 342, 214],
    ["Aug", 438, 290],
    ["Sep", 396, 268],
    ["Oct", 232, 148],
    ["Nov", 100, 54],
  ];
  const floor = 578,
    k = 190 / 450;
  for (const v of [100, 200, 300, 400]) {
    third.line(L + 48, floor - v * k, WIDE - 68, c("forest", 30), 0.5, { name: "Scale" });
    third.text([L + 14, floor - v * k - 6, 26, 12], [p("caption", String(v), { align: "right" })]);
  }
  months.forEach(([name, all, given], i) => {
    const x = L + 58 + i * 51.5;
    third.rect([x, floor - all * k, 34, all * k], c("leaf"), { name: `${name}, all` });
    third.rect([x, floor - given * k, 34, given * k], c("forest"), { name: `${name}, given away` });
    third.text(
      [x - 8, floor - all * k - 15, 50, 12],
      [p("caption", String(all), { align: "center" }, { weight: 600 })],
    );
    third.text([x - 8, floor + 8, 50, 12], [p("caption", name, { align: "center" })]);
  });
  third.line(L + 48, floor, WIDE - 68, c("forest"), 1);
  third.text(
    [L, 640, WIDE, 68],
    [
      ...ps(
        "body",
        `August alone brought in almost a quarter of the year. The long dry spell in June slowed the beans, but the water butts we put in last winter carried the tomatoes through without a single delivery of mains water.

September used to be the month when plots were quietly abandoned. This year the shared suppers kept people coming, and it was our second best month.`,
      ),
    ],
    { columns: 2, gutter: 18 },
  );

  /* 4: table */
  const fourth = m.on(4);
  fourth.text([L, 64, WIDE, 16], [p("label", "Crop by crop")]);
  fourth.text([L, 84, WIDE, 50], [p("heading", "What we grew")]);
  fourth.image([L, 146, WIDE, 176], harvest(), { fit: true, name: "Harvest" });
  fourth.table(
    [L, 344, WIDE, 270],
    [150, 78, 78, 78, 99],
    [
      ["Crop", "Plots", "Picked, kg", "Given, kg", "Against last year"],
      ["Tomatoes", "38", "412", "268", "+ 31%"],
      ["Zucchini and squash", "29", "386", "301", "+ 12%"],
      ["Potatoes", "22", "344", "162", "+ 8%"],
      ["Beans and peas", "33", "171", "88", "− 14%"],
      ["Roots and beets", "26", "198", "104", "+ 22%"],
      ["Leaves and herbs", "40", "143", "79", "+ 19%"],
      ["Apples and pears", "–", "118", "96", "first crop"],
      ["Everything else", "31", "68", "24", "+ 3%"],
      ["Total", "40", "1,840", "1,122", "+ 17%"],
    ],
    ["cell", "cellnum", "cellnum", "cellnum", "cellnum"],
    ["cellhead", "cellheadnum", "cellheadnum", "cellheadnum", "cellheadnum"],
    { headerFill: c("forest"), stripe: c("straw"), border: null, inset: 7, name: "Crops" },
  );
  boldLastRow(m);
  fourth.line(L, 587, WIDE, c("forest"), 1);
  fourth.text(
    [L, 634, WIDE, 68],
    ps(
      "body",
      `The orchard gave its first real crop, most of it pressed on one loud Saturday in October. Beans had a poor year everywhere in town, so we do not blame ourselves, or not much.

Weights come from the book by the shed door. If you ate it on the way to the scales, it is not in here. We estimate that at another forty kilos, mainly raspberries.`,
    ),
    { columns: 2, gutter: 18 },
  );

  /* 5: money */
  const fifth = m.on(5);
  fifth.text([L, 64, WIDE, 16], [p("label", "Accounts")]);
  fifth.text([L, 84, WIDE, 50], [p("heading", "Where the money went")]);
  fifth.text(
    [L, 146, 420, 76],
    [
      p(
        "intro",
        "We run on small amounts, spent carefully. This year 9,480 came in and 9,065 went out. The rest is waiting for that path.",
      ),
    ],
  );
  const spent: [string, number, string][] = [
    ["Greenhouse", 3900, "forest"],
    ["Soil and seed", 1845, "leaf"],
    ["Tools", 1210, "squash"],
    ["Suppers", 1130, "tomato"],
    ["Insurance", 980, "soil"],
  ];
  let x = L;
  for (const [name, n, color] of spent) {
    const w = (WIDE * n) / 9065;
    fifth.rect([x, 250, w, 54], c(color), { name });
    fifth.text(
      [x + 1, 312, w + 6, 26],
      [p("caption", name, {}, { weight: 600 }), p("caption", `${Math.round((n / 9065) * 100)}%`)],
    );
    x += w;
  }
  fifth.table(
    [L, 368, 309, 312],
    [189, 60, 60],
    [
      ["", "This year", "Last year"],
      ["**Money in**", "", ""],
      ["Plot rents", "3,200", "2,960"],
      ["Town growing fund", "4,000", "1,500"],
      ["Supper tickets", "1,460", "–"],
      ["Gifts", "820", "610"],
      ["**Money out**", "", ""],
      ["Greenhouse", "3,900", "–"],
      ["Soil, seed and water", "1,845", "1,720"],
      ["Tools and repairs", "1,210", "1,385"],
      ["Suppers and open days", "1,130", "240"],
      ["Insurance", "980", "940"],
    ],
    ["cell", "cellnum", "cellnum"],
    ["cellhead", "cellheadnum", "cellheadnum"],
    {
      headerFill: c("forest"),
      border: { paint: c("forest", 30), width: 0.5, dash: "solid" },
      inset: 6,
      name: "Accounts",
    },
  );
  fifth.text(
    [389, 368, 150.3, 312],
    [
      p("subheading", "A note on the greenhouse", { before: 0 }),
      ...ps(
        "body",
        `It cost more than anything we have bought before, and it paid for part of itself in its first spring. We raised 1,300 seedlings and sold the spare ones at the gate.

The frame is second hand. Eleven volunteers took it down in one town and put it up in ours, in a single weekend, with only two panes lost.`,
      ),
    ],
  );

  /* 6: next */
  const sixth = m.on(6);
  sixth.rect(sixth.full(), c("straw"), { back: true, name: "Page color" });
  sixth.text([L, 64, WIDE, 16], [p("label", "Next year")]);
  sixth.text([L, 84, WIDE, 50], [p("heading", "What comes next")]);
  const plans: [string, string][] = [
    [
      "Fix the north path, properly",
      "A raised gravel path with a drain beneath it, wide enough for a wheelchair and a wheelbarrow to pass. Work starts in February, before the first sowing.",
    ],
    [
      "Open ten half plots",
      "Small beds near the gate for people who would like to start with an hour a week. The waiting list stands at twenty six, and this should take care of most of it.",
    ],
    [
      "Teach one thing a month",
      "Pruning in January, seed swapping in March, preserving in September. Always free, always followed by soup.",
    ],
    [
      "Plant a hedge",
      "Sixty meters of hawthorn, hazel and dog rose along the bus lane, for the birds, for the noise and for the look of it in May.",
    ],
  ];
  plans.forEach(([head, text], i) => {
    const y = 164 + i * 104;
    sixth.line(L, y, WIDE, c("forest"), 0.75);
    sixth.text([L, y + 14, 70, 54], [p("figure", String(i + 1))]);
    sixth.text([L + 84, y + 14, 360, 84], [p("step", head), p("body", text)]);
  });
  sixth.rect([L, 608, WIDE, 122], c("forest"), { name: "Box" });
  sixth.text(
    [L + 24, 630, 270, 90],
    [
      p("step", "Come and have a look", {}, { color: c("squash"), size: 21, leading: 26 }),
      p(
        "body",
        "The gate is open every day from eight until dusk. Bring gloves if you have them. If you do not, we have a box of odd ones.",
        {},
        { color: c("straw") },
      ),
    ],
  );
  sixth.text(
    [L + 330, 634, 134, 90],
    [
      p("body", "**Millrace Community Garden**", { after: 2 }, { color: c("straw") }),
      p("body", "Between the mill race and the bus lane", { after: 6 }, { color: c("straw") }),
      p("body", "garden@millrace.example", {}, { color: c("straw") }),
    ],
  );
  m.lift(6);
  return m.doc;
};

const boldLastRow = (m: Maker) => {
  const table = m.doc.pages[3].items.find((i) => i.type === "table");
  if (table?.type !== "table") return;
  for (const cell of table.cells[table.cells.length - 1])
    for (const q of m.doc.stories[cell.story].paras)
      q.runs = q.runs.map((r) => ({ ...r, over: { ...r.over, weight: 700 } }));
};

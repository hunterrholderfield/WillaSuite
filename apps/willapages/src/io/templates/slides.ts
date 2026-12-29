import type { Doc } from "../../model/types";
import { CH } from "../../model/types";
import { street } from "./art";
import { c, Maker, p, palette, style } from "./kit";

const W = 960,
  H = 540,
  L = 64;

/** A deck for the screen: a pitch for a small bakery. */
export const slides = (): Doc => {
  const m = new Maker(
    {
      w: W,
      h: H,
      margins: { top: 56, bottom: 56, inside: L, outside: L },
      columns: 12,
      gutter: 16,
      bleed: 0,
      unit: "pt",
    },
    8,
    palette(
      {
        night: ["Night", "#1d2540"],
        road: ["Road", "#141a30"],
        dusk: ["Dusk", "#36427a"],
        brick: ["Brick", "#e2654a"],
        teal: ["Teal", "#1f7a74"],
        lamp: ["Lamplight", "#f6c667"],
        flour: ["Flour", "#fbf6ea"],
      },
      true,
    ),
    [
      style(
        "body",
        "Body",
        { family: "Jost", size: 20, leading: 29, color: c("night") },
        { hyphenate: false, after: 8 },
      ),
      style(
        "title",
        "Title",
        { family: "Jost", weight: 700, size: 64, leading: 66, tracking: -15, color: c("flour") },
        { after: 0 },
        1,
      ),
      style(
        "heading",
        "Slide heading",
        { family: "Jost", weight: 700, size: 42, leading: 47, tracking: -10, color: c("night") },
        { after: 0 },
        1,
      ),
      style(
        "subheading",
        "Point",
        { family: "Jost", weight: 700, size: 23, leading: 29, color: c("night") },
        { after: 4 },
      ),
      style("caption", "Note", { size: 14, leading: 20 }, { after: 0 }),
      style(
        "label",
        "Label",
        { family: "JetBrains Mono", weight: 700, size: 13, leading: 18, color: c("brick") },
        { after: 0 },
      ),
      style(
        "figure",
        "Large number",
        { family: "Jost", weight: 700, size: 88, leading: 92, tracking: -30, color: c("brick") },
        { after: 0 },
      ),
    ],
  );
  const base = m.on("right");
  base.text(
    [L, H - 40, 400, 18],
    [p("label", "The corner bakery", {}, { size: 10.5, color: c("night", 70) })],
  );
  base.text(
    [W - L - 80, H - 40, 80, 18],
    [p("label", CH.pageNumber, { align: "right" }, { size: 10.5 })],
    { name: "Page number" },
  );
  m.plain(1, 4, 8);
  for (const n of [2, 3, 5, 6, 7])
    m.on(n).rect(m.on(n).full(), c("flour"), { back: true, name: "Slide color" });

  const one = m.on(1);
  one.rect(one.full(), c("road"), { back: true, name: "Road" });
  one.image([0, -44, W, H], street(), { back: true, name: "Street" });
  one.text([L, 40, 560, 24], [p("label", "A plan for 14 Market Row", {}, { color: c("lamp") })]);
  one.text([L, 436, 640, 72], [p("title", "A light on the corner", {}, { size: 54, leading: 60 })]);

  const two = m.on(2);
  two.text([L, 52, 300, 20], [p("label", "The idea")]);
  two.text(
    [L, 84, 740, 160],
    [
      p(
        "heading",
        "Every street needs one window that is lit before the others.",
        {},
        { size: 50, leading: 56 },
      ),
    ],
  );
  two.text(
    [L, 330, 520, 130],
    [
      p(
        "body",
        "We want to open a small bakery in the old hardware shop. Forty kinds of bread is a supermarket. We will make six, by hand, every night, and know the names of the people who buy them.",
      ),
    ],
  );
  two.ellipse([700, 300, 330, 330], c("lamp"), { back: true, name: "Circle" });
  two.ellipse([765, 365, 200, 200], c("brick"), { back: true, name: "Circle" });

  const three = m.on(3);
  three.text([L, 52, 300, 20], [p("label", "Why here")]);
  three.text([L, 84, 800, 54], [p("heading", "We counted, for two weeks, in the rain")]);
  const facts: [string, string, string][] = [
    ["1,150", "people pass the door on a weekday", "Most of them between seven and nine"],
    ["0", "places to buy fresh bread within a mile", "The last one closed nine years ago"],
    ["3", "schools, one station, one very long bus stop", "All of them within five minutes"],
  ];
  facts.forEach(([n, a, b], i) => {
    const x = L + i * 288;
    three.line(x, 186, 256, c("night"), 2);
    three.text([x, 200, 270, 100], [p("figure", n)]);
    three.text([x, 308, 236, 130], [p("subheading", a), p("caption", b)]);
  });

  const four = m.on(4);
  four.rect(four.full(), c("teal"), { back: true, name: "Slide color" });
  four.text(
    [L, 100, 780, 300],
    [
      p(
        "title",
        "“If you bake it, I will stop pretending to like the bread at the station.”",
        {},
        { size: 50, leading: 60 },
      ),
    ],
    { valign: "middle" },
  );
  four.text(
    [L, 424, 600, 24],
    [p("body", "One of 212 neighbors who answered our survey", {}, { color: c("lamp") })],
  );

  const five = m.on(5);
  five.text([L, 52, 300, 20], [p("label", "A day")]);
  five.text([L, 84, 800, 54], [p("heading", "Twenty four hours, one oven")]);
  five.line(L, 262, W - L * 2, c("night"), 3);
  const day: [string, string, string, string][] = [
    ["02:00", "Shape", "Yesterday’s dough becomes two hundred loaves.", "dusk"],
    ["04:30", "Bake", "Two hours, five batches, one open window.", "brick"],
    ["07:00", "Open", "Bread, coffee and the morning rush.", "lamp"],
    ["14:00", "Mix", "Dough for tomorrow. It needs the whole night.", "teal"],
    ["18:00", "Share", "What is left goes to the community kitchen.", "dusk"],
  ];
  day.forEach(([time, what, text, color], i) => {
    const x = L + i * 170;
    five.ellipse([x, 250, 24, 24], c(color), {
      name: "Stop",
      stroke: { paint: c("flour"), width: 4, dash: "solid" },
    });
    five.text([x, 212, 120, 22], [p("label", time, {}, { size: 16, leading: 20 })]);
    five.text([x, 296, 150, 150], [p("subheading", what), p("caption", text)]);
  });

  const six = m.on(6);
  six.text([L, 52, 300, 20], [p("label", "The numbers")]);
  six.text(
    [L, 84, 330, 150],
    [p("heading", "Small, and in the black by month ten", {}, { size: 37, leading: 42 })],
  );
  six.text(
    [L, 262, 290, 200],
    [
      p(
        "body",
        "We break even at 310 loaves and 240 coffees a day. The nearest bakery of our size sells about twice that.",
        {},
        { size: 18, leading: 26 },
      ),
    ],
  );
  six.table(
    [430, 92, W - 430 - L, 350],
    [190, 92, 92, 92],
    [
      ["In thousands", "Year 1", "Year 2", "Year 3"],
      ["Bread", "148", "196", "214"],
      ["Coffee and sweets", "91", "134", "152"],
      ["Wages", "− 124", "− 158", "− 171"],
      ["Rent, flour, power", "− 97", "− 109", "− 116"],
      ["**What is left**", "**18**", "**63**", "**79**"],
    ],
    ["cell", "num", "num", "num"],
    ["head", "headnum", "headnum", "headnum"],
    { headerFill: c("night"), stripe: c("lamp", 30), border: null, inset: 12, name: "Plan" },
  );
  m.doc.paraStyles.push(
    style("cell", "Table text", { size: 17, leading: 22 }, { after: 0 }),
    style("num", "Table number", {}, { align: "right" }, 0, "cell"),
    style("head", "Table heading", { weight: 600, color: c("flour") }, {}, 0, "cell"),
    style("headnum", "Table heading, right", {}, { align: "right" }, 0, "head"),
  );

  const seven = m.on(7);
  seven.text([L, 52, 300, 20], [p("label", "What we need")]);
  seven.text([L, 84, 800, 54], [p("heading", "85,000, spent on four things")]);
  const need: [string, number, string, string][] = [
    ["Oven and mixer", 46, "brick", "flour"],
    ["Shop fitting", 21, "teal", "flour"],
    ["Three months of rent", 12, "lamp", "night"],
    ["Flour", 6, "dusk", "flour"],
  ];
  let x = L;
  need.forEach(([name, n, color, on]) => {
    const w = ((W - L * 2) * n) / 85;
    seven.rect([x, 180, w, 130], c(color), { name });
    seven.text(
      [x + 14, 192, w - 14, 44],
      [p("subheading", String(n), {}, { size: 32, leading: 38, color: c(on) })],
    );
    x += w;
  });
  need.forEach(([name, , color], i) => {
    const at = L + i * 210;
    seven.ellipse([at, 346, 14, 14], c(color), { name: "Key" });
    seven.text([at + 22, 340, 180, 26], [p("caption", name, {}, { size: 16, leading: 24 })]);
  });
  seven.text(
    [L, 396, 720, 70],
    [
      p(
        "body",
        "Sixty neighbors have already promised 31,000 between them. They would like to be paid back in bread. We think that is fair.",
      ),
    ],
  );

  const eight = m.on(8);
  eight.rect(eight.full(), c("lamp"), { back: true, name: "Slide color" });
  eight.ellipse([560, 90, 560, 560], c("brick"), { back: true, name: "Circle" });
  eight.text(
    [L, 150, 560, 210],
    [p("title", "Come by. We will put the kettle on.", {}, { color: c("night") })],
  );
  eight.text(
    [L, 400, 400, 64],
    [p("body", "14 Market Row", { after: 0 }), p("body", "hello@cornerbakery.example")],
  );
  m.lift(2, 3, 5, 6, 7);
  return m.doc;
};

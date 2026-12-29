import type { Doc } from "../../model/types";
import { bakeryShelf, loafIcon, wheatSprig } from "./art";
import { c, Maker, p, palette, ps, style } from "./kit";

const MM = 72 / 25.4;
const W = 297 * MM,
  H = 210 * MM;
/** The panel that folds in is a little narrower, so that it lies flat. */
const NARROW = 97 * MM,
  WIDE = 100 * MM,
  PAD = 28;

/** A bakery menu on A4, folded twice into three panels. */
export const brochure = (): Doc => {
  const m = new Maker(
    {
      w: W,
      h: H,
      margins: { top: 34, bottom: 34, inside: PAD, outside: PAD },
      columns: 1,
      gutter: PAD * 2,
    },
    2,
    palette({
      crust: ["Crust", "#6b3f24", [0, 56, 70, 69]],
      butter: ["Butter", "#e9c46a", [10, 23, 67, 0]],
      sage: ["Sage", "#5f7d64", [71, 44, 68, 0]],
      flour: ["Flour", "#fbf6ea", [0, 4, 10, 0]],
      jam: ["Jam", "#a8352c", [0, 86, 74, 37]],
      rye: ["Rye", "#33241c", [0, 0, 0, 100]],
    }),
    [
      style(
        "body",
        "Body",
        { family: "Jost", size: 11.5, leading: 16.5, color: c("rye") },
        { hyphenate: false, after: 6 },
      ),
      style(
        "title",
        "Title",
        {
          family: "Zilla Slab",
          weight: 700,
          size: 50,
          leading: 46,
          tracking: -12,
          color: c("crust"),
        },
        { after: 0 },
        0,
      ),
      style(
        "heading",
        "Menu heading",
        { family: "Zilla Slab", weight: 700, size: 25, leading: 30, color: c("crust") },
        { after: 8, withNext: true },
        1,
      ),
      style(
        "item",
        "Menu item",
        { family: "Zilla Slab", weight: 600, size: 13, leading: 16 },
        {
          after: 0,
          before: 13,
          withNext: true,
          tabs: [{ pos: WIDE - PAD * 2, align: "right", leader: "." }],
        },
      ),
      style(
        "detail",
        "Menu detail",
        { size: 10, leading: 13.5, color: c("rye", 85) },
        { after: 0, right: 40 },
      ),
      style("caption", "Caption", { size: 8.5, leading: 12 }, { after: 0 }),
      style(
        "kicker",
        "Kicker",
        { weight: 600, size: 8.5, leading: 12, tracking: 120, caps: "all", color: c("sage") },
        { after: 6 },
      ),
      style(
        "quote",
        "Large text",
        { family: "Zilla Slab", italic: true, size: 19, leading: 26, color: c("crust") },
        { after: 0 },
      ),
    ],
  );
  const { bleed } = m.doc.setup;

  /* outside: the flap that folds in, the back, the front */
  const out = m.on(1);
  const back = NARROW,
    front = NARROW + WIDE;
  out.rect([-bleed, -bleed, NARROW + bleed, H + bleed * 2], c("sage"), {
    back: true,
    name: "Flap",
  });
  out.rect([back, -bleed, WIDE, H + bleed * 2], c("flour"), { back: true, name: "Back" });
  out.rect([front, -bleed, WIDE + bleed, H + bleed * 2], c("butter"), {
    back: true,
    name: "Front",
  });

  const light = { color: c("flour") };
  out.image([PAD, 44, 40, 106], wheatSprig("#e9c46a"), { name: "Wheat" });
  out.text(
    [PAD, 176, NARROW - PAD * 2, 340],
    [
      p("heading", "Slow on purpose", {}, { color: c("butter") }),
      ...ps(
        "body",
        `Our dough is made the day before you eat it. Flour, water, salt and a jar of starter called Mildred, who is nineteen and has never missed a morning.

It rests all night while we sleep above the shop. At four we come down, light the oven and shape two hundred loaves by hand. No two are the same. We think that is the point.

What is left at closing time goes to the community kitchen on the corner, still soft.`,
      ).map((q) => ({ ...q, runs: q.runs.map((r) => ({ ...r, over: light })) })),
    ],
  );

  out.text(
    [back + PAD, 44, WIDE - PAD * 2, 150],
    [
      p(
        "quote",
        "“I came in for a small loaf and left with a tart, a baguette and somebody’s dog.”",
        { align: "center" },
      ),
      p("caption", "A regular, on a Saturday", { align: "center", before: 8 }),
    ],
  );
  out.image([back + WIDE / 2 - 42, 216, 84, 42], loafIcon("#b8713a", "#fbf6ea"), { name: "Loaf" });
  const middle = { align: "center" as const };
  out.text(
    [back + PAD, 300, WIDE - PAD * 2, 250],
    [
      p("kicker", "Open", middle),
      p("body", "Tuesday to Friday, 7 to 4", { ...middle, after: 0 }),
      p("body", "Saturday, 7 until it is gone", { ...middle, after: 0 }),
      p("body", "Sunday and Monday, asleep", { ...middle, after: 18 }),
      p("kicker", "Find us", middle),
      p("body", "12 Market Row, next to the old pump", { ...middle, after: 0 }),
      p("body", "hello@earlyloaf.example", { ...middle, after: 18 }),
      p(
        "caption",
        "Our kitchen uses wheat, rye, milk, eggs, nuts and sesame. Please ask us about allergies. We like the question.",
        middle,
      ),
    ],
  );

  out.text(
    [front + PAD, 44, WIDE - PAD * 2, 14],
    [p("kicker", "Bakery and coffee", {}, { color: c("crust") })],
  );
  out.text([front + PAD, 66, WIDE - PAD * 2, 100], [p("title", "The Early Loaf")]);
  const shelf = (WIDE + bleed) * (560 / 600);
  out.image([front, H - shelf + bleed, WIDE + bleed, shelf], bakeryShelf(), {
    back: true,
    name: "Shelf",
  });
  out.text(
    [front + PAD, H - 39, WIDE - PAD * 2, 24],
    [
      p(
        "body",
        "Menu for the summer",
        { align: "center", after: 0 },
        { family: "Zilla Slab", weight: 600, size: 15, leading: 20, ...light },
      ),
    ],
  );

  /* inside */
  const inside = m.on(2);
  inside.rect(inside.full(), c("flour"), { back: true, name: "Page color" });
  const list = (x: number, y: number, h: number, head: string, items: [string, string, string][]) =>
    inside.text(
      [x + PAD, y, WIDE - PAD * 2, h],
      [
        p("heading", head),
        ...items.flatMap(([name, price, about]) => [
          p("item", `${name}\t${price}`),
          p("detail", about),
        ]),
      ],
      { name: head },
    );
  list(0, 44, 400, "Bread", [
    ["Everyday sourdough", "4.20", "Wheat and a little rye, dark crust, keeps for four days"],
    ["Seeded rye", "4.80", "Dense and moist, with sunflower and flax"],
    ["Potato and rosemary", "4.60", "Soft inside, with salt on top"],
    ["Baguette", "2.40", "Baked at seven, eleven and three"],
    ["Oat loaf", "3.90", "A gentle one, made for toast"],
    ["Mildred’s round", "9.50", "Two kilos, to share or to show off"],
  ]);
  list(WIDE, 44, 250, "Sweet things", [
    ["Cinnamon knot", "2.80", "Best before you reach the door"],
    ["Plum tart", "3.60", "While the plums last"],
    ["Brown butter cookie", "1.90", "Crisp at the edge only"],
    ["Slice of the day", "3.40", "Ask, or look at the counter"],
  ]);
  list(WIDE * 2, 44, 250, "To drink", [
    ["Filter coffee", "2.20", "One good pot at a time"],
    ["Coffee with milk", "2.90", "Dairy or oat"],
    ["Tea from the tin", "2.00", "Black, green or mint from the yard"],
    ["Cloudy apple juice", "2.60", "Pressed eight miles from here"],
  ]);
  const low = 366;
  inside.rect([WIDE + PAD, low, WIDE * 2 - PAD * 2 + (W - WIDE * 3), H - low - 44], c("butter"), {
    radius: 8,
    name: "Board",
  });
  inside.text(
    [WIDE + PAD + 22, low + 22, 236, 150],
    [
      p("heading", "The breakfast board", { after: 4 }),
      p(
        "body",
        "Three breads, salted butter, two jams from the back shelf, a boiled egg and a pot of coffee. Served until eleven, or until the eggs run out.",
        { after: 6 },
      ),
      p("body", "**9.50** for one, **17** for two", { after: 0 }, { color: c("jam") }),
    ],
  );
  inside.image([WIDE * 2 + PAD + 22, low + 34, 186, 93], loafIcon("#8f5129", "#e9c46a"), {
    name: "Loaf",
  });
  inside.text(
    [PAD, 470, WIDE - PAD * 2, 80],
    [
      p("kicker", "Order ahead", { after: 3 }),
      p(
        "caption",
        "Tell us the day before and we will keep your loaf under the counter with your name on it. We have never sold one by mistake.",
      ),
    ],
  );
  return m.doc;
};

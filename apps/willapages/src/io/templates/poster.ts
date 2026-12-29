import type { Doc } from "../../model/types";
import { posterDog } from "./art";
import { c, Maker, p, palette, style } from "./kit";

const W = 841.89,
  H = 1190.55;

/** An A3 poster for a village dog show. */
export const poster = (): Doc => {
  const m = new Maker(
    {
      w: W,
      h: H,
      margins: { top: 48, bottom: 48, inside: 48, outside: 48 },
      columns: 4,
      gutter: 16,
    },
    1,
    palette({
      red: ["Rosette red", "#d8402c", [10, 86, 87, 0]],
      yellow: ["Yolk", "#f2b632", [6, 31, 87, 0]],
      // Black with some of every ink, for the large shapes. Text uses plain black. With all of the
      // black ink a drawing could not tell the two apart.
      night: ["Rich black", "#1d1a1b", [50, 40, 40, 95]],
      cream: ["Cream", "#f6f0e2", [5, 5, 14, 0]],
    }),
    [
      style(
        "body",
        "Body",
        { family: "Jost", size: 17, leading: 23, color: c("black") },
        { hyphenate: false },
      ),
      style(
        "title",
        "Title",
        {
          family: "Oswald",
          weight: 700,
          size: 188,
          leading: 250,
          tracking: -6,
          caps: "all",
          color: c("cream"),
        },
        { align: "center" },
        1,
      ),
      style("strap", "Strapline", {
        family: "Oswald",
        weight: 600,
        size: 30,
        leading: 36,
        tracking: 60,
        caps: "all",
        color: c("cream"),
      }),
      style("when", "Date", {
        family: "Oswald",
        weight: 700,
        size: 50,
        leading: 56,
        caps: "all",
        color: c("black"),
      }),
      style(
        "heading",
        "Heading",
        { family: "Oswald", weight: 600, size: 22, leading: 28, caps: "all", color: c("red") },
        { after: 4 },
      ),
      style("caption", "Small print", { size: 11.5, leading: 16 }),
    ],
  );
  const b = m.on(1);
  b.rect(b.full(), c("red"), { back: true, name: "Page color" });
  b.ellipse([76, 296, 690, 690], c("yellow"), { back: true, name: "Sun" });
  b.text([48, 44, 480, 40], [p("strap", "The Great Village")]);
  b.text(
    [W - 448, 44, 400, 40],
    [p("strap", "All breeds. No breeds.", { align: "right" }, { color: c("yellow") })],
  );
  b.text([10, 98, W - 20, 260], [p("title", "Dog show")], { name: "Title" });
  b.image([141, 296, 560, 640], posterDog(), { name: "Show dog" });
  b.rect(
    [-m.doc.setup.bleed, 908, W + m.doc.setup.bleed * 2, H - 908 + m.doc.setup.bleed],
    c("cream"),
    { name: "Band" },
  );
  b.text(
    [48, 932, 420, 130],
    [p("when", "Saturday 14 June"), p("when", "from 11 o’clock", {}, { color: c("red") })],
  );
  b.text(
    [48, 1066, 380, 76],
    [
      p(
        "body",
        "On the green behind the church hall. Entry is one coin for people and free for dogs, who will be asked to sign with a paw.",
      ),
    ],
  );
  b.text(
    [480, 938, 314, 204],
    [
      p("heading", "Best in show, and also"),
      ...[
        "Waggiest tail",
        "Most hopeful eyes",
        "Best leap over a small hedge",
        "Dog most like its person",
        "Slowest dog, over one lap",
      ].map((t) => p("body", t, { list: "bullet", bullet: "★", left: 24, first: -24, after: 2 })),
      p("caption", "Tea, cake and shade all day. Rain moves us indoors.", { before: 8 }),
    ],
  );
  return m.doc;
};

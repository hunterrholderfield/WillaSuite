import type { Doc } from "../../model/types";
import { sprig } from "./art";
import { c, Maker, p, palette, style } from "./kit";

const MM = 72 / 25.4;
const W = 85 * MM,
  H = 55 * MM;

/** Both sides of a business card. */
export const card = (): Doc => {
  const m = new Maker(
    {
      w: W,
      h: H,
      margins: { top: 17, bottom: 17, inside: 17, outside: 17 },
      columns: 1,
      gutter: 10,
    },
    2,
    palette({
      moss: ["Moss", "#2f4634", [47, 0, 50, 81]],
      fern: ["Fern", "#7f9f6b", [58, 25, 68, 0]],
      petal: ["Petal", "#f0b9a4", [0, 33, 33, 0]],
      linen: ["Linen", "#f7f2e8", [5, 5, 10, 0]],
    }),
    [
      style(
        "body",
        "Body",
        { family: "Jost", size: 8, leading: 11, color: c("moss") },
        { hyphenate: false },
      ),
      style(
        "title",
        "Name of the studio",
        {
          family: "Fraunces",
          weight: 600,
          size: 25,
          leading: 25,
          tracking: -10,
          color: c("linen"),
        },
        {},
        0,
      ),
      style(
        "heading",
        "Your name",
        { family: "Fraunces", weight: 600, size: 14, leading: 17 },
        {},
        0,
      ),
      style("caption", "Role", {
        weight: 600,
        size: 6.4,
        leading: 10,
        tracking: 110,
        caps: "all",
        color: c("fern"),
      }),
    ],
  );
  const { bleed } = m.doc.setup;
  const front = m.on(1);
  front.rect(front.full(), c("moss"), { back: true, name: "Color" });
  front.ellipse([W - 112, 22, 150, 150], c("petal"), { back: true, name: "Sun" });
  front.image([W - 96, 34, 88, H - 34 + bleed], sprig("#7f9f6b", "#2f4634"), {
    back: true,
    name: "Sprig",
  });
  front.text([17, 17, 130, 90], [p("title", "Quiet Corner Gardens")]);
  front.text(
    [17, H - 28, 110, 12],
    [p("caption", "Design and planting", {}, { color: c("petal") })],
  );

  const back = m.on(2);
  back.rect(back.full(), c("linen"), { back: true, name: "Color" });
  back.rect([-bleed, -bleed, 7 + bleed, H + bleed * 2], c("petal"), { back: true, name: "Edge" });
  back.text(
    [22, 17, 150, 32],
    [p("heading", "Your Name"), p("caption", "Garden designer", {}, { size: 8, tracking: 60 })],
  );
  back.text(
    [22, H - 53, 170, 38],
    [
      p("body", "555 0142"),
      p("body", "hello@quietcorner.example"),
      p("body", "quietcorner.example"),
    ],
  );
  back.text(
    [W - 137, H - 27.6, 120, 12],
    [
      p(
        "body",
        "Small gardens, thought through",
        { align: "right" },
        { family: "Fraunces", italic: true },
      ),
    ],
  );
  return m.doc;
};

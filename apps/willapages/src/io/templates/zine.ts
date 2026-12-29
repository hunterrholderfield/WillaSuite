import type { Asset, Doc } from "../../model/types";
import { CH } from "../../model/types";
import { garden, harvest } from "./art";
import { c, Maker, p, palette, ps, style } from "./kit";

const S = (200 * 72) / 25.4;

/** A small square picture book: one garden, four seasons. */
export const zine = (): Doc => {
  const m = new Maker(
    {
      w: S,
      h: S,
      facing: true,
      margins: { top: 48, bottom: 48, inside: 52, outside: 48 },
      columns: 2,
      gutter: 18,
    },
    12,
    palette({
      ink: ["Ink", "#2d2a2e", [0, 0, 0, 100]],
      blush: ["Blush", "#f7d9cf", [0, 19, 16, 0]],
      sun: ["Sun", "#f4c95d", [6, 22, 72, 0]],
      apricot: ["Apricot", "#f0c49c", [5, 27, 41, 0]],
      rust: ["Rust", "#7a2e2a", [0, 81, 59, 61]],
      frost: ["Frost", "#dfe8ec", [16, 5, 7, 0]],
      teal: ["Teal", "#2f5d62", [56, 0, 20, 68]],
      paperish: ["Warm white", "#fdf9f1", [0, 0, 5, 0]],
    }),
    [
      style(
        "body",
        "Body",
        { family: "Jost", size: 14.5, leading: 22, color: c("ink") },
        { hyphenate: false, after: 11 },
      ),
      style(
        "title",
        "Title",
        { family: "Jost", weight: 700, size: 62, leading: 58, tracking: -20, color: c("teal") },
        { after: 0 },
      ),
      style(
        "heading",
        "Season",
        { family: "Jost", weight: 700, size: 88, leading: 88, tracking: -25, color: c("teal") },
        { after: 0 },
        1,
      ),
      style(
        "hand",
        "Handwriting",
        { family: "Caveat", weight: 700, size: 27, leading: 29, color: c("rust") },
        { after: 0 },
      ),
      style("caption", "Caption", { size: 9, leading: 13 }, { after: 0 }),
    ],
  );
  const { bleed } = m.doc.setup;
  m.on("left").text([48, S - 34, 80, 12], [p("caption", CH.pageNumber, {}, { weight: 600 })], {
    name: "Page number",
  });
  m.on("right").text(
    [S - 128, S - 34, 80, 12],
    [p("caption", CH.pageNumber, { align: "right" }, { weight: 600 })],
    { name: "Page number" },
  );
  m.plain(1, 2, 4, 6, 8, 10, 12);

  const cover = m.on(1);
  cover.rect(cover.full(), c("sun"), { back: true, name: "Page color" });
  cover.image([170, 170, S - 170 + bleed, S - 170 + bleed], garden("summer"), {
    back: true,
    name: "Garden",
  });
  cover.text([48, 40, 480, 126], [p("title", "One small garden")]);
  cover.text([48, 186, 112, 150], [p("hand", "a year of looking out of the same window")]);
  cover.text([48, S - 66, 110, 30], [p("caption", "Pictures and notes, printed at home")]);

  const seasons: { art: Asset; color: string; name: string; note: string; text: string }[] = [
    {
      art: garden("spring"),
      color: "blush",
      name: "Spring",
      note: "tulips: 31. eaten by somebody: 4",
      text: `It starts before you are ready. One morning the soil is only soil, and the next there is a green comma in it.

We moved the bench to where the sun lands at ten. The dog had already worked this out and was sitting there, waiting for the bench.

Nothing you do in April is wasted, but nothing looks like much either. You dig, you water, you go inside with a sore back and a good feeling.`,
    },
    {
      art: garden("summer"),
      color: "sun",
      name: "Summer",
      note: "the tall ones lean toward the shed",
      text: `By July the garden no longer needs us. It has its own plans, and most of them are sunflowers.

We eat outside every night. Tomatoes still warm, bread, salt, a jug of water with something from the hedge in it. Nobody clears the table until the bats are out.

If you stand still at noon you can hear the whole place working.`,
    },
    {
      art: garden("autumn"),
      color: "apricot",
      name: "Autumn",
      note: "fifteen pumpkins. we planted three",
      text: `Everything arrives at once. We give squash to the neighbors, then to their neighbors, then to people waiting for the bus.

The light comes in sideways and makes even the compost look important. The dog lies in the last warm square of grass and moves with it, a yard an hour.

We save seeds in old envelopes and write the names on them, sure that we would remember without.`,
    },
    {
      art: garden("winter"),
      color: "frost",
      name: "Winter",
      note: "robin, wren, robin, robin",
      text: `Now you can see how it is made. The line of the path, the bones of the plum tree, the place where the fence gave up.

There is very little to do, and it is good to do it slowly. Fill the feeder. Knock the snow from the roof of the shed. Stand at the window with both hands around a cup.

Under all that white, the green comma is already waiting for its sentence.`,
    },
  ];
  seasons.forEach(({ art, color, name, note, text }, i) => {
    const left = m.on(2 + i * 2),
      right = m.on(3 + i * 2);
    left.image(left.full(), art, { back: true, name: `${name} picture` });
    right.rect(right.full(), c(color), { back: true, name: "Page color" });
    right.text([48, 34, 470, 96], [p("heading", name)]);
    right.text([52, 172, 390, 290], ps("body", text));
    right.text([270, 470, 248, 62], [p("hand", note, { align: "right" })], { rot: -3 });
  });

  const end = m.on(10);
  end.rect(end.full(), c("teal"), { back: true, name: "Page color" });
  end.text(
    [48, 200, 471, 180],
    [p("title", "Then it all begins again.", {}, { color: c("sun") })],
    { valign: "middle" },
  );

  const list = m.on(11);
  list.rect(list.full(), c("paperish"), { back: true, name: "Page color" });
  list.image([52, 48, 467, 174], harvest(), { fit: true, name: "Harvest" });
  list.text([52, 250, 467, 34], [p("hand", "what came out of nine square meters")]);
  list.text(
    [52, 300, 467, 112],
    [
      "31 tulips, less 4",
      "22 sunflowers, the tallest 2.6 m",
      "A bowl of tomatoes every day",
      "Beets, more than were wanted",
      "15 pumpkins",
      "1 bench, moved six times",
      "3 kinds of bird, then 9",
      "Enough",
    ].map((t) => p("body", t, { after: 4 })),
    { columns: 2, gutter: 18 },
  );

  const back = m.on(12);
  back.rect(back.full(), c("sun"), { back: true, name: "Page color" });
  back.image([S / 2 - 130, 120, 260, 260], garden("winter"), { shape: "ellipse", name: "Garden" });
  back.text(
    [48, S - 92, 300, 50],
    [
      p(
        "caption",
        "Made at the kitchen table in an edition of fifty. If you have found this one on a train, please read it and leave it on another.",
      ),
    ],
  );
  m.lift(3, 5, 7, 9, 11);
  return m.doc;
};

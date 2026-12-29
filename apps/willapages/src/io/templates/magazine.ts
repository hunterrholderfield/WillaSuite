import type { Doc } from "../../model/types";
import { CH } from "../../model/types";
import { brownDog, eveningHill, eveningTrain, longPath, rainWalk, restingDog } from "./art";
import { c, Maker, p, palette, ps, style } from "./kit";

const W = 595.28,
  H = 779.53;

/** An eight page magazine about walking with dogs. */
export const magazine = (): Doc => {
  const m = new Maker(
    {
      w: W,
      h: H,
      facing: true,
      margins: { top: 56, bottom: 62, inside: 54, outside: 42 },
      columns: 3,
      gutter: 16,
      baseline: { start: 56, step: 14 },
    },
    8,
    palette({
      pine: ["Pine", "#1f4d46", [63, 0, 38, 74]],
      clay: ["Clay", "#b8512f", [31, 78, 90, 0]],
      sun: ["Sun", "#f2c14e", [5, 26, 77, 0]],
      cream: ["Cream", "#fbf5e6", [0, 4, 12, 0]],
      mist: ["Mist", "#bcd6d3", [31, 7, 18, 0]],
      bark: ["Bark", "#33282a", [0, 0, 0, 100]],
    }),
    [
      style(
        "body",
        "Body",
        { family: "Source Serif 4", size: 9.8, leading: 14, color: c("bark") },
        { align: "left", first: 12, grid: true },
      ),
      style("opening", "Opening", {}, { first: 0, dropLines: 4 }),
      style("flush", "Body, no indent", {}, { first: 0 }),
      style(
        "title",
        "Headline",
        { family: "Fraunces", weight: 700, size: 58, leading: 56, tracking: -18, color: c("pine") },
        { first: 0, hyphenate: false, grid: false },
        1,
      ),
      style("quiet", "Headline, not in contents", {}, {}, 0, "title"),
      style(
        "heading",
        "Crosshead",
        { family: "Fraunces", weight: 600, size: 13, leading: 14, color: c("clay") },
        { first: 0, before: 14, hyphenate: false, withNext: true },
        2,
      ),
      style(
        "subheading",
        "Box heading",
        { family: "Fraunces", weight: 600, size: 22, leading: 26, color: c("pine") },
        { first: 0, after: 8, grid: false, hyphenate: false },
        0,
      ),
      style(
        "caption",
        "Caption",
        { family: "Inter", size: 7.5, leading: 11 },
        { first: 0, hyphenate: false, grid: false },
      ),
      style(
        "kicker",
        "Kicker",
        {
          family: "Inter",
          weight: 600,
          size: 8,
          leading: 12,
          tracking: 120,
          caps: "all",
          color: c("clay"),
        },
        { first: 0, hyphenate: false, grid: false },
      ),
      style(
        "standfirst",
        "Standfirst",
        { family: "Fraunces", italic: true, size: 17, leading: 23, color: c("bark") },
        { first: 0, hyphenate: false, grid: false },
      ),
      style(
        "quote",
        "Pull quote",
        { family: "Fraunces", weight: 600, size: 19, leading: 24, color: c("clay") },
        { first: 0, hyphenate: false, grid: false },
      ),
      style(
        "notes",
        "Box text",
        { family: "Inter", size: 9, leading: 14 },
        { first: 0, hyphenate: false, grid: false, after: 5 },
      ),
      style(
        "nameplate",
        "Nameplate",
        {
          family: "Fraunces",
          weight: 700,
          size: 146,
          leading: 150,
          tracking: -40,
          color: c("pine"),
        },
        { first: 0, align: "center", hyphenate: false, grid: false },
      ),
      style(
        "coverline",
        "Cover line",
        { family: "Fraunces", weight: 700, size: 34, leading: 36, color: c("cream") },
        { first: 0, hyphenate: false, grid: false },
      ),
      style(
        "covernote",
        "Cover note",
        { family: "Inter", size: 9.5, leading: 14, color: c("cream") },
        { first: 0, hyphenate: false, grid: false },
      ),
      style(
        "folio",
        "Page number",
        { family: "Inter", size: 7.5, leading: 10, color: c("bark", 80) },
        { first: 0, hyphenate: false, grid: false },
      ),
      style(
        "toc1",
        "Contents 1",
        { family: "Fraunces", weight: 600, size: 25, leading: 30, color: c("pine") },
        {
          first: 0,
          before: 20,
          hyphenate: false,
          grid: false,
          tabs: [{ pos: 499.2, align: "right", leader: "" }],
        },
      ),
      style(
        "toc2",
        "Contents 2",
        { family: "Source Serif 4", size: 12.5, leading: 20 },
        {
          first: 0,
          before: 0,
          hyphenate: false,
          grid: false,
          tabs: [{ pos: 499.2, align: "right", leader: "" }],
        },
      ),
    ],
  );

  const number = { weight: 600, size: 8, color: c("clay") } as const;
  const left = m.on("left"),
    right = m.on("right");
  left.text(
    [42, H - 38, 240, 12],
    [
      {
        ...p("folio", CH.pageNumber, {}, number),
        runs: [...p("folio", CH.pageNumber, {}, number).runs, ...p("folio", "   Ramble").runs],
      },
    ],
    { name: "Page number" },
  );
  right.text(
    [W - 282, H - 38, 240, 12],
    [
      {
        ...p("folio", "", { align: "right" }),
        runs: [
          ...p("folio", "Autumn issue   ").runs,
          ...p("folio", CH.pageNumber, {}, number).runs,
        ],
      },
    ],
    { name: "Page number" },
  );
  m.plain(1, 4, 8);

  /* 1: cover */
  const cover = m.on(1);
  cover.image(cover.full(), eveningHill(), { back: true, name: "Cover picture" });
  cover.text(
    [42, 34, 340, 14],
    [p("kicker", "For dogs and the people they take out", {}, { color: c("pine") })],
  );
  cover.text(
    [W - 242, 34, 200, 14],
    [p("kicker", "Autumn issue", { align: "right" }, { color: c("pine") })],
  );
  cover.text([10, 58, W - 20, 160], [p("nameplate", "Ramble")], { name: "Nameplate" });
  cover.text([42, 640, 310, 44], [p("coverline", "The long way home")]);
  cover.text(
    [42, 686, 250, 32],
    [p("covernote", "One path, two dogs and the case for never taking the shortcut")],
  );
  cover.line(332, 644, 100, c("sun"), 1.5, { rot: 90, name: "Divider" }).x = 306;
  cover.text(
    [374, 646, 190, 106],
    [
      p("covernote", "**Bake**  Oat biscuits for the road", { after: 9 }),
      p("covernote", "**Pack**  Six things for a wet coat pocket", { after: 9 }),
      p("covernote", "**Rest**  In praise of the sit-down"),
    ],
  );

  /* 2: letter */
  const letter = m.on(2);
  letter.rect(letter.full(), c("cream"), { back: true, name: "Page color" });
  letter.text([42, 56, 499, 14], [p("kicker", "Welcome")]);
  letter.text([42, 78, 420, 120], [p("title", "Hello from the front step")]);
  letter.text(
    [215.4, 224, 325.9, 266],
    [
      ...ps(
        "opening",
        `There is a moment, just before any walk, when the whole house holds still. The boots are on. The lead is off its hook. Somebody has said the word, or only thought it too loudly, and a dog is sitting on the mat with the expression of a guest who has been promised cake.`,
      ),
      ...ps(
        "body",
        `This issue is about what happens after that. Not the big trips with maps and flasks, though we like those too, but the daily loop: around the pond, past the bakery, home by the allotments. We asked what would change if we walked it slowly, and let somebody else choose the turns.

The answer, it turns out, is nearly everything. We found a lane we had driven past for eleven years. We met a goat. We learned that a good sniff takes as long as it takes, and that nothing at home was as urgent as it had seemed at the gate.

So take this magazine as an invitation. Read it on the step with your boots already on. Then go out, turn left where you always turn right, and see who is waiting there.`,
      ),
      p("flush", "*The editors, and Biscuit*", { before: 14 }),
    ],
    { columns: 2, gutter: 16 },
  );
  letter.text(
    [42, 226, 150, 240],
    [
      p("kicker", "Ramble"),
      p(
        "caption",
        "A magazine for dogs and the people they take out. Made four times a year, mostly between walks.",
        { after: 10, before: 4 },
      ),
      p("kicker", "Write to us"),
      p("caption", "hello@ramble.example", { after: 10, before: 4 }),
      p("kicker", "On the cover"),
      p(
        "caption",
        "Biscuit, aged six, watching the sun go down over Tanner’s Hill and pretending not to hear us.",
        { before: 4 },
      ),
    ],
  );
  const resting = letter.image([42, 504, 499.3, 214], restingDog(), { radius: 6, name: "Resting" });
  resting.content.y = -66;

  /* 3: contents */
  const contents = m.on(3);
  contents.text([54, 56, 499, 14], [p("kicker", "In this issue")]);
  contents.text([54, 78, 499, 62], [p("quiet", "Contents")]);
  contents.line(54, 158, 499.3, c("pine"), 1.5);
  contents.text(
    [54, 176, 499.3, 300],
    [
      p("toc1", "Hello from the front step\t2"),
      p("toc1", "The long way home\t5"),
      p("toc2", "Leave before the kettle boils\t5"),
      p("toc2", "Follow the better nose\t5"),
      p("toc2", "Weather is only weather\t6"),
      p("toc1", "Biscuits for the road\t8"),
    ],
    { name: "Contents" },
  );
  contents.rect([54, 500, 499.3, 217], c("mist"), { radius: 6, name: "Box" });
  contents.image([350, 520, 190, 178], brownDog(), { fit: true, name: "Biscuit" });
  contents.text(
    [76, 522, 262, 180],
    [
      p("kicker", "The small print of dogs", { after: 8 }),
      p(
        "standfirst",
        "A nose holds some three hundred million scent receptors. Yours has about six million, and spends most of its time indoors.",
        { after: 8 },
      ),
      p(
        "caption",
        "So when the lead goes tight at a lamp post, be patient. Someone is reading the morning paper.",
      ),
    ],
  );

  /* 4 and 5: the feature opens */
  const opener = m.on(4);
  opener.image(opener.full(), longPath(), { back: true, name: "Opening picture" });
  opener.text([42, 56, 260, 14], [p("kicker", "Feature", {}, { color: c("pine") })]);

  const start = m.on(5);
  start.text([54, 56, 499, 14], [p("kicker", "Walking")]);
  start.text([54, 76, 499, 146], [p("title", "The long way home", {}, { size: 66, leading: 62 })]);
  start.text(
    [54, 240, 400, 74],
    [
      p(
        "standfirst",
        "For one month we let two dogs choose every turning. We were late for everything, and we would do it again tomorrow.",
      ),
    ],
  );
  start.text([54, 326, 400, 12], [p("caption", "Words and pictures by the Ramble kitchen table")]);
  start.line(54, 350, 499.3, c("pine"), 0.75);
  const one = start.text([54, 366, 499.3, 351], [], { columns: 3, gutter: 16, name: "Story 1" });

  /* 6 and 7: the story goes on */
  const middle = m.on(6);
  middle.image(
    [-m.doc.setup.bleed, -m.doc.setup.bleed, W + m.doc.setup.bleed, 256],
    eveningTrain(),
    { back: true, name: "Evening train" },
  );
  middle.text(
    [42, 256, 400, 12],
    [p("caption", "The two minutes past seven, seen from the best seat in town.")],
  );
  const two = middle.text([42, 280, 499.3, 434], [], { columns: 3, gutter: 16, name: "Story 2" });
  const quote = middle.text(
    [129.2, 476, 325, 100],
    [
      p("quote", "“A dog has never once asked how far it is. Only whether we are still going.”", {
        align: "center",
      }),
    ],
    {
      valign: "middle",
      name: "Pull quote",
      wrap: { mode: "box", offset: { t: 14, r: 14, b: 8, l: 14 } },
    },
  );
  middle.line(quote.x + 112.5, quote.y, 100, c("sun"), 3);
  middle.line(quote.x + 112.5, quote.y + quote.h, 100, c("sun"), 3);

  const last = m.on(7);
  last.image([0, -m.doc.setup.bleed, W + m.doc.setup.bleed, 398], rainWalk(), {
    back: true,
    name: "Rain",
  });
  last.text(
    [54, 398, 330, 12],
    [p("caption", "Day nineteen. It had been about to clear up since breakfast.")],
  );
  const three = last.text([54, 424, 326.8, 140], [], { columns: 2, gutter: 16, name: "Story 3" });
  last.rect([396.9, 424, 156.4, 293], c("cream"), { radius: 6, name: "Box" });
  last.text(
    [411, 438, 130, 272],
    [
      p("subheading", "The wet coat pocket"),
      p("notes", "Six things we were always glad to have."),
      ...[
        "A **second lead**, thin and light, for the friend you meet without one",
        "An **old towel**, cut in half",
        "**Biscuits** for the dog",
        "**Biscuits** for you",
        "A **pencil**, because pens sulk in the cold",
        "A small **paper bag**, for whatever the hedge is giving away",
      ].map((t) => p("notes", t, { list: "number", left: 15, first: -15 })),
    ],
  );
  const month: [string, string][] = [
    ["31", "days, nine of them wet"],
    ["94", "miles, most of them sideways"],
    ["0", "shortcuts"],
  ];
  month.forEach(([n, what], i) => {
    const x = 54 + i * 114.3;
    last.line(x, 600, 98.3, c("pine"), 1.5);
    last.text([x, 608, 98.3, 60], [p("quiet", n)]);
    last.text([x, 672, 98.3, 30], [p("caption", what)]);
  });
  m.thread(one, two, three);
  m.doc.stories[one.story].paras = [
    ...ps(
      "opening",
      `The rule was simple. At every corner we would stop, stand still and wait. Whichever way the dogs leaned, we would go. No tugging, no checking the time, no quiet word about the shops closing at five.`,
    ),
    ...ps(
      "body",
      `There were two of them. Biscuit, who is brown and thinks carefully, and Pepper, who is white and does not. Between them they have eight legs, one good ear for rain and no sense of an appointment.

On the first day it took us fifty minutes to reach the end of our own road. By our usual clock that is a walk of four. We passed the same green gate three times. The neighbors began to wave in a worried sort of way.`,
    ),
    p("heading", "Leave before the kettle boils"),
    ...ps(
      "flush",
      `The first thing we learned was to go early. At six the street belongs to milk crates and blackbirds, and nobody is there to see you standing in front of a hedge for the length of a pop song.`,
    ),
    ...ps(
      "body",
      `Early also means empty handed. You have not yet read anything, answered anything or promised anything. A dog arrives at every morning like this. It took us about a week to catch up.

By the second Sunday we had stopped bringing a phone. By the third we had stopped missing it. We carried a paper notebook instead and wrote down only what the dogs found: one glove, a very flat frog, the exact place where the bakery puts its warm air.`,
    ),
    p("heading", "Follow the better nose"),
    ...ps(
      "flush",
      `People walk to get somewhere. Dogs walk to find something out. Once we saw the difference, the whole town rearranged itself.`,
    ),
    ...ps(
      "body",
      `The wide avenue with the good trees turned out to be dull. The alley behind the hardware shop was a library. Pepper could spend ten minutes on a single drainpipe and come away looking thoughtful.

So we began to draw a map. Not of streets, but of interest. Dark patches for places where the leads went tight, pale ones for places the dogs trotted through without a glance. When we laid it over the real map, almost nothing matched. The two best spots in town had no names at all.

One was a strip of long grass behind the bus depot. The other was a bench. We had walked past that bench for years. It looks out over the railway line, which does not sound like much, until the evening train comes through with all its windows lit and two dogs sit down beside you, unasked, to watch it go by.

We went back eleven times. On the fourth evening a woman with a gray terrier was already there. She moved over. Nobody said anything until the train had passed, and then she told us that it runs two minutes late on Thursdays, and that the terrier knows.

This is the other thing about being led. You meet the people who are also being led. In a month we learned the names of nineteen dogs and, after some delay, six of their owners. We were given plums. We were asked to hold a ladder. We found out who plays the trombone.

The baker, who had sold us the same loaf every Saturday since we moved here, turned out to have a greyhound called Miss Lemon and strong opinions about ponds. We had known him for nine years. It took eleven days of standing about with a dog to find out that he was funny.

There were bad days as well. On the twelfth, Pepper led us into a building site and sat down in wet cement, where as far as we know the evidence still is. On the fifteenth nobody would leave the front step at all. We stayed there until lunch. It was, we agreed afterwards, one of the better walks.

What changed most was the size of things. A town that used to be six streets and a supermarket became enormous. There was not time in a month to finish the canal side alone. We would come home having gone half a mile and be tired in the way you are after a museum.`,
    ),
    p("heading", "Weather is only weather"),
    ...ps(
      "flush",
      `Then it rained for nine days. We had expected this to be the end of it. The dogs did not seem to know that it was meant to be.`,
    ),
    ...ps(
      "body",
      `Wet grass, it turns out, is an entirely new edition. Every scent is printed again, darker. Biscuit walked with her nose an inch from the ground and her tail straight up, like somebody reading in the bath.

We got soaked, and then we got used to it. There is a point, around the second mile, when you cannot get any wetter and the whole matter is closed. After that the rain is only a sound.

People at windows looked at us kindly. One man came out with an umbrella, walked beside us to the corner without a word, and went home again. We think about him often.

On the last evening we came to our own corner. Left is home, two minutes away. Right is the pond, the depot, the bench, and home in an hour and a half. We stopped, stood still and waited.

They leaned right. So did we.`,
    ),
  ];

  /* 8: recipe */
  const back = m.on(8);
  back.rect(back.full(), c("sun"), { back: true, name: "Page color" });
  back.text([42, 56, 300, 14], [p("kicker", "Bake", {}, { color: c("pine") })]);
  back.text([42, 78, 420, 124], [p("title", "Biscuits for the road")]);
  back.text(
    [42, 216, 330, 72],
    [
      p(
        "standfirst",
        "Crisp, plain and good for a week in a tin. Made for dogs, though we have caught people eating them.",
      ),
    ],
  );
  back.rect([42, 308, 499.3, 252], c("cream"), { radius: 6, name: "Card" });
  back.text(
    [62, 328, 140, 226],
    [
      p("kicker", "You need", { after: 8 }),
      ...[
        "200 g rolled oats",
        "120 g whole wheat flour",
        "1 ripe banana",
        "1 egg",
        "2 tablespoons plain peanut butter, without salt or xylitol",
        "A splash of water",
      ].map((t) => p("notes", t)),
    ],
  );
  back.text(
    [226, 328, 295, 226],
    [
      p("kicker", "What to do", { after: 8 }),
      ...[
        "Heat the oven to 175 °C, or 350 °F. Line a tray with baking paper.",
        "Mash the banana in a wide bowl. Beat in the egg and the peanut butter until it is smooth.",
        "Stir in the oats and flour. Add water a little at a time, until the dough holds together but does not stick.",
        "Roll it out as thick as a pencil. Cut it into small squares, about the size of a stamp.",
        "Bake for 25 minutes, turn the oven off and leave them inside until they are cold. This is what makes them snap.",
      ].map((t) => p("notes", t, { list: "number", left: 16, first: -16 })),
    ],
  );
  back.image([372, 580, 190, 165], brownDog(), { fit: true, name: "Biscuit" });
  back.text(
    [42, 626, 280, 60],
    [p("quote", "Next issue: winter, and who gets the warm chair", {}, { color: c("pine") })],
  );
  back.text(
    [42, 716, 280, 24],
    [
      p(
        "caption",
        "Ramble. Printed on paper that likes to be folded into a coat pocket. ramble.example",
      ),
    ],
  );
  return m.doc;
};

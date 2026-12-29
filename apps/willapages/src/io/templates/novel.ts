import type { Doc } from "../../model/types";
import { CH } from "../../model/types";
import { c, Maker, p, palette, ps, style } from "./kit";

const MM = 72 / 25.4;
const W = 129 * MM,
  H = 198 * MM;
const IN = 52,
  OUT = 44,
  TOP = 66,
  LINE = 15,
  LINES = 29,
  WIDE = W - IN - OUT;

/** The inside of a novel, with title pages and two chapters. */
export const novel = (): Doc => {
  const m = new Maker(
    {
      w: W,
      h: H,
      facing: true,
      margins: { top: TOP, bottom: H - TOP - LINE * LINES, inside: IN, outside: OUT },
      columns: 1,
      gutter: 12,
      baseline: { start: TOP, step: LINE },
    },
    10,
    palette({ ink: ["Ink", "#1c1a19", [0, 0, 0, 100]] }),
    [
      style(
        "body",
        "Body",
        { family: "Source Serif 4", size: 10.6, leading: LINE, color: c("ink") },
        { align: "justify", first: 15, grid: true },
      ),
      style("opening", "First paragraph", {}, { first: 0 }),
      style(
        "title",
        "Title",
        { family: "Fraunces", weight: 400, size: 36, leading: 42 },
        { align: "center", first: 0, hyphenate: false, grid: false },
      ),
      style(
        "heading",
        "Chapter",
        { family: "Fraunces", weight: 400, size: 25, leading: 30 },
        { align: "center", first: 0, after: 42, hyphenate: false, grid: false, withNext: true },
        1,
      ),
      style(
        "number",
        "Chapter number",
        { family: "Fraunces", italic: true, size: 13, leading: 30 },
        { align: "center", first: 0, hyphenate: false, grid: false, withNext: true },
      ),
      style("break", "Scene break", {}, { align: "center", first: 0 }),
      style("center", "Centered", {}, { align: "center", first: 0, hyphenate: false, grid: false }),
      style(
        "caption",
        "Small print",
        { size: 8, leading: 12 },
        { align: "left", first: 0, hyphenate: false, grid: false },
      ),
      style(
        "running",
        "Running head",
        { size: 8.5, leading: 12, tracking: 60, caps: "small" },
        { align: "center", first: 0, hyphenate: false, grid: false },
      ),
      style(
        "folio",
        "Page number",
        { size: 9.5, leading: 12 },
        { align: "center", first: 0, hyphenate: false, grid: false },
      ),
    ],
  );
  const book = "The Ferryman’s Winter";
  m.on("left").text([OUT, 38, WIDE, 14], [p("running", "The Willow Press Reader")], {
    name: "Running head",
  });
  m.on("right").text([IN, 38, WIDE, 14], [p("running", book)], { name: "Running head" });
  m.on("left").text([OUT, H - 42, WIDE, 14], [p("folio", CH.pageNumber)], { name: "Page number" });
  m.on("right").text([IN, H - 42, WIDE, 14], [p("folio", CH.pageNumber)], { name: "Page number" });
  // Chapters open without a running head.
  const opening = {
    ...m.doc.bases[0],
    id: `${m.doc.bases[0].id}o`,
    name: "Chapter opening",
    left: [],
    right: [],
  };
  m.doc.bases[0].name = "Text pages";
  m.doc.bases.push(opening);
  m.plain(1, 2, 3, 4);

  m.on(1).text(
    [IN, 170, WIDE, 40],
    [p("center", book, {}, { italic: true, size: 14, leading: 18 })],
  );
  m.on(3).text([IN, 128, WIDE, 130], [p("title", "The Ferryman’s Winter")]);
  m.on(3).text([IN, 232, WIDE, 24], [p("center", "a novel", {}, { italic: true, size: 12 })]);
  m.on(3).line(IN + WIDE / 2 - 18, 282, 36, c("ink"), 0.75);
  m.on(3).text([IN, H - 96, WIDE, 20], [p("center", "The Willow Press", {}, { size: 9.5 })]);
  m.on(4).text(
    [OUT, H - 200, 210, 140],
    [
      p(
        "caption",
        "This is a work of fiction. The river, the ferry and everybody who waits for it are invented, apart from the weather.",
        { after: 8 },
      ),
      p("caption", "Set in Source Serif and Fraunces.", { after: 8 }),
      p("caption", "First edition"),
    ],
    { valign: "bottom" },
  );

  const page = (n: number) =>
    m.on(n).text([n % 2 ? IN : OUT, TOP, WIDE, LINE * LINES], [], { name: `Text ${n}` });
  const chapter = (
    first: number,
    last: number,
    number: string,
    name: string,
    lead: string,
    rest: string,
  ) => {
    const head = m.on(first);
    m.doc.pages[first - 1].base = opening.id;
    head.text(
      [first % 2 ? IN : OUT, 96, WIDE, 66],
      [p("number", number), p("heading", name, { after: 0 })],
      { name: "Chapter" },
    );
    const start = head.text([first % 2 ? IN : OUT, TOP + LINE * 7, WIDE, LINE * (LINES - 7)], [], {
      name: `Text ${first}`,
    });
    const more = Array.from({ length: last - first }, (_, i) => page(first + 1 + i));
    m.thread(start, ...more);
    m.doc.stories[start.story].paras = [
      ...ps("opening", lead).map((q) => ({ ...q, over: { dropLines: 3 } })),
      ...ps("body", rest).map((q) => (q.runs[0].text === "* * *" ? { ...q, style: "break" } : q)),
    ];
  };
  chapter(
    5,
    7,
    "One",
    "The Bell on the Far Side",
    `Nobody rang for the ferry after the first of November. That was not a rule. It was only something everyone in Hallow’s Reach had agreed on without discussing it, the way they agreed that the baker was allowed to be rude and that the church clock was right.`,
    `So when the bell on the far bank sounded, at twenty to six on a morning so cold that the ropes had gone stiff as broom handles, Tobin Marsh put down his tea and looked at the dog.

The dog looked at the door.

“No,” said Tobin.

The bell rang again. It had a cracked, flat voice, like a pan dropped in another room. His father had hung it there forty years ago and had always meant to buy a better one.

“It’s the wind,” Tobin told the dog, whose name was Purser, and who had never in his life confused the wind with a customer. Purser got up, stretched first the front half and then the back, and went to stand beside the boots.

There are people who can leave a bell unanswered. Tobin had met some of them. They slept well, and their boats were always freshly painted. He pulled on the boots.

Outside, the river was the color of slate and moving faster than he liked. Mist lay on it in long torn strips. He could see the lamp at the end of his own jetty, and past that nothing at all, only a paler kind of dark where the other side ought to be.

He cleared the ice from the bow with the flat of a shovel. Purser stepped aboard without being asked and took up his place in front, chin on the rail, one ear forward and one ear back. It was how he had crossed the river every day for nine years. It was, Tobin sometimes thought, how anyone should cross anything.

“One trip,” he said. “Then breakfast.”

* * *

It takes eleven minutes to cross at Hallow’s Reach in summer. In winter, with the current shouldering at the hull and the oars growing skins of ice, it takes as long as it takes. Tobin rowed with his back to the far bank and watched his own lamp grow small. He had always disliked this about rowing. You saw so clearly what you were leaving, and had to trust a dog about the rest.

Halfway over, the bell stopped.

He rested the oars. The boat began at once to slide downstream, politely, as though it hoped he would not notice. In the quiet he could hear water, and his own breath, and a sound from Purser that he had not heard before. It was not a growl. It was lower than that, and a good deal more interested.

“What is it?”

Purser’s tail moved once, left to right, like a man turning a page.

Then the mist drew back a little, as it does at that hour, and Tobin looked over his shoulder and saw the landing. The bell hung straight and still from its post. Beneath it stood a wooden chest, bound in green rope, with snow already gathering on its lid.

There was nobody there. There was not one footprint on the whole white bank.

* * *

He told it later as if he had been calm. He had not been calm. He had stood on the landing for a full minute with the rope in his hand, tying the same knot over and over, while Purser walked once around the chest and sat down beside it with the air of someone who has reached his stop.

It was not large. A child could have sat on it, two if they were friends. The wood was dark and had been oiled by someone who cared about such things, and on the lid, burned into the grain in small, even letters, was a name.

It took him a while to read, because the light was poor, and then a while longer, because it was his.`,
  );
  chapter(
    8,
    10,
    "Two",
    "What the Baker Said",
    `By eight o’clock the chest was on the kitchen table and half the village was in the kitchen. Tobin had told one person. In Hallow’s Reach that was generally enough.`,
    `“Don’t open it,” said the schoolteacher.

“Open it,” said her brother.

“It’ll be a debt,” said the baker, who had come straight from the ovens with flour to his elbows and stood warming his back at a stove that was not his. “Nobody sends good news in a box that heavy. Good news comes in an envelope.”

Tobin poured tea into every cup he owned, and then into two jars. He had lived alone in this house for six years, and in that time had not had to count the chairs. There were four. The baker had the best one.

“There were no tracks,” he said, for the third time.

“Then it came by water.”

“It was dry.”

They all looked at the chest. It sat in the middle of the table among the cups, giving nothing away. The green rope had begun to thaw, and a thin line of water ran from it to the table’s edge and fell, drop by drop, onto Purser, who lay underneath and did not appear to mind.

“That’s ferry rope,” said a voice at the door.

It was old Mrs. Penhallow, who had not left her house since the harvest supper and was not expected to. She had two coats on and a walking stick in each hand. The room made space for her the way water makes space for a stone. She came up to the table, bent until her nose was almost on the knot, and stayed there for some time.

“Your father’s knot, too,” she said. “He never could do it the right way round.”

Nobody spoke. The clock on the wall, which had stopped the winter before last, went on saying ten past four.

“My father,” said Tobin carefully, “has been dead for eleven years.”

“Yes,” said Mrs. Penhallow. “I was at the funeral. It was a very good ham.” She straightened up, one stick at a time, and looked around for a chair, and the baker discovered that he had been about to leave. “So I should think he’d want you to get on with it. Wouldn’t you?”

Tobin looked at the schoolteacher, and at her brother, and at the baker, who was not leaving after all. Last he looked under the table. Purser had lifted his head. One ear was forward and one ear was back.

He reached for the knot.

It should not have come undone so easily. Forty years of wet mornings had taught him that rope holds on, and that cold rope holds on hardest of all. But this one slid apart at a touch, loop after loop, as if somebody had only just let go of the other end.

Inside, on a folded blanket that smelled of tar and oranges, lay a brass bell. It was new. It had never been hung. Along the rim, in the same small, even letters as his own name, ran a single line, and he had to turn the thing slowly around in both hands to read it.

*For the far side,* it said. *I always meant to.*

Across the river, thin and flat and cracked, the old bell began to ring.`,
  );
  return m.doc;
};

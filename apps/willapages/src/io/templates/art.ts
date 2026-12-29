/** Original illustrations for the starter documents, drawn as SVG from simple shapes. */
import { newId } from "../../model/doc";
import type { Asset } from "../../model/types";

export const picture = (name: string, w: number, h: number, body: string): Asset => ({
  id: newId("a"),
  name,
  mime: "image/svg+xml",
  data: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`,
  )}`,
  w,
  h,
});

const at = (x: number, y: number, s: number, body: string, flip = false) =>
  `<g transform="translate(${x} ${y}) scale(${flip ? -s : s} ${s})">${body}</g>`;
const rect = (x: number, y: number, w: number, h: number, fill: string, rx = 0) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`;
const circle = (x: number, y: number, r: number, fill: string) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const shape = (d: string, fill: string) => `<path d="${d}" fill="${fill}"/>`;
const stroke = (d: string, color: string, width: number) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

/** The same "random" numbers each time, so that a template always looks the same. */
const random = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};

/* ---------- dogs ---------- */

interface Coat {
  coat: string;
  dark: string;
  light: string;
  collar: string;
}
/** Sits facing right. Feet at y 0, about 150 wide and 235 tall, centered on x 0. */
const sitting = ({ coat, dark, light, collar }: Coat) =>
  [
    stroke("M-52 -14C-92 -10 -104 -40 -92 -70", coat, 17),
    shape(
      "M-66 0C-76 -54 -46 -92 -14 -128C-2 -142 6 -152 10 -166L58 -150C60 -110 52 -60 50 0Z",
      coat,
    ),
    shape("M58 -150C64 -112 54 -84 36 -62C34 -96 34 -124 40 -148Z", light),
    shape("M-66 0C-74 -44 -44 -66 -18 -54C6 -42 8 -14 2 0Z", dark),
    shape("M-28 0C-28 -12 -14 -15 6 -14C18 -13 22 -6 22 0Z", coat),
    shape("M30 -60L54 -64C56 -40 54 -22 54 -14C68 -14 74 -8 74 0H30Z", coat),
    shape("M4 -152C24 -138 44 -136 62 -142L60 -128C42 -122 20 -126 4 -138Z", collar),
    circle(42, -120, 7, collar),
    shape(
      "M-4 -196C0 -224 26 -236 50 -230C64 -226 72 -216 78 -206L104 -200C114 -197 114 -182 106 -176C94 -168 76 -166 64 -154C48 -142 20 -140 8 -152C-2 -162 -6 -180 -4 -196Z",
      coat,
    ),
    shape("M104 -201C114 -200 116 -188 108 -185C100 -186 98 -196 104 -201Z", "#201a1c"),
    circle(62, -204, 4.6, "#201a1c"),
    shape(
      "M18 -228C-4 -232 -22 -214 -24 -186C-25 -166 -12 -156 0 -164C14 -174 26 -204 18 -228Z",
      dark,
    ),
  ].join("");
/** Walks to the right. Feet at y 0, about 270 wide. */
const walking = ({ coat, dark, light, collar }: Coat) =>
  [
    stroke("M-92 -92C-124 -96 -134 -122 -124 -148", coat, 14),
    shape("M-84 -70L-66 -66C-62 -40 -78 -24 -84 0H-104C-104 -26 -96 -44 -84 -70Z", dark),
    shape("M48 -70L70 -70C70 -44 84 -28 92 0H72C62 -24 50 -40 48 -70Z", dark),
    shape(
      "M-104 -84C-106 -112 -86 -122 -50 -120L56 -128C86 -128 92 -96 82 -76C70 -52 40 -54 6 -56C-26 -58 -44 -50 -72 -52C-92 -54 -103 -66 -104 -84Z",
      coat,
    ),
    shape("M-96 -70L-60 -66C-56 -44 -50 -28 -44 0H-64C-74 -22 -90 -40 -96 -70Z", coat),
    shape("M36 -72L66 -74C64 -46 54 -26 50 0H30C28 -26 36 -46 36 -72Z", coat),
    shape("M44 -122C52 -96 74 -88 86 -96L74 -64C56 -62 42 -80 44 -122Z", light),
    shape("M54 -132L84 -152L104 -124L82 -96C66 -98 54 -112 54 -132Z", coat),
    shape("M58 -128C72 -122 88 -118 100 -118L95 -106C80 -106 66 -110 56 -116Z", collar),
    shape(
      "M60 -160C62 -184 84 -196 106 -190C118 -187 126 -180 130 -172L154 -166C164 -163 164 -150 156 -145C144 -138 128 -136 116 -126C100 -114 74 -118 66 -130C60 -140 59 -150 60 -160Z",
      coat,
    ),
    shape("M154 -167C164 -166 166 -155 158 -152C150 -153 148 -162 154 -167Z", "#201a1c"),
    circle(116, -169, 4.4, "#201a1c"),
    shape(
      "M80 -188C60 -192 44 -176 42 -152C41 -134 52 -126 64 -133C76 -142 88 -168 80 -188Z",
      dark,
    ),
  ].join("");

/** A face seen from the front, 400 wide and 430 tall, centered on 0, 0. */
const face = ({ coat, dark, light }: Omit<Coat, "collar">, nose = "#1d1a1b") =>
  [
    shape(
      "M-120 -168C-200 -190 -222 -108 -214 -20C-208 52 -178 92 -150 78C-112 58 -96 -60 -88 -130Z",
      dark,
    ),
    shape("M120 -168C200 -190 222 -108 214 -20C208 52 178 92 150 78C112 58 96 -60 88 -130Z", dark),
    shape(
      "M0 -200C96 -200 146 -146 146 -56C146 6 132 40 112 84C92 156 52 200 0 200C-52 200 -92 156 -112 84C-132 40 -146 6 -146 -56C-146 -146 -96 -200 0 -200Z",
      coat,
    ),
    shape(
      "M0 -200C22 -200 34 -196 34 -190C30 -120 30 -60 60 0C104 30 100 110 84 142C66 180 36 200 0 200C-36 200 -66 180 -84 142C-100 110 -104 30 -60 0C-30 -60 -30 -120 -34 -190C-34 -196 -22 -200 0 -200Z",
      light,
    ),
    `<ellipse cx="-68" cy="-42" rx="17" ry="20" fill="${nose}"/><ellipse cx="68" cy="-42" rx="17" ry="20" fill="${nose}"/>`,
    circle(-62, -49, 5.5, "#fff"),
    circle(74, -49, 5.5, "#fff"),
    shape("M-46 34C-46 14 -24 8 0 8C24 8 46 14 46 34C46 58 18 74 0 76C-18 74 -46 58 -46 34Z", nose),
    stroke("M0 76V106M-52 100C-44 126 -14 130 0 106C14 130 44 126 52 100", nose, 8),
  ].join("");

/* ---------- landscape ---------- */

const pine = (x: number, y: number, s: number, fill: string, trunk = fill) =>
  at(
    x,
    y,
    s,
    rect(-3, -14, 6, 14, trunk) +
      shape("M0 -110L24 -58H14L32 -26H20L34 -8H-34L-20 -26H-32L-14 -58H-24Z", fill),
  );
const tree = (x: number, y: number, s: number, fill: string, trunk: string) =>
  at(
    x,
    y,
    s,
    `${rect(-3, -46, 6, 46, trunk)}<ellipse cx="0" cy="-72" rx="28" ry="38" fill="${fill}"/>`,
  );
const grass = (w: number, y: number, h: number, n: number, color: string, seed: number) => {
  const r = random(seed);
  return Array.from({ length: n }, () => {
    const x = r() * w,
      t = y + r() * h,
      s = 10 + r() * 14;
    return stroke(
      `M${x} ${t}q${-3} ${-s * 0.6} ${-7} ${-s}M${x} ${t}q1 ${-s * 0.7} 2 ${-s * 1.2}M${x} ${t}q4 ${-s * 0.5} 8 ${-s * 0.8}`,
      color,
      2,
    );
  }).join("");
};
const birds = (x: number, y: number, s: number, color: string) =>
  at(
    x,
    y,
    s,
    stroke(
      "M0 0q8 -9 15 0q7 -9 15 0M44 -20q6 -7 11 0q6 -7 11 0M52 14q5 -6 9 0q5 -6 9 0",
      color,
      2.4,
    ),
  );

const WILLOW: Coat = { coat: "#c9753d", dark: "#8f4826", light: "#f3dfc1", collar: "#1f4d46" };

/** Tall cover: a dog on a hill at the end of the day. The top is left calm for a title. */
export const eveningHill = () => {
  const w = 900,
    h = 1180;
  return picture(
    "Evening hill",
    w,
    h,
    [
      rect(0, 0, w, h, "#f2c14e"),
      circle(600, 600, 238, "#f6d987"),
      circle(600, 600, 168, "#fbf0cf"),
      shape(`M0 700C160 610 300 640 430 690C580 740 740 640 ${w} 660V${h}H0Z`, "#d98f45"),
      shape(`M0 790C140 730 330 760 480 800C640 840 780 760 ${w} 740V${h}H0Z`, "#b65f35"),
      ...[60, 112, 150, 214].map((x, i) => pine(x, 800 - i * 2, 0.8 + (i % 2) * 0.35, "#7d3a27")),
      ...[748, 800, 846, 880].map((x, i) => pine(x, 790 - i * 6, 0.9 + (i % 3) * 0.25, "#7d3a27")),
      shape(`M0 ${h}V960C180 860 420 830 640 880C760 908 840 950 ${w} 990V${h}Z`, "#1f4d46"),
      shape(`M0 ${h}V1070C260 990 560 1010 ${w} 1100V${h}Z`, "#173b36"),
      grass(w, 1000, 170, 60, "#2f6a5d", 7),
      at(470, 866, 1.5, sitting(WILLOW)),
      birds(130, 470, 1.5, "#8f4826"),
    ].join(""),
  );
};

/** Wide opener: a path over the hills with two walkers. */
export const longPath = () => {
  const w = 900,
    h = 1180;
  return picture(
    "The long path",
    w,
    h,
    [
      rect(0, 0, w, h, "#bcd6d3"),
      circle(220, 270, 92, "#f6efdc"),
      ...[
        [520, 190, 1.2],
        [690, 260, 0.8],
        [80, 420, 0.7],
      ].map(([x, y, s]) =>
        at(
          x,
          y,
          s,
          `${rect(0, 0, 190, 30, "#e9f1ec", 15)}${rect(44, -24, 100, 40, "#e9f1ec", 20)}`,
        ),
      ),
      shape(`M0 610C170 470 300 520 420 570C560 440 720 470 ${w} 560V${h}H0Z`, "#7fae9f"),
      shape(`M0 700C240 600 420 640 560 690C700 640 800 650 ${w} 680V${h}H0Z`, "#4f8a78"),
      ...[90, 140, 176, 640, 700, 742, 806].map((x, i) =>
        pine(x, 700 - (i % 3) * 8, 0.7 + (i % 2) * 0.4, "#2c6156"),
      ),
      shape(`M0 ${h}V800C220 720 520 740 ${w} 830V${h}Z`, "#e0a24a"),
      shape(
        `M430 768C520 800 330 830 420 890C540 960 250 1010 210 ${h}H560C560 1040 740 960 600 890C520 840 600 800 474 768Z`,
        "#f6e3b8",
      ),
      shape(`M0 ${h}V960C120 930 220 980 250 ${h}Z`, "#c9753d"),
      shape(`M${w} ${h}V940C760 930 640 1010 600 ${h}Z`, "#c9753d"),
      grass(230, 1000, 160, 16, "#8f4826", 3),
      `<g transform="translate(660 0)">${grass(240, 1000, 160, 18, "#8f4826", 11)}</g>`,
      at(500, 936, 0.82, walking(WILLOW), true),
      at(
        318,
        846,
        0.42,
        walking({ coat: "#fbf4e4", dark: "#3a3230", light: "#ffffff", collar: "#b8432f" }),
        true,
      ),
      birds(560, 420, 1.3, "#2c6156"),
    ].join(""),
  );
};

/** A small band of hills for the end of a story. */
export const restingDog = () =>
  picture(
    "Resting",
    600,
    400,
    [
      rect(0, 0, 600, 400, "#f3dfc1"),
      circle(450, 150, 74, "#f2c14e"),
      shape("M0 280C140 210 300 230 420 270C500 296 560 280 600 262V400H0Z", "#4f8a78"),
      shape("M0 330C200 290 400 300 600 340V400H0Z", "#1f4d46"),
      at(230, 330, 1.05, sitting({ ...WILLOW, collar: "#b8432f" })),
      ...[30, 70, 520, 560].map((x, i) => pine(x, 296 - (i % 2) * 8, 0.9, "#2c6156")),
    ].join(""),
  );

/** A wide, wet band of country with somebody who does not mind. */
export const rainWalk = () => {
  const w = 900,
    h = 400,
    r = random(31);
  return picture(
    "Rain",
    w,
    h,
    [
      rect(0, 0, w, h, "#8fb3b3"),
      ...[
        [90, 60, 1.5],
        [420, 40, 1.9],
        [700, 78, 1.3],
      ].map(([x, y, s]) =>
        at(
          x,
          y,
          s,
          `${rect(0, 0, 190, 30, "#dfe9e6", 15)}${rect(44, -24, 100, 40, "#dfe9e6", 20)}`,
        ),
      ),
      shape("M0 250C150 180 300 200 450 250C600 190 780 190 900 240V400H0Z", "#4f8a78"),
      ...[60, 100, 730, 780, 826].map((x, i) =>
        pine(x, 250 - (i % 2) * 8, 0.8 + (i % 3) * 0.15, "#2c6156"),
      ),
      shape("M0 310C250 270 640 280 900 320V400H0Z", "#1f4d46"),
      `<ellipse cx="640" cy="352" rx="92" ry="11" fill="#8fb3b3"/><ellipse cx="180" cy="366" rx="60" ry="8" fill="#8fb3b3"/>`,
      at(410, 340, 0.95, walking(WILLOW)),
      ...Array.from({ length: 90 }, () => {
        const x = r() * w,
          y = r() * 330;
        return stroke(`M${x} ${y}l-5 17`, "#eef5f2", 2);
      }),
    ].join(""),
  );
};

/** The evening train goes by, and two dogs on a bench see to it that it does. */
export const eveningTrain = () => {
  const w = 900,
    h = 380;
  const car = (x: number) =>
    rect(x, 158, 210, 82, "#b8432f", 12) +
    [0, 1, 2, 3].map((i) => rect(x + 18 + i * 46, 176, 34, 28, "#fbe6b0", 4)).join("") +
    circle(x + 44, 244, 13, "#33282a") +
    circle(x + 166, 244, 13, "#33282a");
  return picture(
    "The evening train",
    w,
    h,
    [
      rect(0, 0, w, h, "#3d6670"),
      circle(700, 92, 46, "#f6d987"),
      shape("M0 190C140 120 300 150 430 180C560 130 760 130 900 180V380H0Z", "#2c6156"),
      ...[60, 100, 520, 560, 830].map((x, i) => pine(x, 200, 0.7 + (i % 2) * 0.3, "#1f4d46")),
      rect(0, 252, w, 8, "#33282a"),
      car(-60),
      car(160),
      car(380),
      shape("M600 158H700C750 160 772 200 776 240H600Z", "#b8432f") +
        rect(618, 176, 40, 28, "#fbe6b0", 4) +
        shape("M690 176H716C732 180 742 192 746 204H690Z", "#fbe6b0") +
        circle(640, 244, 13, "#33282a") +
        circle(736, 244, 13, "#33282a"),
      shape("M776 220L900 196V262L776 236Z", "#fbe6b055"),
      shape("M0 280C250 250 640 256 900 286V380H0Z", "#173b36"),
      rect(330, 322, 260, 10, "#c9753d", 3),
      rect(350, 330, 10, 34, "#8f4826"),
      rect(560, 330, 10, 34, "#8f4826"),
      at(410, 322, 0.5, sitting(WILLOW)),
      at(
        500,
        322,
        0.42,
        sitting({ coat: "#fbf4e4", dark: "#8f4826", light: "#ffffff", collar: "#b8432f" }),
      ),
    ].join(""),
  );
};

/** A big friendly face for a poster. Transparent around it. */
export const posterDog = () =>
  picture(
    "Show dog",
    560,
    640,
    [
      shape("M120 640C120 540 170 470 280 470S440 540 440 640Z", "#f6f0e2"),
      shape("M150 506C230 560 330 560 410 506L424 548C330 606 230 606 136 548Z", "#d8402c"),
      circle(280, 590, 34, "#f2b632"),
      circle(280, 590, 20, "#d8402c"),
      at(
        280,
        262,
        1.18,
        face({ coat: "#1d1a1b", dark: "#1d1a1b", light: "#f6f0e2" }, "#1d1a1b").replaceAll(
          'rx="17" ry="20" fill="#1d1a1b"',
          'rx="19" ry="22" fill="#f2b632"',
        ),
      ),
      circle(200, 212, 13, "#1d1a1b"),
      circle(360, 212, 13, "#1d1a1b"),
    ].join(""),
  );

export const brownDog = () =>
  picture(
    "Dog",
    300,
    260,
    at(
      150,
      250,
      1,
      sitting({ coat: "#a9683c", dark: "#6e3f25", light: "#f0dcbd", collar: "#4d6b4f" }),
    ),
  );

/* ---------- baking ---------- */

const scores = (color: string) => stroke("M-46 -34l20 -26M-14 -38l20 -28M20 -36l20 -26", color, 6);
export const loaf = (crust = "#b8713a", cut = "#efd3a2") =>
  shape("M-90 0C-108 -46 -70 -84 0 -84S108 -46 90 0C84 10 -84 10 -90 0Z", crust) + scores(cut);
const cup = (body: string, inside: string, steam: string) =>
  shape("M-36 -56H36C36 -20 26 0 0 0S-36 -20 -36 -56Z", body) +
  stroke("M36 -46C58 -48 58 -20 28 -20", body, 8) +
  `<ellipse cx="0" cy="-56" rx="36" ry="7" fill="${inside}"/>` +
  stroke("M-12 -76c-8 -10 8 -16 0 -28M10 -76c-8 -10 8 -16 0 -28", steam, 4);
const wheat = (color: string) =>
  stroke("M0 0V-120", color, 4) +
  [-40, -58, -76, -94]
    .map(
      (y) =>
        shape(
          `M0 ${y}C-18 ${y - 4} -20 ${y - 18} -16 ${y - 28}C-4 ${y - 24} 0 ${y - 14} 0 ${y}Z`,
          color,
        ) +
        shape(
          `M0 ${y}C18 ${y - 4} 20 ${y - 18} 16 ${y - 28}C4 ${y - 24} 0 ${y - 14} 0 ${y}Z`,
          color,
        ),
    )
    .join("") +
  shape("M0 -112C-10 -126 -6 -138 0 -146C6 -138 10 -126 0 -112Z", color);

/** Loaves on shelves behind a counter. */
export const bakeryShelf = () => {
  const w = 600,
    h = 560;
  return picture(
    "Bakery shelf",
    w,
    h,
    [
      rect(0, 0, w, h, "#e9c46a"),
      circle(300, 250, 214, "#f3d88e"),
      rect(0, 172, w, 14, "#7a4a2b"),
      rect(0, 352, w, 14, "#7a4a2b"),
      at(110, 168, 0.9, loaf()),
      at(300, 168, 0.9, loaf("#8f5129", "#e7bf84")),
      at(492, 168, 0.9, loaf()),
      ...[210, 244, 278].map((x) =>
        at(
          x,
          350,
          1,
          rect(-12, -128, 24, 128, "#c98545", 12) +
            stroke("M-6 -100l12 -8M-6 -76l12 -8M-6 -52l12 -8M-6 -28l12 -8", "#f3dcae", 4),
        ),
      ),
      at(410, 346, 0.8, cup("#fbf6ea", "#6b3f24", "#fbf6ea")),
      at(510, 346, 0.8, cup("#5f7d64", "#6b3f24", "#fbf6ea")),
      rect(0, 440, w, 120, "#5f7d64"),
      rect(0, 440, w, 12, "#4a6650"),
      at(
        96,
        440,
        0.62,
        sitting({ coat: "#fbf6ea", dark: "#7a4a2b", light: "#ffffff", collar: "#b8432f" }),
      ),
      ...[320, 420, 520].map((x) => at(x, 438, 0.5, loaf("#b8713a", "#f3dcae"))),
    ].join(""),
  );
};
export const wheatSprig = (color: string) =>
  picture("Wheat", 60, 160, at(30, 154, 1, wheat(color)));
export const loafIcon = (crust: string, cut: string) =>
  picture("Loaf", 220, 110, at(110, 96, 1, loaf(crust, cut)));

/* ---------- garden ---------- */

const leaf = (fill: string, vein: string) =>
  shape("M0 0C-40 -30 -44 -90 0 -140C44 -90 40 -30 0 0Z", fill) +
  stroke("M0 0V-112M0 -34l-17 -18M0 -34l17 -18M0 -64l-17 -18M0 -64l17 -18", vein, 3);
const tulip = (petal: string, dark: string, stem: string) =>
  stroke("M0 0C4 -40 -4 -80 0 -120", stem, 6) +
  shape("M0 -6C-30 -20 -40 -56 -34 -84C-14 -66 -2 -40 0 -6Z", stem) +
  shape("M0 -10C26 -22 36 -48 32 -72C14 -58 2 -36 0 -10Z", stem) +
  shape(
    "M-28 -168C-14 -160 -8 -152 0 -176C8 -152 14 -160 28 -168C32 -132 22 -114 0 -114S-32 -132 -28 -168Z",
    petal,
  ) +
  shape("M0 -176C12 -154 12 -130 0 -114C-12 -130 -12 -154 0 -176Z", dark);
const daisy = (petal: string, eye: string, stem: string) =>
  stroke("M0 0C-6 -40 4 -80 0 -122", stem, 5) +
  Array.from(
    { length: 10 },
    (_, i) =>
      `<ellipse cx="0" cy="-20" rx="7" ry="16" fill="${petal}" transform="translate(0 -130) rotate(${i * 36})"/>`,
  ).join("") +
  circle(0, -130, 11, eye);
const carrot = (root: string, top: string) =>
  shape("M-22 0C-20 50 -8 92 0 120C8 92 20 50 22 0C14 -10 -14 -10 -22 0Z", root) +
  stroke("M-16 26h14M4 48h11M-10 70h10", "#ffffff55", 4) +
  stroke("M0 -6C-4 -30 -20 -44 -30 -52M0 -6V-62M0 -6C4 -30 20 -44 30 -52", top, 8);
const beet = (root: string, top: string) =>
  shape("M0 -8C-34 -10 -44 22 -32 46C-22 64 -6 70 0 96C6 70 22 64 32 46C44 22 34 -10 0 -8Z", root) +
  stroke("M0 -6C-4 -30 -14 -40 -18 -50M0 -6V-50M0 -6C4 -30 14 -40 18 -50", root, 6) +
  `<g transform="translate(0 -40) scale(.42)">${at(-50, 0, 1, leaf(top, root))}${at(0, -20, 1.1, leaf(top, root))}${at(50, 0, 1, leaf(top, root))}</g>`;

export const sprig = (fill: string, vein: string) =>
  picture(
    "Sprig",
    260,
    360,
    stroke("M130 350C126 250 134 160 130 60", vein, 5) +
      [
        [128, 300, -58],
        [130, 260, 56],
        [128, 214, -54],
        [131, 172, 52],
        [130, 130, -46],
        [131, 104, 44],
        [130, 74, 0],
      ]
        .map(
          ([x, y, r], i) =>
            `<g transform="translate(${x} ${y}) rotate(${r}) scale(${0.86 - i * 0.07})">${leaf(fill, vein)}</g>`,
        )
        .join(""),
  );

type Season = "spring" | "summer" | "autumn" | "winter";
/** Square scenes of one garden through the year. */
export const garden = (season: Season) => {
  const w = 700;
  const sky = { spring: "#f7d9cf", summer: "#f4c95d", autumn: "#e8b48a", winter: "#c9d6dc" }[
    season
  ];
  const far = { spring: "#a9c7a0", summer: "#7da35a", autumn: "#b5673b", winter: "#eef2f1" }[
    season
  ];
  const bed = { spring: "#6b4a3a", summer: "#5d4031", autumn: "#4f3529", winter: "#8d989c" }[
    season
  ];
  const shed = { spring: "#3e6b66", summer: "#2f5d62", autumn: "#7a2e2a", winter: "#3b4c5a" }[
    season
  ];
  const roof = season === "winter" ? "#ffffff" : "#2d2a2e";
  const r = random(19);
  const rows: string[] = [];
  const plant = (x: number, y: number, s: number, i: number) => {
    if (season === "spring")
      return at(
        x,
        y,
        s,
        i % 3 === 2
          ? daisy("#ffffff", "#f2b632", "#4c7a4a")
          : tulip(i % 2 ? "#d9534f" : "#f2a03d", i % 2 ? "#b23a3a" : "#d9822b", "#4c7a4a"),
      );
    if (season === "summer")
      return i % 2
        ? at(
            x,
            y,
            s * 1.35,
            `${stroke("M0 0V-150", "#3f6b3a", 6)}${at(0, -20, 0.5, leaf("#4f8246", "#3f6b3a"))}${Array.from({ length: 14 }, (_, k) => `<ellipse cx="0" cy="-34" rx="8" ry="18" fill="#f7b32b" transform="translate(0 -150) rotate(${k * 25.7})"/>`).join("")}${circle(0, -150, 24, "#4a2c20")}`,
          )
        : at(
            x,
            y,
            s,
            `${stroke("M0 0V-160", "#8a5a3b", 5)}${stroke("M0 -10C-30 -40 24 -70 -14 -100S10 -140 0 -154", "#3f6b3a", 6)}${circle(-16, -46, 13, "#d8402c")}${circle(16, -76, 14, "#d8402c")}${circle(-14, -108, 12, "#e8853a")}`,
          );
    if (season === "autumn")
      return at(
        x,
        y,
        s,
        `<ellipse cx="0" cy="-32" rx="54" ry="36" fill="#e07b2c"/><ellipse cx="0" cy="-32" rx="30" ry="36" fill="#ee9440"/><ellipse cx="0" cy="-32" rx="10" ry="36" fill="#e07b2c"/>${stroke("M0 -66q2 -14 12 -16", "#4f6b3a", 8)}`,
      );
    return at(
      x,
      y,
      s,
      `${stroke("M0 0V-70M0 -30L-22 -58M0 -44L20 -72", "#5a4a44", 5)}${circle(0, -72, 6, "#ffffff")}${circle(-22, -60, 5, "#ffffff")}${circle(20, -74, 5, "#ffffff")}`,
    );
  };
  for (let row = 0; row < 3; row++) {
    const y = 520 + row * 78,
      s = (0.5 + row * 0.16) * (season === "autumn" ? 1.05 : 1),
      n = season === "autumn" ? 6 - row : 9 - row;
    rows.push(rect(-20, y - 8, w + 40, 34, bed, 6));
    for (let i = 0; i < n; i++)
      rows.push(plant(((i + 0.5) * w) / n + (row % 2) * 16 - 8, y, s, i + row));
  }
  const flakes = Array.from({ length: 70 }, () =>
    circle(r() * w, r() * w, 2 + r() * 4, "#ffffff"),
  ).join("");
  return picture(
    `${season[0].toUpperCase()}${season.slice(1)} garden`,
    w,
    w,
    [
      rect(0, 0, w, w, sky),
      circle(
        season === "winter" ? 560 : 170,
        season === "summer" ? 150 : 190,
        season === "summer" ? 86 : 62,
        season === "winter" ? "#f4f7f6" : "#fff4da",
      ),
      shape(`M0 380C160 310 320 340 450 370C560 390 640 350 ${w} 340V${w}H0Z`, far),
      season === "winter"
        ? at(
            90,
            400,
            1.5,
            stroke("M0 0V-120M0 -50L-34 -92M0 -66L32 -110M0 -90L-20 -124", "#5a4a44", 7),
          )
        : tree(
            90,
            400,
            2.1,
            { spring: "#f3b3b0", summer: "#3f6b3a", autumn: "#c8452e" }[season],
            "#5a4a44",
          ),
      season === "winter"
        ? pine(210, 396, 1.2, "#5d7f7a")
        : tree(
            200,
            392,
            1.4,
            { spring: "#8fb585", summer: "#578a47", autumn: "#e0a03c" }[season],
            "#5a4a44",
          ),
      rect(440, 262, 170, 146, shed),
      shape("M418 268L525 184L632 268Z", roof),
      rect(502, 318, 48, 90, "#f7ecd6"),
      rect(460, 300, 28, 28, "#f4c95d"),
      rect(564, 300, 28, 28, "#f4c95d"),
      shape(
        `M0 446C200 420 480 430 ${w} 452V${w}H0Z`,
        season === "winter"
          ? "#ffffff"
          : { spring: "#87ab74", summer: "#95b35c", autumn: "#a8803f" }[season],
      ),
      at(
        360,
        474,
        0.55,
        sitting({
          coat: season === "winter" ? "#8a5a3b" : "#fbf4e4",
          dark: "#4a3a34",
          light: "#fffaf0",
          collar: "#d8402c",
        }),
        season === "autumn",
      ),
      ...rows,
      season === "winter" ? flakes : "",
      season === "spring" ? birds(300, 130, 1.2, "#6b4a3a") : "",
      season === "autumn"
        ? Array.from(
            { length: 18 },
            () =>
              `<ellipse cx="${40 + r() * 320}" cy="${220 + r() * 250}" rx="8" ry="4.5" fill="${r() > 0.5 ? "#c8452e" : "#e0a03c"}" transform="rotate(${r() * 40 - 20} 200 330)"/>`,
          ).join("")
        : "",
    ].join(""),
  );
};
export const harvest = () =>
  picture(
    "Harvest",
    700,
    260,
    [
      at(70, 100, 1.1, carrot("#e07b2c", "#4f8246")),
      at(190, 128, 1.1, beet("#8c2f4b", "#4f8246")),
      at(
        318,
        214,
        1.05,
        `<ellipse cx="0" cy="-44" rx="70" ry="48" fill="#e07b2c"/><ellipse cx="0" cy="-44" rx="40" ry="48" fill="#ee9440"/><ellipse cx="0" cy="-44" rx="13" ry="48" fill="#e07b2c"/>${stroke("M0 -90q2 -20 16 -24", "#4f6b3a", 10)}`,
      ),
      at(450, 100, 1.1, carrot("#f2b632", "#4f8246")),
      at(
        540,
        200,
        1,
        `${circle(0, -38, 40, "#d8402c")}${shape("M0 -72L-22 -84L-8 -70L-26 -62L0 -64L26 -62L8 -70L22 -84Z", "#4f8246")}`,
      ),
      at(636, 128, 1.05, beet("#b8432f", "#4f8246")),
    ].join(""),
  );

/* ---------- a street at night, for slides ---------- */

export const street = () => {
  const w = 960,
    h = 540,
    r = random(5);
  const house = (x: number, bw: number, bh: number, fill: string, lit: string) => {
    const wins: string[] = [];
    for (let i = 0; i < Math.floor(bw / 46); i++)
      for (let j = 0; j < Math.floor((bh - 90) / 56); j++)
        wins.push(
          rect(x + 18 + i * 44, 440 - bh + 24 + j * 54, 20, 30, r() > 0.55 ? lit : "#00000030", 2),
        );
    return rect(x, 440 - bh, bw, bh, fill) + wins.join("");
  };
  return picture(
    "The street before dawn",
    w,
    h,
    [
      rect(0, 0, w, h, "#1d2540"),
      ...Array.from({ length: 50 }, () => circle(r() * w, r() * 230, 0.8 + r() * 1.4, "#ffffff90")),
      circle(810, 96, 40, "#f6e3b8"),
      circle(826, 86, 36, "#1d2540"),
      house(-20, 170, 240, "#2b3560", "#f6c667"),
      house(150, 150, 300, "#36427a", "#f6c667"),
      house(640, 170, 270, "#36427a", "#f6c667"),
      house(810, 170, 220, "#2b3560", "#f6c667"),
      rect(300, 200, 340, 240, "#e2654a"),
      shape("M290 200L470 120L650 200Z", "#b8472f"),
      rect(330, 292, 180, 110, "#fbe6b0"),
      rect(540, 292, 70, 148, "#7a2e22"),
      rect(552, 306, 46, 56, "#fbe6b0"),
      ...[0, 1, 2, 3, 4, 5, 6].map((i) =>
        rect(318 + i * 44.6, 256, 44.6, 34, i % 2 ? "#fbf6ea" : "#1f7a74"),
      ),
      ...[366, 420, 474].map((x) => at(x, 400, 0.27, loaf("#b8713a", "#7a4a2b"))),
      ...[380, 440].map((x) => at(x, 340, 0.2, loaf("#b8713a", "#7a4a2b"))),
      rect(330, 342, 180, 4, "#7a4a2b"),
      rect(0, 440, w, 100, "#141a30"),
      rect(330, 440, 180, 8, "#fbe6b040"),
      at(
        250,
        462,
        0.42,
        walking({ coat: "#c9753d", dark: "#8f4826", light: "#f3dfc1", collar: "#1f7a74" }),
      ),
    ].join(""),
  );
};

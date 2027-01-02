import {
  addDrawing,
  makeArea,
  makeCell,
  makeLayer,
  makeProject,
  makeStroke,
  restPose,
} from "./make";
import type { Paint, Project, Shape } from "./types";

/* The example is a tennis ball bouncing across a yard. Its frames are worked out here, but they
   are ordinary drawings that can be redrawn like any other. */

const GROUND = 850;
const R = 92;

/** A small repeatable wobble, so that lines look drawn by hand and differ from frame to frame. */
function shaky(seed: number) {
  let n = seed * 7919 + 13;
  return (size: number) => {
    n = (n * 16807) % 2147483647;
    return (n / 2147483647 - 0.5) * size;
  };
}

interface Moment {
  x: number;
  y: number;
  /** Direction of travel. */
  angle: number;
  /** Above 1 is stretched along the way, below 1 is squashed. */
  stretch: number;
  landed: boolean;
}

/** Where the ball is, from 0 (coming in) to 1 (gone). */
function ballAt(t: number): Moment {
  const x = -140 + 2200 * t;
  // Each bounce lasts as long as its height calls for.
  const bounces: [height: number, from: number, to: number][] = [
    [640, -0.24, 0.24],
    [420, 0.24, 0.63],
    [260, 0.63, 0.94],
    [150, 0.94, 1.18],
  ];
  const [h, from, to] = bounces.find(([, , end]) => t < end) ?? bounces[3];
  const k = (t - from) / (to - from);
  const up = 4 * k * (1 - k);
  const slope = (-4 * h * (1 - 2 * k)) / ((to - from) * 2200);
  const landed = Math.min(Math.abs(t - 0.24), Math.abs(t - 0.63), Math.abs(t - 0.94)) < 0.02;
  return {
    x,
    y: GROUND - R - h * up + (landed ? R * 0.16 : 0),
    angle: landed ? 0 : Math.atan(slope),
    stretch: landed ? 1.17 : 1 + 0.1 * Math.min(1, Math.abs(slope) / 2.4),
    landed,
  };
}

function ball(m: Moment, roll: number, seed: number, c: Record<string, Paint>): Shape[] {
  const wobble = shaky(seed);
  const place = (u: number, v: number): [number, number] => {
    const a = m.angle;
    const x = u * m.stretch;
    const y = v / m.stretch;
    return [m.x + x * Math.cos(a) - y * Math.sin(a), m.y + x * Math.sin(a) + y * Math.cos(a)];
  };
  const turn = (a: number, r: number) =>
    place(Math.cos(a + roll - m.angle) * r, Math.sin(a + roll - m.angle) * r);
  const ring: number[] = [];
  const edge: number[] = [];
  const start = wobble(6);
  for (let i = 0; i <= 28; i++) {
    const a = start + (i / 28) * Math.PI * 2;
    const r = R + wobble(1.6);
    const [x, y] = place(Math.cos(a) * r, Math.sin(a) * r);
    if (i < 28) ring.push(x, y);
    edge.push(x, y, 9 + 5 * Math.sin(a + 0.6) + wobble(1));
  }
  const seam = (side: number) => {
    const pts: number[] = [];
    for (let i = 0; i <= 10; i++) {
      const v = (i / 10 - 0.5) * 1.5;
      const u = side * (0.3 + 0.42 * v * v);
      pts.push(...turn(Math.atan2(v, u), R * Math.hypot(u, v)), 10);
    }
    return makeStroke(pts, c.white);
  };
  return [makeArea([ring], c.ball), seam(1), seam(-1), makeStroke(edge, c.ink)];
}

const hill = (y: number, bumps: number, high: number, phase: number) => {
  const ring = [0, 1080];
  for (let x = 0; x <= 1920; x += 30)
    ring.push(x, y - high * Math.sin((x / 1920) * bumps * Math.PI + phase));
  ring.push(1920, 1080);
  return ring;
};

const circle = (x: number, y: number, r: number) =>
  Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * Math.PI * 2;
    return [x + Math.cos(a) * r, y + Math.sin(a) * r];
  }).flat();

export function bouncingBall(): Project {
  const p = makeProject();
  p.name = "Bouncing ball";
  p.fps = 24;
  p.length = 56;
  p.background = "#cdeee6";
  p.drawings = {};
  p.layers = [];
  const c: Record<string, Paint> = {};
  const colors = {
    ink: "#2b2a3a",
    white: "#fffdf4",
    ball: "#d6e84a",
    sun: "#ffd56b",
    far: "#8fd3b4",
    near: "#5cb58f",
    grass: "#3f9a78",
    shade: "#2b7a62",
    dust: "#f5e9cf",
    coral: "#ee6a4d",
  };
  p.swatches = Object.entries(colors).map(([name, color]) => {
    c[name] = `swatch:${name}`;
    return { id: name, color };
  });
  const add = (name: string) => {
    const l = makeLayer(name);
    p.layers.push(l);
    return l;
  };

  const balls = add("Ball");
  const dust = add("Dust");
  const shadow = add("Shadow");
  const cloud = add("Cloud");
  const yard = add("Yard");

  const moments = Array.from({ length: 28 }, (_, i) => ballAt(i / 27));
  let lastLanding = -9;
  moments.forEach((m, i) => {
    const at = i * 2;
    balls.cells.push(makeCell(at, addDrawing(p, ball(m, i * 0.42, i + 1, c)).id));
    const near = 1 - Math.min(1, (GROUND - R - m.y) / 760);
    const w = 50 + 62 * near;
    const ring = circle(0, 0, 1).map((v, k) => (k % 2 ? GROUND + 12 + v * w * 0.16 : m.x + v * w));
    shadow.cells.push(makeCell(at, addDrawing(p, [makeArea([ring], c.shade)]).id));
    if (m.landed && i - lastLanding > 2) {
      lastLanding = i;
      // Three drawings of dust: a burst, then puffs that drift apart and thin out.
      [0, 1, 2].forEach((age) => {
        const puffs: Shape[] = [];
        for (const side of [-1, 1])
          for (let k = 0; k < 3; k++) {
            const d = 84 + k * 34 + age * 38;
            const r = Math.max(5, 24 - k * 5 - age * 6);
            const y = GROUND - 2 - k * 9 - age * 12;
            puffs.push(
              makeStroke([m.x + side * d, y, r * 2, m.x + side * (d + 8), y - 2, r * 1.5], c.dust),
            );
          }
        dust.cells.push(makeCell(at + age * 2, addDrawing(p, puffs).id));
      });
      dust.cells.push(makeCell(at + 6, null));
    }
  });
  dust.cells = dust.cells.filter((d) => d.at < p.length);

  // One drawing that slides along, with the frames in between made by the app.
  const puff = [
    [0, 0, 64],
    [72, -34, 82],
    [156, -12, 70],
    [222, 10, 46],
  ].map(([x, y, r]) => makeStroke([1180 + x, 250 + y, r * 2, 1184 + x, 250 + y, r * 2], c.white));
  const flat = makeArea([[1180, 220, 1402, 220, 1402, 314, 1180, 314]], c.white);
  const sky = addDrawing(p, [flat, ...puff]).id;
  const pivot = restPose(1290, 250);
  const slide = makeCell(0, sky, pivot);
  slide.tween = { kind: "move", ease: "linear", step: 2 };
  cloud.cells.push(slide, makeCell(55, sky, { ...pivot, x: 130 }));

  const tufts: Shape[] = [];
  for (const [x, y] of [
    [210, 960],
    [560, 1010],
    [905, 945],
    [1320, 1000],
    [1700, 955],
  ])
    for (const lean of [-16, 2, 20])
      tufts.push(
        makeStroke([x + lean * 0.5, y, 11, x + lean, y - 20, 8, x + lean * 2, y - 38, 2], c.shade),
      );
  yard.cells.push(
    makeCell(
      0,
      addDrawing(p, [
        makeArea([circle(390, 270, 118)], c.sun),
        makeArea([hill(640, 2.4, 70, 0.6)], c.far),
        makeArea([hill(730, 3.1, 46, 2.4)], c.near),
        makeArea([hill(806, 1.3, 14, 0.2)], c.grass),
        ...tufts,
      ]).id,
    ),
  );
  return p;
}

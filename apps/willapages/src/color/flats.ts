/** Turns the pixels of a drawing into inks so that its flat colors come out exact, edges included. */
import { convertPixels, type Inks, inksToRgb, type Profile } from "./icc";

/** A color a drawing is made with, and the inks that print it. */
export interface Flat {
  rgb: [r: number, g: number, b: number];
  /** 0 to 255, need not be whole. */
  inks: number[];
  /** Printed with other inks than the profile would pick, such as a swatch or pure black. */
  own: boolean;
}
interface Mix extends Flat {
  /** How light it is in print, worked out when needed. */
  light?: number;
}

const REACH = 2,
  BLEED = 32,
  MOST_FLATS = 48;
const LITTLE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const split = (c: number): [number, number, number, number] =>
  LITTLE
    ? [c & 255, (c >> 8) & 255, (c >> 16) & 255, c >>> 24]
    : [c >>> 24, (c >> 16) & 255, (c >> 8) & 255, c & 255];
const pack = (v: ArrayLike<number>) => {
  const [a, b, c, d] = [0, 1, 2, 3].map((i) => Math.round(v[i]));
  return LITTLE
    ? (a | (b << 8) | (c << 16) | (d << 24)) >>> 0
    : ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
};
const words = (b: Uint8Array | Uint8ClampedArray) =>
  new Uint32Array(b.buffer, b.byteOffset, b.byteLength >> 2);

const away = (c: number[], m: Mix) => Math.hypot(c[0] - m.rgb[0], c[1] - m.rgb[1], c[2] - m.rgb[2]);
/** How far a color is from the straight line between two others, and where along it. */
const between = (c: number[], a: Mix, b: Mix): [distance: number, t: number] => {
  const x = b.rgb[0] - a.rgb[0],
    y = b.rgb[1] - a.rgb[1],
    z = b.rgb[2] - a.rgb[2],
    p = c[0] - a.rgb[0],
    q = c[1] - a.rgb[1],
    r = c[2] - a.rgb[2];
  const size = x * x + y * y + z * z;
  const t = size ? Math.min(1, Math.max(0, (p * x + q * y + r * z) / size)) : 0;
  return [Math.hypot(p - x * t, q - y * t, r - z * t), t];
};
/** The same for the triangle between three colors: how much there is of the second and the third. */
const within = (c: number[], a: Mix, b: Mix, d: Mix): [distance: number, u: number, v: number] => {
  const from = (to: ArrayLike<number>) => [0, 1, 2].map((i) => to[i] - a.rgb[i]),
    dot = (x: number[], y: number[]) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const x = from(b.rgb),
    y = from(d.rgb),
    p = from(c);
  const xx = dot(x, x),
    xy = dot(x, y),
    yy = dot(y, y),
    size = xx * yy - xy * xy;
  // All three on one line, which `between` has dealt with.
  if (size < 1) return [Number.POSITIVE_INFINITY, 0, 0];
  const u = (yy * dot(p, x) - xy * dot(p, y)) / size,
    v = (xx * dot(p, y) - xy * dot(p, x)) / size;
  if (u < 0 || v < 0 || u + v > 1) return [Number.POSITIVE_INFINITY, 0, 0];
  return [Math.hypot(...p.map((q, i) => q - x[i] * u - y[i] * v)), u, v];
};
const lightOf = (p: Profile, inks: number[]) => {
  const [r, g, b] = inksToRgb(p, inks.map((v) => Math.min(100, v / 2.55)) as Inks);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/**
 * Half of each ink of two dark colors looks much lighter than both, like a pale outline. So the
 * mix gets a little more or less of all its inks, until it is as light as a mix on screen.
 */
const mixer = (p: Profile) => {
  const STEPS = 32,
    known = new WeakMap<Mix, WeakMap<Mix, Float64Array>>();
  const strength = (a: Mix, b: Mix, step: number) => {
    if (step === 0 || step === STEPS) return 1;
    let row = known.get(a);
    if (!row) {
      row = new WeakMap();
      known.set(a, row);
    }
    let list = row.get(b);
    if (!list) {
      list = new Float64Array(STEPS);
      row.set(b, list);
    }
    if (!list[step]) {
      a.light ??= lightOf(p, a.inks);
      b.light ??= lightOf(p, b.inks);
      const t = step / STEPS,
        want = a.light + (b.light - a.light) * t;
      let low = 0.5,
        high = 2;
      for (let i = 0; i < 9; i++) {
        const mid = (low + high) / 2;
        const light = lightOf(
          p,
          a.inks.map((v, n) => (v + (b.inks[n] - v) * t) * mid),
        );
        if (light > want) low = mid;
        else high = mid;
      }
      list[step] = (low + high) / 2;
    }
    return list[step];
  };
  return (a: Mix, b: Mix, t: number): Mix => {
    const at = t * STEPS,
      step = Math.min(STEPS - 1, Math.floor(at)),
      from = strength(a, b, step),
      f = from + (strength(a, b, step + 1) - from) * (at - step);
    return {
      rgb: a.rgb.map((v, i) => v + (b.rgb[i] - v) * t) as Mix["rgb"],
      inks: a.inks.map((v, i) => Math.min(255, (v + (b.inks[i] - v) * t) * f)),
      own: true,
    };
  };
};

/**
 * An edge between two flat colors has pixels in between them. The profile alone would give those
 * unrelated inks, which show as a thin line around the shape. So each one is taken apart into the
 * flat colors next to it, and their inks are mixed in that proportion.
 *
 * `mixed` is for drawings that also hold photos, where a color is no sign of what it is made from.
 */
export const inkDrawing = (
  profile: Profile,
  rgba: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  flats: Flat[],
  mixed: boolean,
): Uint8Array => {
  // Pixels are compared as whole words, which have to start at a multiple of four.
  const from = rgba.byteOffset % 4 ? rgba.slice() : rgba,
    px = words(from),
    out = convertPixels(profile, from),
    ink = words(out);
  const exact = new Map(flats.map((f) => [pack([...f.rgb, 255]), f])),
    pairs = !mixed && flats.length <= MOST_FLATS,
    blend = mixer(profile);

  /** Rounding in a browser moves see-through colors, the more so the fainter they are. */
  const slack = (alpha: number) => (alpha < 255 ? 2.5 + 220 / alpha : 2.5);

  const known = new Map<number, Mix>();
  /** What the profile makes of a pixel. That is right between colors that both come from it. */
  const plain = (rgb: Mix["rgb"], i: number): Mix => ({
    rgb,
    inks: [...out.subarray(i * 4, i * 4 + 4)],
    own: false,
  });
  /** The inks for a color on its own, without looking at what is around it. */
  const alone = (c: number, i: number): Mix => {
    const have = known.get(c);
    if (have) return have;
    const [r, g, b, alpha] = split(c),
      rgb: Mix["rgb"] = [r, g, b];
    let hit: Mix | undefined = exact.get(c);
    if (!hit && alpha < 255) {
      let best = slack(alpha);
      for (const f of flats) {
        const d = away(rgb, f);
        if (d < best) {
          best = d;
          hit = f;
        }
      }
    }
    if (!hit && pairs) {
      let best = slack(alpha) - 1;
      for (let m = 0; m < flats.length; m++)
        for (let n = m + 1; n < flats.length; n++) {
          const [d, t] = between(rgb, flats[m], flats[n]);
          if (d >= best) continue;
          best = d;
          hit = flats[m].own || flats[n].own ? blend(flats[m], flats[n], t) : undefined;
        }
    }
    const made = hit ? { ...hit, rgb } : plain(rgb, i);
    known.set(c, made);
    return made;
  };

  // Pixels that belong to an area of one color rather than to an edge.
  const flat = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const c = px[i];
      if (x + 1 < w && y + 1 < h && c === px[i + 1] && c === px[i + w]) {
        flat[i] = flat[i + 1] = flat[i + w] = 1;
      } else if (!flat[i] && exact.has(c)) flat[i] = 1;
    }

  const near: Mix[] = [],
    seen: number[] = [];
  const edge = (c: number, x: number, y: number, i: number): Mix => {
    near.length = seen.length = 0;
    for (let v = Math.max(0, y - REACH); v <= Math.min(h - 1, y + REACH); v++)
      for (let u = Math.max(0, x - REACH); u <= Math.min(w - 1, x + REACH); u++) {
        const j = v * w + u,
          n = px[j];
        if (!flat[j] || seen.length > 7 || seen.includes(n) || split(n)[3] < 32) continue;
        seen.push(n);
        near.push(alone(n, j));
      }
    const [r, g, b, alpha] = split(c),
      rgb: Mix["rgb"] = [r, g, b],
      limit = slack(alpha);
    let hit: Mix | null = null,
      best = limit;
    if (alpha < 255) {
      for (const n of near) {
        const d = away(rgb, n);
        if (d < best) {
          best = d;
          hit = n;
        }
      }
      if (hit) return hit;
    }
    const tryPair = (a: Mix, z: Mix) => {
      const [d, t] = between(rgb, a, z);
      if (d >= best) return;
      best = d;
      hit = a.own || z.own ? blend(a, z, t) : plain(rgb, i);
    };
    for (let m = 0; m < near.length; m++)
      for (let n = m + 1; n < near.length; n++) tryPair(near[m], near[n]);
    if (hit) return hit;
    // Where three areas meet.
    for (let k = 0; k < near.length; k++)
      for (let m = k + 1; m < near.length; m++)
        for (let n = m + 1; n < near.length; n++) {
          const [d, u, v] = within(rgb, near[k], near[m], near[n]);
          if (d >= best) continue;
          best = d;
          hit =
            near[k].own || near[m].own || near[n].own
              ? blend(near[k], blend(near[m], near[n], u + v ? v / (u + v) : 0), u + v)
              : plain(rgb, i);
        }
    if (hit) return hit;
    // A line so thin that no pixel has its full color.
    if (pairs) for (const n of near) for (const f of flats) if (f.own) tryPair(n, f);
    return hit ?? alone(c, i);
  };

  let last = -1,
    lastInk = 0,
    clear = false;
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const c = px[i];
      if (from[i * 4 + 3] === 0) {
        clear = true;
        ink[i] = 0;
      } else if (flat[i]) {
        if (c !== last) {
          last = c;
          lastInk = pack(alone(c, i).inks);
        }
        ink[i] = lastInk;
      } else ink[i] = pack(edge(c, x, y, i).inks);
    }
  if (clear) bleed(from, out, w, h);
  return out;
};

/**
 * Gives fully transparent pixels the color of the closest visible one. Programs that show a PDF
 * scale the colors of a picture and its transparency apart from each other, so whatever is
 * under the transparent part would show as a fringe. `colors` has four bytes for each pixel, and
 * may be the same memory as `rgba`.
 */
export const bleed = (
  rgba: Uint8Array | Uint8ClampedArray,
  colors: Uint8Array,
  w: number,
  h: number,
) => {
  const to = words(colors),
    far = new Uint8Array(w * h);
  // Browsers round the color of faint pixels a lot, so a solid one up to two pixels away is better.
  for (let i = 0; i < far.length; i++) {
    const alpha = rgba[i * 4 + 3];
    far[i] = alpha > 63 ? 0 : alpha ? 5 : 255;
  }
  // Once from the top left and once from the bottom right reaches everything.
  for (const dir of [1, -1]) {
    const start = dir > 0 ? 0 : w * h - 1;
    for (let n = 0, i = start; n < w * h; n++, i += dir) {
      if (!far[i]) continue;
      const x = i % w,
        back = x - dir >= 0 && x - dir < w,
        ahead = x + dir >= 0 && x + dir < w,
        up = i - dir * w,
        above = up >= 0 && up < w * h;
      let best = far[i],
        pick = -1;
      const look = (j: number, step: number) => {
        if (far[j] + step >= best) return;
        best = far[j] + step;
        pick = j;
      };
      if (back) look(i - dir, 2);
      if (above) {
        look(up, 2);
        if (back) look(up - dir, 3);
        if (ahead) look(up + dir, 3);
      }
      if (pick < 0 || best > BLEED * 2) continue;
      far[i] = best;
      to[i] = to[pick];
    }
  }
};

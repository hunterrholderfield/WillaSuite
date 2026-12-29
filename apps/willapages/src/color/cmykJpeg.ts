/** Writes CMYK JPEGs, which browsers cannot do. Baseline, with the tables of the JPEG standard. */

const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
  13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52,
  45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];
const LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113,
  92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const CHROMA = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];
/** Huffman tables: how many codes there are of each length, then what they stand for, in hex. */
const DC_VALUES = "000102030405060708090a0b";
const TABLES: [id: number, counts: string, values: string][] = [
  [0x00, "00010501010101010100000000000000", DC_VALUES],
  [
    0x10,
    "0002010303020403050504040000017d",
    "01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa",
  ],
  [0x01, "00030101010101010101010000000000", DC_VALUES],
  [
    0x11,
    "00020102040403040705040400010277",
    "000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa",
  ],
];
const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (v) => Number.parseInt(v, 16));

/** For each symbol its code times 32, plus the length of the code. */
const codes = (counts: Uint8Array, values: Uint8Array) => {
  const out = new Int32Array(256);
  let code = 0,
    at = 0;
  for (let n = 1; n <= 16; n++) {
    for (let i = 0; i < counts[n - 1]; i++) out[values[at++]] = (code++ << 5) | n;
    code <<= 1;
  }
  return out;
};
const HUFFMAN = TABLES.map(([, counts, values]) => codes(hex(counts), hex(values)));

const quantTable = (base: number[], quality: number) => {
  const q = Math.min(100, Math.max(1, quality)),
    scale = q < 50 ? 5000 / q : 200 - q * 2;
  return base.map((v) => Math.min(255, Math.max(1, Math.floor((v * scale + 50) / 100))));
};
/** What to multiply a transformed block with, which also undoes the scale the fast transform leaves. */
const factors = (table: number[]) => {
  const s = Array.from({ length: 8 }, (_, i) =>
    i ? Math.cos((i * Math.PI) / 16) * Math.SQRT2 : 1,
  );
  return Float64Array.from(table, (q, i) => 1 / (q * s[i >> 3] * s[i & 7] * 8));
};

/** Arai, Agui and Nakajima's transform of one block, in place. */
const transform = (d: Float64Array) => {
  for (let pass = 0; pass < 2; pass++) {
    const step = pass ? 8 : 1,
      next = pass ? 1 : 8;
    for (let n = 0, i = 0; n < 8; n++, i += next) {
      const i1 = i + step,
        i2 = i1 + step,
        i3 = i2 + step,
        i4 = i3 + step,
        i5 = i4 + step,
        i6 = i5 + step,
        i7 = i6 + step;
      const a0 = d[i] + d[i7],
        a7 = d[i] - d[i7],
        a1 = d[i1] + d[i6],
        a6 = d[i1] - d[i6],
        a2 = d[i2] + d[i5],
        a5 = d[i2] - d[i5],
        a3 = d[i3] + d[i4],
        a4 = d[i3] - d[i4];
      const b0 = a0 + a3,
        b3 = a0 - a3,
        b1 = a1 + a2,
        b2 = a1 - a2,
        z1 = (b2 + b3) * Math.SQRT1_2;
      d[i] = b0 + b1;
      d[i4] = b0 - b1;
      d[i2] = b3 + z1;
      d[i6] = b3 - z1;
      const c0 = a4 + a5,
        c1 = a5 + a6,
        c2 = a6 + a7,
        z5 = (c0 - c2) * 0.3826834323650898,
        z2 = 0.541196100146197 * c0 + z5,
        z4 = 1.3065629648763766 * c2 + z5,
        z3 = c1 * Math.SQRT1_2,
        z11 = a7 + z3,
        z13 = a7 - z3;
      d[i5] = z13 + z2;
      d[i3] = z13 - z2;
      d[i1] = z11 + z4;
      d[i7] = z11 - z4;
    }
  }
};

/**
 * `cmyk` has four bytes for each pixel, 255 is full ink. As in files from Photoshop, the inks are
 * stored upside down (255 is no ink) and an Adobe marker says so. In a PDF such a picture needs
 * the Decode array [1 0 1 0 1 0 1 0].
 */
export const encodeCmykJpeg = (
  cmyk: Uint8Array | Uint8ClampedArray,
  w: number,
  h: number,
  quality: number,
): Uint8Array<ArrayBuffer> => {
  if (!(w > 0 && h > 0 && w < 65536 && h < 65536))
    throw new Error("A JPEG can be at most 65535 pixels wide and high.");
  const fine = quality >= 90,
    luma = quantTable(LUMA, quality),
    chroma = quantTable(CHROMA, quality);
  let out = new Uint8Array(4096 + Math.ceil(w * h * (fine ? 1 : 0.5))),
    at = 0;
  const put = (...bytes: number[]) => {
    for (const b of bytes) out[at++] = b;
  };
  const two = (v: number) => [v >> 8, v & 255];

  put(0xff, 0xd8);
  // Version, two flags, and 2 for the color transform: CMY as luma and chroma, K on its own.
  put(0xff, 0xee, 0, 14, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, 2);
  put(0xff, 0xdb, 0, 132, 0, ...ZIGZAG.map((i) => luma[i]), 1, ...ZIGZAG.map((i) => chroma[i]));
  const full = fine ? 0x11 : 0x22;
  put(0xff, 0xc0, 0, 20, 8, ...two(h), ...two(w), 4);
  put(1, full, 0, 2, 0x11, 1, 3, 0x11, 1, 4, full, 0);
  for (const [id, counts, values] of TABLES)
    put(0xff, 0xc4, ...two(19 + values.length / 2), id, ...hex(counts), ...hex(values));
  put(0xff, 0xda, 0, 14, 4, 1, 0x00, 2, 0x11, 3, 0x11, 4, 0x00, 0, 63, 0);

  let bits = 0,
    held = 0;
  const flush = () => {
    while (held >= 8) {
      held -= 8;
      const b = (bits >>> held) & 255;
      out[at++] = b;
      if (b === 255) out[at++] = 0;
    }
  };
  // At most 7 bits are waiting and at most 16 are added, so 32 are enough.
  const write = (value: number, n: number) => {
    bits = (bits << n) | value;
    held += n;
    if (held >= 8) flush();
  };

  const [dcLuma, acLuma, dcChroma, acChroma] = HUFFMAN,
    lumaFactors = factors(luma),
    chromaFactors = factors(chroma),
    last = new Int32Array(4),
    zz = new Int32Array(64),
    order = Int32Array.from(ZIGZAG);
  const block = (d: Float64Array, channel: number) => {
    const tinted = channel === 1 || channel === 2,
      f = tinted ? chromaFactors : lumaFactors,
      dc = tinted ? dcChroma : dcLuma,
      ac = tinted ? acChroma : acLuma;
    let end = 0;
    let flat = true;
    for (let i = 1; i < 64; i++)
      if (d[i] !== d[0]) {
        flat = false;
        break;
      }
    if (flat) zz[0] = Math.round(d[0] * 64 * f[0]);
    else {
      transform(d);
      for (let i = 0; i < 64; i++) {
        const j = order[i],
          v = d[j] * f[j],
          q = (v < 0 ? v - 0.5 : v + 0.5) | 0;
        zz[i] = q;
        if (q) end = i;
      }
    }
    const diff = zz[0] - last[channel];
    last[channel] = zz[0];
    let n = 32 - Math.clz32(diff < 0 ? -diff : diff),
      c = dc[n];
    write(c >> 5, c & 31);
    if (n) write(diff < 0 ? diff + (1 << n) - 1 : diff, n);
    let zeros = 0;
    for (let i = 1; i <= end; i++) {
      const v = zz[i];
      if (!v) {
        zeros++;
        continue;
      }
      while (zeros > 15) {
        c = ac[0xf0];
        write(c >> 5, c & 31);
        zeros -= 16;
      }
      n = 32 - Math.clz32(v < 0 ? -v : v);
      c = ac[(zeros << 4) | n];
      write(c >> 5, c & 31);
      write(v < 0 ? v + (1 << n) - 1 : v, n);
      zeros = 0;
    }
    if (end < 63) {
      c = ac[0];
      write(c >> 5, c & 31);
    }
  };

  const blocks = () => Array.from({ length: fine ? 1 : 4 }, () => new Float64Array(64));
  const Y = blocks(),
    Cb = blocks(),
    Cr = blocks(),
    K = blocks(),
    small = new Float64Array(64);
  /** Reads 8 by 8 pixels. Past the edges the last pixel repeats. */
  const read = (n: number, x0: number, y0: number) => {
    const yy = Y[n],
      cb = Cb[n],
      cr = Cr[n],
      kk = K[n];
    for (let y = 0, i = 0; y < 8; y++) {
      const row = (y0 + y < h ? y0 + y : h - 1) * w;
      for (let x = 0; x < 8; x++, i++) {
        const p = (row + (x0 + x < w ? x0 + x : w - 1)) * 4;
        // The transform is defined on 255 minus the stored value, which is the ink itself.
        const c = cmyk[p],
          m = cmyk[p + 1],
          l = cmyk[p + 2];
        yy[i] = 0.299 * c + 0.587 * m + 0.114 * l - 128;
        cb[i] = -0.168735892 * c - 0.331264108 * m + 0.5 * l;
        cr[i] = 0.5 * c - 0.418687589 * m - 0.081312411 * l;
        kk[i] = 127 - cmyk[p + 3];
      }
    }
  };
  /** Halves the four blocks of a chroma channel into one. */
  const halve = (four: Float64Array[]) => {
    for (let n = 0; n < 4; n++) {
      const b = four[n],
        to = (n & 1) * 4 + (n >> 1) * 32;
      for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++) {
          const i = y * 16 + x * 2;
          small[to + y * 8 + x] = (b[i] + b[i + 1] + b[i + 8] + b[i + 9]) / 4;
        }
    }
    return small;
  };

  const size = fine ? 8 : 16;
  for (let y = 0; y < h; y += size)
    for (let x = 0; x < w; x += size) {
      if (at + 8192 > out.length) {
        const more = new Uint8Array(out.length * 2 + 8192);
        more.set(out);
        out = more;
      }
      if (fine) {
        read(0, x, y);
        block(Y[0], 0);
        block(Cb[0], 1);
        block(Cr[0], 2);
        block(K[0], 3);
      } else {
        for (let n = 0; n < 4; n++) read(n, x + (n & 1) * 8, y + (n >> 1) * 8);
        for (let n = 0; n < 4; n++) block(Y[n], 0);
        block(halve(Cb), 1);
        block(halve(Cr), 2);
        for (let n = 0; n < 4; n++) block(K[n], 3);
      }
    }
  // The last byte is filled up with ones.
  if (held) write((1 << (8 - held)) - 1, 8 - held);
  put(0xff, 0xd9);
  return out.slice(0, at);
};

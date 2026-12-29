/** MD5, which FLAC files carry to prove that the sound came through unchanged. */
const SHIFTS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const SINES = Int32Array.from({ length: 64 }, (_, i) => Math.abs(Math.sin(i + 1)) * 2 ** 32);

export class Md5 {
  private state = Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476);
  private rest = new Uint8Array(64);
  private held = 0;
  private total = 0;
  private words = new Int32Array(16);

  private block(b: Uint8Array, at: number) {
    const w = this.words;
    for (let i = 0, p = at; i < 16; i++, p += 4)
      w[i] = b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24);
    let [a, x, y, z] = this.state;
    for (let i = 0; i < 64; i++) {
      const round = i >> 4;
      let f: number, g: number;
      if (round === 0) {
        f = (x & y) | (~x & z);
        g = i;
      } else if (round === 1) {
        f = (z & x) | (~z & y);
        g = (5 * i + 1) & 15;
      } else if (round === 2) {
        f = x ^ y ^ z;
        g = (3 * i + 5) & 15;
      } else {
        f = y ^ (x | ~z);
        g = (7 * i) & 15;
      }
      const s = SHIFTS[round * 4 + (i & 3)],
        t = (a + f + SINES[i] + w[g]) | 0;
      a = z;
      z = y;
      y = x;
      x = (x + ((t << s) | (t >>> (32 - s)))) | 0;
    }
    this.state[0] += a;
    this.state[1] += x;
    this.state[2] += y;
    this.state[3] += z;
  }

  update(bytes: Uint8Array) {
    this.total += bytes.length;
    let p = 0;
    if (this.held) {
      p = Math.min(64 - this.held, bytes.length);
      this.rest.set(bytes.subarray(0, p), this.held);
      this.held += p;
      if (this.held < 64) return;
      this.block(this.rest, 0);
    }
    for (; p + 64 <= bytes.length; p += 64) this.block(bytes, p);
    this.rest.set(bytes.subarray(p));
    this.held = bytes.length - p;
  }

  digest(): Uint8Array {
    const bits = this.total * 8,
      end = new Uint8Array((this.held < 56 ? 64 : 128) - this.held),
      view = new DataView(end.buffer);
    end[0] = 0x80;
    view.setUint32(end.length - 8, bits >>> 0, true);
    view.setUint32(end.length - 4, Math.floor(bits / 2 ** 32), true);
    this.update(end);
    return new Uint8Array(this.state.buffer.slice(0));
  }
}

/** Collects a recording as it comes in, at the session's rate. */
import { StreamResampler } from "../dsp/resample";

const BLOCK = 256;

class Line {
  private readonly chunks: Float32Array[] = [];
  private readonly convert: StreamResampler;
  private pairs = new Float32Array(1024);
  private low = Infinity;
  private high = -Infinity;
  private peak = 0;
  length = 0;
  constructor(from: number, to: number) {
    this.convert = new StreamResampler(from, to);
  }
  push(input: Float32Array) {
    for (const v of input) if (Math.abs(v) > this.peak) this.peak = Math.abs(v);
    this.keep(this.convert.push(input));
  }
  private keep(data: Float32Array) {
    if (!data.length) return;
    this.chunks.push(data);
    for (const v of data) {
      if (v < this.low) this.low = v;
      if (v > this.high) this.high = v;
      if (++this.length % BLOCK) continue;
      const at = (this.length / BLOCK - 1) * 2;
      if (at + 2 > this.pairs.length) {
        const more = new Float32Array(this.pairs.length * 2);
        more.set(this.pairs);
        this.pairs = more;
      }
      this.pairs[at] = this.low;
      this.pairs[at + 1] = this.high;
      this.low = Infinity;
      this.high = -Infinity;
    }
  }
  peaks() {
    return this.pairs.subarray(0, Math.floor(this.length / BLOCK) * 2);
  }
  level() {
    const { peak } = this;
    this.peak = 0;
    return peak;
  }
  finish(): Float32Array {
    this.keep(this.convert.flush());
    const out = new Float32Array(this.length);
    let at = 0;
    for (const c of this.chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}

export class Take {
  private readonly lines: Line[];
  constructor(channels: number, from: number, to: number) {
    this.lines = Array.from({ length: channels }, () => new Line(from, to));
  }
  /** One array per channel. */
  push(input: Float32Array[]) {
    this.lines.forEach((line, i) => {
      line.push(input[i] ?? input[0]);
    });
  }
  /** Channels taking turns, sample by sample. */
  pushMixed(input: Float32Array) {
    const n = this.lines.length;
    this.push(
      this.lines.map((_, c) =>
        Float32Array.from({ length: Math.floor(input.length / n) }, (_, i) => input[i * n + c]),
      ),
    );
  }
  levels = () => this.lines.map((x) => x.level());
  length = () => this.lines[0]?.length ?? 0;
  peaks = (channel: number) => this.lines[channel]?.peaks() ?? new Float32Array(0);
  finish = () => this.lines.map((x) => x.finish());
}

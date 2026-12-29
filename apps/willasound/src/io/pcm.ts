/** Samples as they are laid out in files, shared by the WAV, AIFF and FLAC code. */
import type { Tick } from "./pace";

export interface FileMarker {
  /** In samples. */
  at: number;
  name: string;
}
export interface Decoded {
  channels: Float32Array[];
  rate: number;
  markers: FileMarker[];
}
export interface Tags {
  title?: string;
  artist?: string;
  album?: string;
}

/** The file is fine but holds something these decoders do not read. The browser may still manage. */
export class UnknownEncoding extends Error {}

export interface Layout {
  /** Bytes per sample. */
  size: number;
  float?: boolean;
  /** Most significant byte first. */
  big?: boolean;
  /** 8-bit samples count from 0 to 255 instead of -128 to 127. */
  unsigned?: boolean;
}

const reader = (view: DataView, { size, float, big, unsigned }: Layout) => {
  const little = !big;
  if (float)
    return size === 8
      ? (p: number) => view.getFloat64(p, little)
      : (p: number) => view.getFloat32(p, little);
  switch (size) {
    case 1:
      return unsigned
        ? (p: number) => (view.getUint8(p) - 128) / 128
        : (p: number) => view.getInt8(p) / 128;
    case 2:
      return (p: number) => view.getInt16(p, little) / 32768;
    case 3:
      return big
        ? (p: number) => ((view.getInt8(p) << 16) | view.getUint16(p + 1)) / 8388608
        : (p: number) => ((view.getInt8(p + 2) << 16) | view.getUint16(p, true)) / 8388608;
    default:
      return (p: number) => view.getInt32(p, little) / 2147483648;
  }
};

/** Splits interleaved samples into channels. The caller makes sure that they are all there. */
export const readPcm = (
  bytes: Uint8Array,
  at: number,
  frames: number,
  count: number,
  layout: Layout,
): Float32Array[] => {
  const read = reader(new DataView(bytes.buffer, bytes.byteOffset, bytes.length), layout),
    step = layout.size * count;
  return Array.from({ length: count }, (_, c) => {
    const out = new Float32Array(frames);
    for (let i = 0, p = at + c * layout.size; i < frames; i++, p += step) {
      const v = read(p);
      // Broken float files can hold values that are not numbers, which would silence every effect after them.
      out[i] = Number.isFinite(v) ? v : 0;
    }
    return out;
  });
};

/** Turns samples `from` to `to` into whole numbers. Dither is triangular noise that hides rounding. */
export const quantize = (
  data: Float32Array,
  from: number,
  to: number,
  depth: 16 | 24,
  dither: boolean,
  out: Int32Array,
) => {
  const scale = 2 ** (depth - 1),
    top = scale - 1;
  for (let i = from; i < to; i++) {
    const v = data[i] * scale + (dither ? Math.random() - Math.random() : 0),
      n = Math.floor(v + 0.5);
    out[i - from] = Math.min(top, Math.max(-scale, n));
  }
};

/** Writes 32-bit float samples, interleaved, and returns where they end. */
export const writeFloats = (
  view: DataView,
  at: number,
  channels: Float32Array[],
  from: number,
  to: number,
): number => {
  const step = channels.length * 4;
  channels.forEach((data, c) => {
    for (let i = from, p = at + c * 4; i < to; i++, p += step) view.setFloat32(p, data[i], true);
  });
  return at + (to - from) * step;
};

const CHUNK = 16384;
/** Writes all samples, interleaved, and returns where they end. */
export const writePcm = async (
  view: DataView,
  at: number,
  channels: Float32Array[],
  depth: 16 | 24 | 32,
  big: boolean,
  dither: boolean,
  tick: Tick,
): Promise<number> => {
  const frames = channels[0].length,
    count = channels.length,
    size = depth / 8,
    ints = new Int32Array(CHUNK);
  for (let from = 0; from < frames; from += CHUNK) {
    const to = Math.min(frames, from + CHUNK);
    if (depth === 32) writeFloats(view, at + from * count * 4, channels, from, to);
    else
      for (let c = 0; c < count; c++) {
        quantize(channels[c], from, to, depth, dither, ints);
        let p = at + (from * count + c) * size;
        for (let i = 0; i < to - from; i++, p += count * size) {
          const v = ints[i];
          if (size === 2) view.setInt16(p, v, !big);
          else if (big) {
            view.setInt16(p, v >> 8);
            view.setUint8(p + 2, v & 255);
          } else {
            view.setUint16(p, v & 65535, true);
            view.setInt8(p + 2, v >> 16);
          }
        }
      }
    await tick(to / frames);
  }
  return at + frames * count * size;
};

/** Older files hold names in the encoding of the computer that made them. */
export const decodeText = (bytes: Uint8Array): string => {
  const end = bytes.indexOf(0),
    text = end < 0 ? bytes : bytes.subarray(0, end);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(text).trim();
  } catch {
    return new TextDecoder("windows-1252").decode(text).trim();
  }
};
export const fourcc = (bytes: Uint8Array, at: number) =>
  String.fromCharCode(...bytes.subarray(at, at + 4));

/** Joins byte arrays. */
export const join = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

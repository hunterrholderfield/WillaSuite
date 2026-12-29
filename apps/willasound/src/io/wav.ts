/** WAV files: every common sample format in, 16-bit, 24-bit and 32-bit float out. */
import type { Tick } from "./pace";
import {
  type Decoded,
  decodeText,
  type FileMarker,
  fourcc,
  join,
  readPcm,
  UnknownEncoding,
  writePcm,
} from "./pcm";

export type WavDepth = 16 | 24 | 32;

export const isWav = (b: Uint8Array) =>
  b.length >= 12 && /^(RIFF|RF64|BW64)$/.test(fourcc(b, 0)) && fourcc(b, 8) === "WAVE";

export const decodeWav = (bytes: Uint8Array): Decoded => {
  if (!isWav(bytes)) throw new Error("This is not a WAV file.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length),
    end = bytes.length,
    isChunk = (p: number) => p + 8 <= end && /^[\x20-\x7e]{4}$/.test(fourcc(bytes, p)),
    cues = new Map<number, number>(),
    labels = new Map<number, string>();
  let fmt = -1,
    fmtSize = 0,
    data = -1,
    dataSize = 0,
    bigSize = 0;

  for (let p = 12; p + 8 <= end; ) {
    const id = fourcc(bytes, p),
      at = p + 8;
    let size = view.getUint32(p + 4, true);
    if (id === "data" && data < 0) {
      if (size === 0xffffffff && bigSize) size = bigSize;
      // An interrupted recording leaves a size of zero, or one from long before the end.
      const after = at + size;
      if (
        after > end ||
        (size === 0 && !isChunk(at)) ||
        (end - after > 65536 && !isChunk(after) && !isChunk(after + (size & 1)))
      )
        size = end - at;
      data = at;
      dataSize = size;
    }
    const stop = Math.min(end, at + size);
    if (id === "ds64" && stop - at >= 16)
      bigSize = view.getUint32(at + 8, true) + view.getUint32(at + 12, true) * 2 ** 32;
    else if (id === "fmt " && stop - at >= 16) {
      fmt = at;
      fmtSize = stop - at;
    } else if (id === "cue " && stop - at >= 4)
      for (let q = at + 4; q + 24 <= stop; q += 24)
        cues.set(view.getUint32(q, true), view.getUint32(q + 20, true));
    else if (id === "LIST" && stop - at >= 4 && fourcc(bytes, at) === "adtl")
      for (let q = at + 4; q + 12 <= stop; ) {
        const n = view.getUint32(q + 4, true);
        if (fourcc(bytes, q) === "labl")
          labels.set(
            view.getUint32(q + 8, true),
            decodeText(bytes.subarray(q + 12, Math.min(stop, q + 8 + n))),
          );
        q += 8 + n + (n & 1);
      }
    const next = at + size;
    // Chunks start on even positions, but some programs forget.
    p = size & 1 && (isChunk(next + 1) || !isChunk(next)) ? next + 1 : next;
  }
  if (fmt < 0 || data < 0) throw new Error("This WAV file is damaged: it has no sound in it.");

  let tag = view.getUint16(fmt, true);
  const count = view.getUint16(fmt + 2, true),
    rate = view.getUint32(fmt + 4, true),
    bits = view.getUint16(fmt + 14, true);
  if (tag === 0xfffe && fmtSize >= 26) tag = view.getUint16(fmt + 24, true);
  if (!count || !rate || rate > 1e6) throw new Error("This WAV file is damaged.");
  const size = Math.ceil(bits / 8),
    float = tag === 3;
  if (!(tag === 1 && size >= 1 && size <= 4) && !(float && (bits === 32 || bits === 64)))
    throw new UnknownEncoding("This kind of WAV file is not supported.");
  const frames = Math.floor(dataSize / (size * count)),
    markers = [...cues]
      .filter(([, at]) => at <= frames)
      .map(([id, at]) => ({ at, name: labels.get(id) ?? "" }))
      .sort((a, b) => a.at - b.at);
  return {
    channels: readPcm(bytes, data, frames, count, { size, float, unsigned: true }),
    rate,
    markers,
  };
};

const chunk = (id: string, body: Uint8Array): Uint8Array => {
  const out = new Uint8Array(8 + body.length + (body.length & 1));
  out.set(new TextEncoder().encode(id));
  new DataView(out.buffer).setUint32(4, body.length, true);
  out.set(body, 8);
  return out;
};
const numbers = (...values: number[]) => {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((v, i) => {
    view.setUint32(i * 4, v, true);
  });
  return new Uint8Array(view.buffer);
};
const text = (s: string) => new TextEncoder().encode(s);

const cueChunks = (markers: FileMarker[]): Uint8Array =>
  markers.length
    ? join([
        chunk(
          "cue ",
          join([
            numbers(markers.length),
            ...markers.map((m, i) =>
              join([numbers(i + 1, m.at), text("data"), numbers(0, 0, m.at)]),
            ),
          ]),
        ),
        chunk(
          "LIST",
          join([
            text("adtl"),
            ...markers.map((m, i) => chunk("labl", join([numbers(i + 1), text(`${m.name}\0`)]))),
          ]),
        ),
      ])
    : new Uint8Array();

/** Everything before the samples. `extra` is the size of what follows them. */
export const wavHead = (
  count: number,
  rate: number,
  frames: number,
  depth: WavDepth,
  extra = 0,
): Uint8Array => {
  const align = (count * depth) / 8,
    size = frames * align,
    float = depth === 32,
    fmt = new DataView(new ArrayBuffer(float ? 18 : 16));
  fmt.setUint16(0, float ? 3 : 1, true);
  fmt.setUint16(2, count, true);
  fmt.setUint32(4, rate, true);
  fmt.setUint32(8, rate * align, true);
  fmt.setUint16(12, align, true);
  fmt.setUint16(14, depth, true);
  const middle = join([
    chunk("fmt ", new Uint8Array(fmt.buffer)),
    float ? chunk("fact", numbers(frames)) : new Uint8Array(),
  ]);
  const total = 4 + middle.length + 8 + size + (size & 1) + extra;
  if (total > 0xffffffff)
    throw new Error("This is too long for a WAV file. Export a shorter part, or choose FLAC.");
  return join([text("RIFF"), numbers(total), text("WAVE"), middle, text("data"), numbers(size)]);
};

export const encodeWav = async (
  channels: Float32Array[],
  rate: number,
  {
    depth,
    dither = false,
    markers = [],
  }: { depth: WavDepth; dither?: boolean; markers?: FileMarker[] },
  tick: Tick,
): Promise<Uint8Array> => {
  const tail = cueChunks(markers),
    size = (channels[0].length * channels.length * depth) / 8,
    head = wavHead(channels.length, rate, channels[0].length, depth, tail.length),
    out = new Uint8Array(head.length + size + (size & 1) + tail.length);
  out.set(head);
  out.set(tail, out.length - tail.length);
  await writePcm(new DataView(out.buffer), head.length, channels, depth, false, dither, tick);
  return out;
};

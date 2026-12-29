/** AIFF and AIFF-C files: uncompressed samples in, 16-bit and 24-bit out. */
import type { Tick } from "./pace";
import {
  type Decoded,
  decodeText,
  type FileMarker,
  fourcc,
  join,
  type Layout,
  readPcm,
  UnknownEncoding,
  writePcm,
} from "./pcm";

export const isAiff = (b: Uint8Array) =>
  b.length >= 12 && fourcc(b, 0) === "FORM" && /^AIF[FC]$/.test(fourcc(b, 8));

/** Sample rates are stored as 80-bit floating point numbers. */
const readRate = (v: DataView, p: number) =>
  (v.getUint32(p + 2) * 2 ** 32 + v.getUint32(p + 6)) *
  2 ** ((v.getUint16(p) & 0x7fff) - 16383 - 63);
const writeRate = (v: DataView, p: number, rate: number) => {
  const exp = Math.floor(Math.log2(rate));
  v.setUint16(p, exp + 16383);
  v.setUint32(p + 2, rate * 2 ** (31 - exp));
};

const layoutOf = (kind: string, bits: number): Layout | null => {
  const size = Math.ceil(bits / 8),
    whole = size >= 1 && size <= 4;
  switch (kind) {
    case "NONE":
    case "twos":
      return whole ? { size, big: true } : null;
    case "sowt":
      return whole ? { size } : null;
    case "raw ":
      return size === 1 ? { size, unsigned: true } : null;
    case "in24":
      return { size: 3, big: true };
    case "in32":
      return { size: 4, big: true };
    case "fl32":
    case "FL32":
      return { size: 4, float: true, big: true };
    case "fl64":
    case "FL64":
      return { size: 8, float: true, big: true };
    default:
      return null;
  }
};

export const decodeAiff = (bytes: Uint8Array): Decoded => {
  if (!isAiff(bytes)) throw new Error("This is not an AIFF file.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length),
    end = bytes.length,
    packed = fourcc(bytes, 8) === "AIFC",
    found: FileMarker[] = [];
  let comm = -1,
    kind = "NONE",
    data = -1,
    dataSize = 0;
  for (let p = 12; p + 8 <= end; ) {
    const id = fourcc(bytes, p),
      at = p + 8;
    let size = view.getUint32(p + 4);
    // An interrupted recording leaves a size of zero, or one that is too large.
    if (id === "SSND" && (size < 8 || at + size > end)) size = end - at;
    const stop = Math.min(end, at + size);
    if (id === "COMM" && stop - at >= 18) {
      comm = at;
      if (packed && stop - at >= 22) kind = fourcc(bytes, at + 18);
    } else if (id === "SSND" && data < 0 && stop - at >= 8) {
      data = Math.min(stop, at + 8 + view.getUint32(at));
      dataSize = stop - data;
    } else if (id === "MARK" && stop - at >= 2)
      for (let q = at + 2; q + 7 <= stop; ) {
        const n = bytes[q + 6];
        found.push({
          at: view.getUint32(q + 2),
          name: decodeText(bytes.subarray(q + 7, Math.min(stop, q + 7 + n))),
        });
        q += 7 + n + (n & 1 ? 0 : 1);
      }
    p = at + size + (size & 1);
  }
  if (comm < 0 || data < 0) throw new Error("This AIFF file is damaged: it has no sound in it.");
  const count = view.getUint16(comm),
    stated = view.getUint32(comm + 2),
    rate = Math.round(readRate(view, comm + 8)),
    layout = layoutOf(kind, view.getUint16(comm + 6));
  if (!count || !(rate > 0 && rate <= 1e6)) throw new Error("This AIFF file is damaged.");
  if (!layout) throw new UnknownEncoding("This kind of AIFF file is not supported.");
  const there = Math.floor(dataSize / (layout.size * count)),
    frames = stated ? Math.min(stated, there) : there;
  return {
    channels: readPcm(bytes, data, frames, count, layout),
    rate,
    markers: found.filter((m) => m.at <= frames).sort((a, b) => a.at - b.at),
  };
};

const chunk = (id: string, body: Uint8Array, size = body.length): Uint8Array => {
  const out = new Uint8Array(8 + body.length);
  out.set(new TextEncoder().encode(id));
  new DataView(out.buffer).setUint32(4, size);
  out.set(body, 8);
  return out;
};

const markChunk = (markers: FileMarker[]): Uint8Array => {
  if (!markers.length) return new Uint8Array();
  const count = new Uint8Array(2);
  new DataView(count.buffer).setUint16(0, markers.length);
  return chunk(
    "MARK",
    join([
      count,
      ...markers.map((m, i) => {
        // The length has to fit in one byte. Cutting a letter in half would spoil the whole name.
        let name = new TextEncoder().encode(m.name);
        for (let s = m.name; name.length > 254; name = new TextEncoder().encode(s))
          s = s.slice(0, -1);
        const out = new Uint8Array(7 + name.length + (name.length & 1 ? 0 : 1)),
          v = new DataView(out.buffer);
        v.setUint16(0, i + 1);
        v.setUint32(2, m.at);
        out[6] = name.length;
        out.set(name, 7);
        return out;
      }),
    ]),
  );
};

export const encodeAiff = async (
  channels: Float32Array[],
  rate: number,
  {
    depth,
    dither = false,
    markers = [],
  }: { depth: 16 | 24; dither?: boolean; markers?: FileMarker[] },
  tick: Tick,
): Promise<Uint8Array> => {
  const frames = channels[0].length,
    size = (frames * channels.length * depth) / 8,
    comm = new DataView(new ArrayBuffer(18));
  comm.setUint16(0, channels.length);
  comm.setUint32(2, frames);
  comm.setUint16(6, depth);
  writeRate(comm, 8, rate);
  const head = join([
      new TextEncoder().encode("FORM\0\0\0\0AIFF"),
      chunk("COMM", new Uint8Array(comm.buffer)),
      markChunk(markers.slice(0, 65535)),
      chunk("SSND", new Uint8Array(8), size + 8),
    ]),
    total = head.length + size + (size & 1);
  if (total > 0xffffffff)
    throw new Error("This is too long for an AIFF file. Export a shorter part, or choose FLAC.");
  const out = new Uint8Array(total),
    view = new DataView(out.buffer);
  out.set(head);
  view.setUint32(4, total - 8);
  await writePcm(view, head.length, channels, depth, true, dither, tick);
  return out;
};

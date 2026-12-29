/** MP3, encoded by lamejs. That library is LGPL, so it is loaded as a file of its own that can be replaced. */
import type { Tick } from "./pace";
import { join, quantize, type Tags } from "./pcm";

export const MP3_BITRATES = [96, 112, 128, 160, 192, 224, 256, 320];
export const MP3_RATES = [32000, 44100, 48000];

/** An ID3v2.3 header. Text is UTF-16, because older players do not read UTF-8 there. */
const id3 = (tags: Tags): Uint8Array => {
  const fields = (
    [
      ["TIT2", tags.title],
      ["TPE1", tags.artist],
      ["TALB", tags.album],
    ] as const
  ).flatMap(([id, value]) => {
    if (!value) return [];
    const out = new Uint8Array(13 + value.length * 2),
      view = new DataView(out.buffer);
    out.set(new TextEncoder().encode(id));
    view.setUint32(4, out.length - 10);
    out[10] = 1;
    view.setUint16(11, 0xfeff, true);
    for (let i = 0; i < value.length; i++) view.setUint16(13 + i * 2, value.charCodeAt(i), true);
    return [out];
  });
  if (!fields.length) return new Uint8Array();
  const size = fields.reduce((n, f) => n + f.length, 0),
    // Seven bits per byte, so that the size never looks like the start of sound.
    seven = [21, 14, 7, 0].map((s) => (size >> s) & 127);
  return join([Uint8Array.of(0x49, 0x44, 0x33, 3, 0, 0, ...seven), ...fields]);
};

const CHUNK = 1152 * 8;
export const encodeMp3 = async (
  channels: Float32Array[],
  rate: number,
  { bitrate, dither = false, tags = {} }: { bitrate: number; dither?: boolean; tags?: Tags },
  tick: Tick,
): Promise<Uint8Array> => {
  if (!MP3_RATES.includes(rate))
    throw new Error(`MP3 files cannot have a sample rate of ${rate} Hz. Choose 44100 or 48000 Hz.`);
  if (!MP3_BITRATES.includes(bitrate))
    throw new Error(`MP3 files cannot have a bitrate of ${bitrate} kbps. Choose 96 to 320.`);
  const { Mp3Encoder } = await import("@breezystack/lamejs"),
    encoder = new Mp3Encoder(channels.length, rate, bitrate),
    frames = channels[0].length,
    parts = [id3(tags)],
    ints = new Int32Array(CHUNK);
  for (let from = 0; from < frames; from += CHUNK) {
    const to = Math.min(frames, from + CHUNK),
      [left, right] = channels.map((data) => {
        quantize(data, from, to, 16, dither, ints);
        return Int16Array.from(ints.subarray(0, to - from));
      });
    // The encoder reuses its output array.
    parts.push(new Uint8Array(encoder.encodeBuffer(left, right)));
    await tick(to / frames);
  }
  parts.push(new Uint8Array(encoder.flush()));
  return join(parts);
};

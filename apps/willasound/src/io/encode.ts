/** Turning finished sound into a file. */
import { encodeAiff } from "./aiff";
import { encodeFlac } from "./flac";
import { encodeMp3, MP3_BITRATES, MP3_RATES } from "./mp3";
import { pacer } from "./pace";
import type { FileMarker, Tags } from "./pcm";
import { encodeWav, type WavDepth } from "./wav";

export type { FileMarker, Tags } from "./pcm";
export type FormatId = "wav" | "aiff" | "flac" | "mp3";
export interface Format {
  id: FormatId;
  name: string;
  /** Without a dot. */
  ext: string;
  /** Bits per sample to choose from. 32 is floating point. The first is the best default. */
  depths?: WavDepth[];
  /** Kilobits per second to choose from. */
  bitrates?: number[];
  /** The only sample rates the format can have. Not set means any. */
  rates?: number[];
  /** Whether title, artist and album are kept. */
  tags: boolean;
  /** Whether markers are kept. */
  markers: boolean;
}
export const FORMATS: Format[] = [
  { id: "wav", name: "WAV", ext: "wav", depths: [24, 16, 32], tags: false, markers: true },
  { id: "aiff", name: "AIFF", ext: "aiff", depths: [24, 16], tags: false, markers: true },
  { id: "flac", name: "FLAC", ext: "flac", depths: [24, 16], tags: true, markers: false },
  {
    id: "mp3",
    name: "MP3",
    ext: "mp3",
    bitrates: MP3_BITRATES,
    rates: MP3_RATES,
    tags: true,
    markers: false,
  },
];

export interface EncodeOptions {
  format: FormatId;
  depth?: WavDepth;
  /** In kbps, for MP3. */
  bitrate?: number;
  /** Adds very quiet noise that hides rounding. Has no effect on 32-bit files. */
  dither?: boolean;
  tags?: Tags;
  /** Positions are samples from the start of `channels`. */
  markers?: FileMarker[];
}

/** Encodes one or two channels of equal length. Pauses often, so the window keeps responding. */
export const encodeAudio = async (
  channels: Float32Array[],
  rate: number,
  { format, depth = 24, bitrate = 192, dither, tags, markers = [] }: EncodeOptions,
  onProgress?: (done: number) => void,
): Promise<Uint8Array> => {
  const tick = pacer(onProgress),
    // Only WAV has 32-bit samples.
    whole = depth === 16 ? 16 : 24,
    inside = markers
      .map((m) => ({ at: Math.round(m.at), name: m.name }))
      .filter((m) => m.at >= 0 && m.at <= channels[0].length);
  switch (format) {
    case "wav":
      return encodeWav(channels, rate, { depth, dither, markers: inside }, tick);
    case "aiff":
      return encodeAiff(channels, rate, { depth: whole, dither, markers: inside }, tick);
    case "flac":
      return encodeFlac(channels, rate, { depth: whole, dither, tags }, tick);
    case "mp3":
      return encodeMp3(channels, rate, { bitrate, dither, tags }, tick);
  }
};

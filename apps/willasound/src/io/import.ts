/** Turning files into sound at the session's sample rate. */
import { resampleAsync } from "../dsp/jobs";
import { decodeAiff, isAiff } from "./aiff";
import { type Decoded, type FileMarker, UnknownEncoding } from "./pcm";
import { decodeWav, isWav } from "./wav";

export const IMPORT_EXTENSIONS = [
  "wav",
  "aif",
  "aiff",
  "mp3",
  "flac",
  "ogg",
  "opus",
  "m4a",
  "aac",
  "webm",
  "mp4",
];

const H = Math.SQRT1_2;
/** How much of each channel goes to the left and right, by channel count. The bass channel is left out, as usual. */
const FOLD: Record<number, [number, number][]> = {
  3: [
    [1, 0],
    [0, 1],
    [H, H],
  ],
  4: [
    [1, 0],
    [0, 1],
    [H, 0],
    [0, H],
  ],
  5: [
    [1, 0],
    [0, 1],
    [H, H],
    [H, 0],
    [0, H],
  ],
  6: [
    [1, 0],
    [0, 1],
    [H, H],
    [0, 0],
    [H, 0],
    [0, H],
  ],
  7: [
    [1, 0],
    [0, 1],
    [H, H],
    [0, 0],
    [0.5, 0.5],
    [H, 0],
    [0, H],
  ],
  8: [
    [1, 0],
    [0, 1],
    [H, H],
    [0, 0],
    [H, 0],
    [0, H],
    [H, 0],
    [0, H],
  ],
};
/** Mixes surround sound down to stereo. Mono and stereo come back as they are. */
export const toStereo = (channels: Float32Array[]): Float32Array[] => {
  const count = channels.length;
  if (count <= 2) return channels;
  // Anything larger is most likely a recording of separate inputs: share them out over both sides.
  const even = 1 / Math.ceil(count / 2),
    fold = FOLD[count] ?? channels.map((_, c) => (c % 2 ? [0, even] : [even, 0])),
    out = [0, 1].map(() => new Float32Array(channels[0].length));
  channels.forEach((data, c) => {
    out.forEach((to, side) => {
      const gain = fold[c][side];
      if (gain) for (let i = 0; i < data.length; i++) to[i] += data[i] * gain;
    });
  });
  return out;
};

/** The formats read here, at their own sample rate. Null means that the browser has to try. */
const decodeOwn = (bytes: Uint8Array): Decoded | null => {
  try {
    return isWav(bytes) ? decodeWav(bytes) : isAiff(bytes) ? decodeAiff(bytes) : null;
  } catch (e) {
    if (e instanceof UnknownEncoding) return null;
    throw e;
  }
};

const decodeInBrowser = async (bytes: Uint8Array, rate: number): Promise<Float32Array[]> => {
  // Decoding takes the memory away from its owner, so it gets a copy.
  const audio = await new OfflineAudioContext(2, 1, rate).decodeAudioData(
    bytes.slice().buffer as ArrayBuffer,
  );
  return Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c));
};

export const importAudio = async (
  name: string,
  bytes: Uint8Array,
  rate: number,
): Promise<{ channels: Float32Array[]; markers: FileMarker[] }> => {
  let own: Decoded | null;
  try {
    own = decodeOwn(bytes);
  } catch (e) {
    throw new Error(`"${name}" could not be opened. ${e instanceof Error ? e.message : e}`);
  }
  let channels: Float32Array[],
    markers: FileMarker[] = [];
  if (own) {
    channels = toStereo(own.channels);
    markers = own.markers;
    if (own.rate !== rate && channels[0].length) {
      const ratio = rate / own.rate;
      channels = await resampleAsync(channels, own.rate, rate);
      markers = markers.map((m) => ({
        ...m,
        at: Math.min(channels[0].length, Math.round(m.at * ratio)),
      }));
    }
  } else {
    try {
      channels = toStereo(await decodeInBrowser(bytes, rate));
    } catch {
      throw new Error(
        `"${name}" could not be opened. It may be damaged, or of a kind this computer cannot read. Convert it to WAV and import that.`,
      );
    }
  }
  if (!channels[0]?.length) throw new Error(`"${name}" has no sound in it.`);
  return { channels, markers };
};

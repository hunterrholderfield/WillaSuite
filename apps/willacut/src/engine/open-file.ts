import {
  ADTS,
  AudioSampleSink,
  CustomSource,
  EncodedPacketSink,
  FLAC,
  Input,
  type InputAudioTrack,
  type InputVideoTrack,
  MATROSKA,
  MP3,
  MP4,
  MPEG_TS,
  OGG,
  QTFF,
  VideoSampleSink,
  WAVE,
  WEBM,
} from "mediabunny";
import type { MediaKind } from "../core/types";
import { desktop, type MediaFile } from "./files";

/** Everything except HLS, whose playlists would fetch other files. */
const FORMATS = [MP4, QTFF, MATROSKA, WEBM, WAVE, OGG, FLAC, MP3, ADTS, MPEG_TS];

const CODEC_NAMES: Record<string, string> = {
  avc: "H.264",
  hevc: "HEVC (H.265)",
  vp8: "VP8",
  vp9: "VP9",
  av1: "AV1",
  prores: "ProRes",
  aac: "AAC",
  mp3: "MP3",
  opus: "Opus",
  vorbis: "Vorbis",
  flac: "FLAC",
  ac3: "Dolby Digital",
  eac3: "Dolby Digital Plus",
  dts: "DTS",
  truehd: "Dolby TrueHD",
};
const codecName = async (t: InputVideoTrack | InputAudioTrack) => {
  const codec = await t.getCodec();
  if (codec) return CODEC_NAMES[codec] ?? codec.toUpperCase();
  const id = await t.getInternalCodecId();
  return typeof id === "string" ? `"${id}"` : "an unknown codec";
};

const BLOCK = 1 << 19;
const MAX_BLOCKS = 64;

/** Reads a file in aligned blocks, keeps the recent ones, and fetches ahead of sequential reads. */
export function blockReader(file: MediaFile) {
  const blocks = new Map<number, Promise<Uint8Array>>();
  const load = (i: number) => {
    const hit = blocks.get(i);
    const block = hit ?? file.read(i * BLOCK, Math.min(file.size, (i + 1) * BLOCK));
    blocks.delete(i);
    blocks.set(i, block);
    if (!hit) {
      block.catch(() => blocks.get(i) === block && blocks.delete(i));
      if (blocks.size > MAX_BLOCKS) blocks.delete(blocks.keys().next().value!);
    }
    return block;
  };
  return async (start: number, end: number): Promise<Uint8Array> => {
    if (end - start > (BLOCK * MAX_BLOCKS) / 4) return file.read(start, end);
    const first = Math.floor(start / BLOCK);
    const last = Math.floor((end - 1) / BLOCK);
    const sequential = blocks.has(first - 1);
    const parts = await Promise.all(
      Array.from({ length: last - first + 1 }, (_, i) => load(first + i)),
    );
    if (sequential && (last + 1) * BLOCK < file.size) load(last + 1).catch(() => {});
    // Always a copy, because the caller may keep a few bytes for long and a view would pin the block.
    const out = new Uint8Array(end - start);
    parts.forEach((part, i) => {
      const at = (first + i) * BLOCK;
      const from = Math.max(start, at);
      out.set(part.subarray(from - at, Math.min(end, at + part.length) - at), from - start);
    });
    return out;
  };
}

/** Pictures larger than this are kept smaller in memory. */
const MAX_IMAGE_SIDE = 4096;

type Sniffed = { image: string } | { unsupported: string } | null;

/** Recognises files by their first bytes, because names lie. */
export function sniff(b: Uint8Array): Sniffed {
  const text = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0x89 && text(1, 4) === "PNG") return { image: "PNG" };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { image: "JPEG" };
  if (text(0, 4) === "GIF8") return { image: "GIF" };
  if (text(0, 2) === "BM" && b[6] === 0 && b[7] === 0) return { image: "BMP" };
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return { image: "WebP" };
  if (text(4, 8) === "ftyp") {
    const brand = text(8, 12);
    if (/^avi[fs]$/.test(brand)) return { image: "AVIF" };
    if (/^(hei[cxms]|hev[cx]|mif1|msf1)$/.test(brand)) return { image: "HEIC" };
  }
  if (text(0, 4) === "II*\0" || text(0, 4) === "MM\0*") return { image: "TIFF" };
  if (text(0, 4) === "RIFF" && text(8, 12) === "AVI ") return { unsupported: "an AVI" };
  if (b[0] === 0x30 && b[1] === 0x26 && b[2] === 0xb2 && b[3] === 0x75)
    return { unsupported: "a Windows Media" };
  if (text(0, 3) === "FLV") return { unsupported: "a Flash Video" };
  if (text(0, 4) === "FORM" && text(8, 11) === "AIF") return { unsupported: "an AIFF" };
  return null;
}

let serial = 0;

/** A media file that has been opened and understood. Times are in seconds from its start. */
export class OpenFile {
  /** Different for every opened file, also when it replaces one with the same media id. */
  readonly serial = ++serial;
  kind: MediaKind = "image";
  duration = 0;
  width = 0;
  height = 0;
  fps = 0;
  hasAudio = false;
  /** What is wrong with the file although it can be used. */
  warning: string | null = null;
  /** The container's own time at the start of the file. Broadcast files do not start at 0. */
  origin = 0;
  /** Frames need turning before they can be shown. */
  turned = false;
  video: VideoSampleSink | null = null;
  packets: EncodedPacketSink | null = null;
  audio: AudioSampleSink | null = null;
  closed = false;
  #input: Input | null = null;
  #image: Promise<ImageBitmap> | null = null;
  #rate: Promise<number> | null = null;

  private constructor(readonly file: MediaFile) {}

  static async open(file: MediaFile): Promise<OpenFile> {
    const it = new OpenFile(file);
    try {
      await it.#open();
      return it;
    } catch (e) {
      it.close();
      throw e;
    }
  }

  async #open() {
    const { file } = this;
    if (!file.size) throw new Error(`${file.name} is empty.`);
    const kind = sniff(await file.read(0, Math.min(file.size, 64)));
    if (kind && "image" in kind) return this.#openImage(kind.image);
    if (kind)
      throw new Error(
        `${file.name} is ${kind.unsupported} file, which WillaCut cannot read. Convert it to MP4, WebM or WAV first.`,
      );

    const input = new Input({
      formats: FORMATS,
      source: new CustomSource({
        getSize: () => file.size,
        read: blockReader(file),
        handleUnhandledError: () => {},
      }),
    });
    this.#input = input;
    if (!(await input.canRead()))
      throw new Error(`${file.name} is not a video, sound or picture that WillaCut can read.`);
    let video: InputVideoTrack | null;
    let audio: InputAudioTrack | null;
    try {
      video = await input.getPrimaryVideoTrack();
      audio = await input.getPrimaryAudioTrack();
    } catch {
      throw new Error(`${file.name} is damaged or incomplete, so it cannot be opened.`);
    }
    if (!video && !audio) throw new Error(`${file.name} has no picture or sound in it.`);

    const decodes = (t: InputVideoTrack | InputAudioTrack) => t.canDecode().catch(() => false);
    if (video && !(await decodes(video)))
      throw new Error(await cannotDecode(file.name, video, "video"));
    if (audio && !(await decodes(audio))) {
      const message = await cannotDecode(file.name, audio, "sound");
      if (!video) throw new Error(message);
      this.warning = `${message} It was added without sound.`;
      audio = null;
    }

    const firstVideo = video ? await video.getFirstTimestamp() : Number.POSITIVE_INFINITY;
    const firstAudio = audio ? await audio.getFirstTimestamp() : Number.POSITIVE_INFINITY;
    // The first frame marks the start, unless the sound really begins well before the picture.
    this.origin = Math.max(
      0,
      video && firstVideo - firstAudio < 0.1 ? firstVideo : Math.min(firstVideo, firstAudio),
    );
    const endVideo = video ? (await video.computeDuration()) - this.origin : 0;
    const endAudio = audio ? (await audio.computeDuration()) - this.origin : 0;
    // Sound often runs a few milliseconds longer than the picture, which would add a frozen frame.
    this.duration = video && endAudio - endVideo < 0.25 ? endVideo : Math.max(endVideo, endAudio);
    if (!(this.duration > 0)) throw new Error(`${file.name} has no picture or sound in it.`);

    this.kind = video ? "video" : "audio";
    if (video) {
      this.width = await video.getDisplayWidth();
      this.height = await video.getDisplayHeight();
      this.turned = (await video.getRotation()) !== 0 || (await video.getFlip());
      const rate = await video.computeFrameRateMetrics({ targetPacketCount: 256 });
      const fps = rate.bestGuessFrameRate;
      this.fps = Number.isFinite(fps) && fps > 0 ? fps : 1 / this.duration;
      this.video = new VideoSampleSink(video);
      this.packets = new EncodedPacketSink(video);
    }
    if (audio) this.audio = new AudioSampleSink(audio);
    this.hasAudio = !!audio;
  }

  async #openImage(format: string) {
    if (this.file.size > 500e6) throw new Error(`${this.file.name} is too large for a picture.`);
    try {
      // Kept until first use, which usually follows at once.
      this.#image = this.#decodeImage();
      await this.#image;
    } catch {
      throw new Error(
        format === "HEIC" || format === "TIFF"
          ? `This computer cannot open ${format} pictures. Save ${this.file.name} as JPEG or PNG first.`
          : `${this.file.name} is damaged or incomplete, so it cannot be opened.`,
      );
    }
  }

  async #decodeImage(): Promise<ImageBitmap> {
    const bytes = await this.file.read(0, this.file.size);
    const full = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]));
    this.width = full.width;
    this.height = full.height;
    const k = MAX_IMAGE_SIDE / Math.max(full.width, full.height);
    if (k >= 1) return full;
    try {
      return await createImageBitmap(full, {
        resizeWidth: Math.round(full.width * k),
        resizeHeight: Math.round(full.height * k),
        resizeQuality: "high",
      });
    } finally {
      full.close();
    }
  }

  /** The decoded picture of an image file. Owned by this file: do not close it. */
  image(): Promise<ImageBitmap> {
    this.#image ??= this.#decodeImage();
    return this.#image;
  }

  /** Frees a decoded picture. It is decoded again when needed. */
  dropImage() {
    this.#image?.then((b) => b.close()).catch(() => {});
    this.#image = null;
  }

  /** Samples per second of the decoded sound, which can differ from what the file says. */
  audioRate(): Promise<number> {
    this.#rate ??= (async () => {
      const samples = this.audio!.samples();
      const { value } = await samples.next();
      const rate = value ? value.sampleRate : 48000;
      value?.close();
      await samples.return();
      return rate;
    })();
    return this.#rate;
  }

  close() {
    this.closed = true;
    this.#input?.dispose();
    this.dropImage();
  }
}

async function cannotDecode(
  name: string,
  track: InputVideoTrack | InputAudioTrack,
  what: "video" | "sound",
) {
  const help =
    desktop && navigator.userAgent.includes("Linux")
      ? "Install the GStreamer codec packages for your system, or convert the file."
      : "Convert the file to H.264 or VP9 first.";
  return `This computer cannot decode the ${await codecName(track)} ${what} in ${name}.${what === "video" ? ` ${help}` : ""}`;
}

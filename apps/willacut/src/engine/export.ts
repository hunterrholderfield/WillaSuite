import {
  type AudioCodec,
  AudioSample,
  AudioSampleSource,
  canEncodeAudio,
  canEncodeVideo,
  MovOutputFormat,
  Mp4OutputFormat,
  Output,
  Quality,
  StreamTarget,
  type StreamTargetChunk,
  type VideoCodec,
  VideoSample,
  VideoSampleSource,
  WavOutputFormat,
  WebMOutputFormat,
} from "mediabunny";
import { clipEnd, toSeconds } from "../core/time";
import type { Project, Sequence } from "../core/types";
import { get } from "../state/store";
import { Compositor, loadFonts } from "./compositor";
import { Pictures } from "./decoders";
import { openSink, type Sink, writeWhole } from "./files";
import { media } from "./media";
import { heardParts, MIX_RATE, mixdown } from "./mixdown";
import type { Stereo } from "./pcm";

export type Format = "mp4" | "webm" | "mov" | "wav" | "png";
export interface FormatDef {
  id: Format;
  label: string;
  hint: string;
  ext: string;
  mime: string;
}
export const FORMATS: FormatDef[] = [
  {
    id: "mp4",
    label: "MP4 video",
    hint: "Plays almost everywhere. The best choice for sharing.",
    ext: "mp4",
    mime: "video/mp4",
  },
  {
    id: "webm",
    label: "WebM video",
    hint: "Small files for websites.",
    ext: "webm",
    mime: "video/webm",
  },
  {
    id: "mov",
    label: "MOV video",
    hint: "For other editing apps and Apple software.",
    ext: "mov",
    mime: "video/quicktime",
  },
  {
    id: "wav",
    label: "WAV sound",
    hint: "Only the sound, without loss.",
    ext: "wav",
    mime: "audio/wav",
  },
  {
    id: "png",
    label: "PNG picture",
    hint: "One frame as a picture.",
    ext: "png",
    mime: "image/png",
  },
];

export interface ExportSettings {
  format: Format;
  /** Output height in px. The width follows the sequence's shape. */
  height: number;
  quality: "small" | "good" | "best";
  /** Frames: first, and one past the last. For `png`, only the first is used. */
  from: number;
  to: number;
  captions: boolean;
}

type VideoFormat = "mp4" | "mov" | "webm";
const isVideo = (f: Format): f is VideoFormat => f !== "wav" && f !== "png";

/** In order of preference. */
const VIDEO: Record<VideoFormat, VideoCodec[]> = {
  mp4: ["avc", "hevc"],
  mov: ["avc", "hevc"],
  webm: ["vp9", "vp8", "av1"],
};
const AUDIO: Record<VideoFormat, AudioCodec[]> = {
  mp4: ["aac", "opus"],
  mov: ["aac", "pcm-s16"],
  webm: ["opus", "vorbis"],
};

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
function sizeOf(seq: Sequence, s: ExportSettings) {
  const height = even(s.height);
  return { width: even((height * seq.width) / seq.height), height };
}

const fpsOf = (seq: Sequence) => seq.rate[0] / seq.rate[1];
const SOUND_BITS = { small: 128_000, good: 192_000, best: 256_000 };

/** Bits per second. Newer codecs need fewer for the same picture. */
function videoBits(seq: Sequence, s: ExportSettings, codec: VideoCodec) {
  const { width, height } = sizeOf(seq, s);
  const perPixel = { small: 0.06, good: 0.13, best: 0.3 }[s.quality];
  const saving = codec === "avc" || codec === "vp8" ? 1 : 0.7;
  // Twice the frames do not need twice the bits, because they differ less.
  const rate = 30 * (fpsOf(seq) / 30) ** 0.7;
  return Math.round(Math.max(200_000, width * height * rate * perPixel * saving));
}

async function videoCodec(seq: Sequence, s: ExportSettings): Promise<VideoCodec | null> {
  if (!isVideo(s.format)) return null;
  for (const codec of VIDEO[s.format]) {
    const quality = new Quality({ bitrate: videoBits(seq, s, codec) });
    const options = { ...sizeOf(seq, s), quality, frameRate: fpsOf(seq) };
    if (await canEncodeVideo(codec, options).catch(() => false)) return codec;
  }
  return null;
}

async function audioCodec(s: ExportSettings): Promise<AudioCodec | null> {
  if (!isVideo(s.format)) return null;
  for (const codec of AUDIO[s.format]) {
    if (codec.startsWith("pcm")) return codec;
    const quality = new Quality({ bitrate: SOUND_BITS[s.quality] });
    const options = { numberOfChannels: 2, sampleRate: MIX_RATE, quality };
    if (await canEncodeAudio(codec, options).catch(() => false)) return codec;
  }
  return null;
}

/** Null when this computer can make the format, otherwise a sentence saying why not. */
export async function whyNot(seq: Sequence, s: ExportSettings): Promise<string | null> {
  if (s.format === "png") return null;
  if (s.format === "wav")
    return heardParts(seq, s.from, s.to).length ? null : "There is no sound to export.";
  if (await videoCodec(seq, s)) return null;
  const { width, height } = sizeOf(seq, s);
  const at = `at ${width} by ${height}`;
  return s.format === "webm"
    ? `This computer cannot make VP9, VP8 or AV1 video ${at}. Try MP4 or a smaller size.`
    : `This computer cannot make H.264 or HEVC video ${at}. Try WebM or a smaller size.`;
}

/** A rough size in bytes, for display. */
export function estimateSize(seq: Sequence, s: ExportSettings): number {
  const { width, height } = sizeOf(seq, s);
  if (s.format === "png") return Math.round(width * height * 1.2);
  const seconds = toSeconds(seq.rate, Math.max(0, s.to - s.from));
  if (s.format === "wav") return Math.round(44 + seconds * MIX_RATE * 2 * wavBytes(s));
  const sound = heardParts(seq, s.from, s.to).length ? SOUND_BITS[s.quality] : 0;
  return Math.round(((videoBits(seq, s, VIDEO[s.format][0]) + sound) / 8) * seconds);
}
const wavBytes = (s: ExportSettings) => (s.quality === "best" ? 3 : 2);

/** Lets the window redraw and react. Unlike a timer, this is not slowed down in the background. */
const breathe = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(0);
  });

/** Draws frames at the size of the export. */
class Painter {
  readonly pictures = new Pictures();
  readonly unread = new Set<string>();
  #compositor = new Compositor();
  #out = document.createElement("canvas");

  constructor(
    readonly project: Project,
    readonly seq: Sequence,
    readonly s: ExportSettings,
  ) {
    if (!this.#compositor.available)
      throw new Error("Exporting needs WebGL 2. Updating the graphics driver usually brings it.");
    this.pictures.onError = (file) => this.unread.add(file.file.name);
    Object.assign(this.#out, sizeOf(seq, s));
  }

  async paint(frame: number): Promise<HTMLCanvasElement> {
    const { seq, s, project } = this;
    const lookup = await this.pictures.load(seq, frame, 1);
    const { height, width } = this.#out;
    const compositor = this.#compositor;
    const scale = height / seq.height;
    compositor.render(seq, project.luts, frame, lookup, { scale, captions: s.captions });
    if (!compositor.available) throw new Error("The graphics card was reset. Try again.");
    const { canvas } = compositor;
    if (canvas.width === width && canvas.height === height) return canvas;
    this.#out.getContext("2d")!.drawImage(canvas, 0, 0, width, height);
    return this.#out;
  }

  close() {
    this.pictures.dispose();
    this.#compositor.dispose();
  }
}

/**
 * Writes the file at a path from `pickSavePath`. Resolves with warnings for the person. When
 * `signal` aborts, it removes the unfinished file and rejects with the signal's reason.
 */
export async function exportSequence(
  project: Project,
  seq: Sequence,
  s: ExportSettings,
  path: string,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<string[]> {
  signal.throwIfAborted();
  const { mime } = FORMATS.find((f) => f.id === s.format)!;
  const total = s.format === "png" ? 1 : s.to - s.from;
  if (total <= 0) throw new Error("There is nothing in this part of the sequence.");
  media.playing = true;
  try {
    await loadFonts(seq);
    signal.throwIfAborted();
    const warnings = missing(project, seq, s);
    onProgress(0, total);
    if (s.format === "png") {
      const painter = new Painter(project, seq, s);
      try {
        const canvas = await painter.paint(s.from);
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
        if (!blob) throw new Error("The picture could not be made at this size.");
        signal.throwIfAborted();
        await writeWhole(path, new Uint8Array(await blob.arrayBuffer()), mime);
      } finally {
        painter.close();
      }
      onProgress(1, 1);
      return [...warnings, ...unreadable(painter)];
    }
    const sink = await openSink(path, mime);
    try {
      warnings.push(...(await write(project, seq, s, sink, onProgress, signal)));
      signal.throwIfAborted();
      await sink.close();
      return warnings;
    } catch (e) {
      await sink.abort().catch(() => {});
      throw e;
    }
  } finally {
    media.playing = get().shuttle !== 0;
  }
}

async function write(
  project: Project,
  seq: Sequence,
  s: ExportSettings,
  sink: Sink,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<string[]> {
  const warnings: string[] = [];
  const total = s.to - s.from;
  const audible = heardParts(seq, s.from, s.to).length > 0;
  const target = new StreamTarget(
    new WritableStream<StreamTargetChunk>({ write: (c) => sink.write(c.position, c.data) }),
    { chunked: true, chunkSize: 4 << 20 },
  );
  const seconds = toSeconds(seq.rate, total);
  const format = {
    mp4: () => new Mp4OutputFormat({ fastStart: false }),
    mov: () => new MovOutputFormat({ fastStart: false }),
    webm: () => new WebMOutputFormat(),
    wav: () => new WavOutputFormat({ large: seconds * MIX_RATE * 2 * wavBytes(s) > 4e9 }),
  }[s.format as Exclude<Format, "png">]();
  const output = new Output({ format, target });

  let video: VideoSampleSource | null = null;
  let painter: Painter | null = null;
  let audio: AudioSampleSource | null = null;
  let sound: AsyncGenerator<Stereo> | null = null;
  try {
    if (isVideo(s.format)) {
      const codec = await videoCodec(seq, s);
      if (!codec) throw new Error((await whyNot(seq, s)) ?? "This format cannot be made.");
      if (codec === "hevc")
        warnings.push(
          "This computer cannot make H.264 video at this size, so the file uses HEVC. Some older devices cannot play it.",
        );
      if (codec === "av1")
        warnings.push("The file uses AV1 video, which some older devices cannot play.");
      video = new VideoSampleSource({
        codec,
        quality: new Quality({ bitrate: videoBits(seq, s, codec), bitrateMode: "variable" }),
      });
      output.addVideoTrack(video, { frameRate: fpsOf(seq) });
      painter = new Painter(project, seq, s);
      const audioAs = audible ? await audioCodec(s) : null;
      if (audible && !audioAs)
        warnings.push("This computer cannot make sound for this format, so the file is silent.");
      if (audioAs === "opus" && s.format === "mp4")
        warnings.push(
          "This computer cannot make AAC sound, so the file uses Opus. Some players and Apple devices play it without sound.",
        );
      if (audioAs === "pcm-s16")
        warnings.push(
          "This computer cannot make AAC sound, so the sound is uncompressed and the file larger.",
        );
      if (audioAs)
        audio = new AudioSampleSource({
          codec: audioAs,
          quality: audioAs.startsWith("pcm")
            ? undefined
            : new Quality({ bitrate: SOUND_BITS[s.quality] }),
        });
    } else audio = new AudioSampleSource({ codec: s.quality === "best" ? "pcm-s24" : "pcm-s16" });
    if (audio) {
      output.addAudioTrack(audio);
      sound = mixdown(seq, s.from, s.to);
    }
    await output.start();

    /** Samples written. */
    let heard = 0;
    let loudest = 0;
    const nextSound = async () => {
      const piece = await sound!.next();
      if (piece.done) {
        sound = null;
        return;
      }
      const [left, right] = piece.value;
      const step = MIX_RATE;
      for (let i = 0; i < left.length; i += step) {
        signal.throwIfAborted();
        const n = Math.min(step, left.length - i);
        const data = new Float32Array(n * 2);
        data.set(left.subarray(i, i + n));
        data.set(right.subarray(i, i + n), n);
        for (let j = 0; j < data.length; j++) {
          const v = Math.abs(data[j]);
          if (v <= 1) continue;
          loudest = Math.max(loudest, v);
          data[j] = Math.sign(data[j]);
        }
        const sample = new AudioSample({
          data,
          format: "f32-planar",
          numberOfChannels: 2,
          sampleRate: MIX_RATE,
          timestamp: heard / MIX_RATE,
        });
        heard += n;
        await audio!.add(sample);
        sample.close();
      }
    };

    let rested = performance.now();
    for (let i = 0; video && painter && i < total; i++) {
      signal.throwIfAborted();
      const timestamp = toSeconds(seq.rate, i);
      // Sound goes first, because players want both close together in the file.
      while (sound && heard / MIX_RATE <= timestamp) await nextSound();
      const canvas = await painter.paint(s.from + i);
      const sample = new VideoSample(canvas, { timestamp, duration: toSeconds(seq.rate, 1) });
      try {
        await video.add(sample);
      } finally {
        sample.close();
      }
      onProgress(i + 1, total);
      if (performance.now() - rested > 40) {
        await breathe();
        rested = performance.now();
      }
    }
    while (sound) {
      signal.throwIfAborted();
      await nextSound();
      if (!video)
        onProgress(Math.min(total, Math.round((heard / MIX_RATE / seconds) * total)), total);
      await breathe();
    }
    signal.throwIfAborted();
    await output.finalize();
    if (loudest > 1.01)
      warnings.push(
        `The sound goes over the limit and is distorted in places. Lower the master volume by ${Math.ceil(20 * Math.log10(loudest))} dB to avoid it.`,
      );
    if (painter) warnings.push(...unreadable(painter));
    return warnings;
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  } finally {
    await sound?.return(undefined).catch(() => {});
    painter?.close();
  }
}

const list = (names: Iterable<string>) => {
  const all = [...names];
  return all.length > 4
    ? `${all.slice(0, 3).join(", ")} and ${all.length - 3} more`
    : all.join(", ");
};

const unreadable = (painter: Painter) =>
  painter.unread.size
    ? [`Parts of these files could not be read and may look wrong: ${list(painter.unread)}.`]
    : [];

/** Tells about files that are used in this part but not connected. */
function missing(project: Project, seq: Sequence, s: ExportSettings): string[] {
  const sound = s.format === "wav";
  const to = s.format === "png" ? s.from + 1 : s.to;
  const tracks = [...(sound ? [] : seq.video), ...(s.format === "png" ? [] : seq.audio)];
  const names = new Set<string>();
  for (const track of tracks)
    for (const clip of track.muted ? [] : track.clips) {
      if (!clip.enabled || !clip.mediaId || media.has(clip.mediaId)) continue;
      if (clip.start < to && clipEnd(clip) > s.from)
        names.add(project.media.find((m) => m.id === clip.mediaId)?.name ?? clip.name);
    }
  return names.size ? [`These files are missing, so their clips are empty: ${list(names)}.`] : [];
}

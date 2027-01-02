import { type AsyncZippable, strToU8, zip } from "fflate";
import { applyPalette, GIFEncoder, quantize } from "gifenc";
import {
  AudioBufferSource,
  type AudioCodec,
  BufferTarget,
  CanvasSource,
  canEncodeAudio,
  canEncodeVideo,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  type VideoCodec,
  WebMOutputFormat,
} from "mediabunny";
import type { Project } from "../core/types";
import { mixdown } from "./audio";
import type { MediaStore } from "./media";
import { frameKey, Painter } from "./render";
import { frameSvg } from "./svg";

export type Format = "mp4" | "webm" | "gif" | "frames" | "sheet" | "png" | "svg";

export const FORMATS: { id: Format; label: string; hint: string; ext: string; mime: string }[] = [
  {
    id: "mp4",
    label: "MP4 video",
    hint: "Best for sharing. Plays almost anywhere.",
    ext: "mp4",
    mime: "video/mp4",
  },
  {
    id: "webm",
    label: "WebM video",
    hint: "For the web. Can keep transparency.",
    ext: "webm",
    mime: "video/webm",
  },
  {
    id: "gif",
    label: "Animated GIF",
    hint: "Short loops. No sound.",
    ext: "gif",
    mime: "image/gif",
  },
  {
    id: "frames",
    label: "PNG frames",
    hint: "Every frame, lossless, in a zip.",
    ext: "zip",
    mime: "application/zip",
  },
  {
    id: "sheet",
    label: "Sprite sheet",
    hint: "For games. One picture and a list of frames, in a zip.",
    ext: "zip",
    mime: "application/zip",
  },
  { id: "png", label: "This frame as PNG", hint: "One picture.", ext: "png", mime: "image/png" },
  {
    id: "svg",
    label: "This frame as SVG",
    hint: "Opens in WillaDraw.",
    ext: "svg",
    mime: "image/svg+xml",
  },
];

export interface ExportSettings {
  format: Format;
  scale: number;
  transparent: boolean;
  /** First frame, and one past the last. */
  range: [number, number];
  /** For single pictures. */
  frame: number;
}

/** Video encoders need even sizes. */
export function outputSize(
  p: Pick<Project, "width" | "height">,
  s: Pick<ExportSettings, "format" | "scale">,
): [number, number] {
  const even = s.format === "mp4" || s.format === "webm";
  const f = (v: number) =>
    even ? Math.max(2, Math.round((v * s.scale) / 2) * 2) : Math.max(1, Math.round(v * s.scale));
  return [f(p.width), f(p.height)];
}

/** Stretches of frames that look the same. */
export function runs(p: Project, [from, to]: [number, number]): { at: number; length: number }[] {
  const out: { at: number; length: number; key: string }[] = [];
  for (let f = from; f < to; f++) {
    const key = frameKey(p, f);
    const last = out.at(-1);
    if (last?.key === key) last.length++;
    else out.push({ at: f, length: 1, key });
  }
  return out.map(({ at, length }) => ({ at, length }));
}

/** How to lay out `count` pictures in a sheet that is close to square. */
export function sheetGrid(count: number, w: number, h: number) {
  const columns = Math.min(count, Math.max(1, Math.round(Math.sqrt((count * h) / w))));
  const rows = Math.ceil(count / columns);
  return { columns, rows, width: columns * w, height: rows * h };
}
/** The largest side a picture can have in every system's web view. */
const MAX_SIDE = 16384;
const MAX_PIXELS = 200e6;

const VIDEO_CODECS = { mp4: ["avc", "hevc"], webm: ["vp9", "vp8", "av1"] } satisfies Record<
  string,
  VideoCodec[]
>;
const AUDIO_CODECS = { mp4: ["aac", "opus"], webm: ["opus"] } satisfies Record<
  string,
  AudioCodec[]
>;

/** The codec to use for a video format on this system, or null when it cannot make that format. */
export async function videoCodec(
  format: "mp4" | "webm",
  width: number,
  height: number,
): Promise<VideoCodec | null> {
  if (typeof VideoEncoder === "undefined") return null;
  for (const c of VIDEO_CODECS[format])
    if (await canEncodeVideo(c, { width, height, quality: QUALITY_HIGH })) return c;
  return null;
}

async function audioCodec(format: "mp4" | "webm"): Promise<AudioCodec | null> {
  if (typeof AudioEncoder === "undefined") return null;
  for (const c of AUDIO_CODECS[format])
    if (await canEncodeAudio(c, { numberOfChannels: 2, sampleRate: 48000, quality: QUALITY_HIGH }))
      return c;
  return null;
}

export interface ExportResult {
  data: Uint8Array;
  warnings: string[];
}

const toPng = (canvas: HTMLCanvasElement) =>
  new Promise<Uint8Array>((resolve, reject) =>
    canvas.toBlob(
      (b) =>
        b
          ? b.arrayBuffer().then((x) => resolve(new Uint8Array(x)), reject)
          : reject(new Error("Could not write a PNG.")),
      "image/png",
    ),
  );
const pack = (files: AsyncZippable) =>
  new Promise<Uint8Array>((resolve, reject) => zip(files, (e, d) => (e ? reject(e) : resolve(d))));
const rest = () => new Promise((r) => setTimeout(r));
const fileName = (name: string) => name.replace(/[^\p{L}\p{N}_-]+/gu, "-") || "frame";

export async function exportProject(
  p: Project,
  media: MediaStore,
  s: ExportSettings,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<ExportResult> {
  const warnings: string[] = [];
  const transparent = s.transparent && s.format !== "mp4";
  if (s.format === "svg")
    return { data: strToU8(await frameSvg(p, s.frame, media, !transparent)), warnings };

  const [width, height] = outputSize(p, s);
  const painter = new Painter(media);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: s.format === "gif" });
  if (!ctx) throw new Error("There is not enough memory for a picture this large.");
  const draw = (frame: number) => {
    signal.throwIfAborted();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    painter.frame(ctx, p, frame, [width / p.width, 0, 0, height / p.height, 0, 0], !transparent);
  };
  const [from, to] = s.range;
  const total = to - from;

  if (s.format === "png") {
    draw(s.frame);
    return { data: await toPng(canvas), warnings };
  }

  if (s.format === "frames") {
    const files: AsyncZippable = {};
    const digits = Math.max(4, String(to).length);
    for (const run of runs(p, s.range)) {
      draw(run.at);
      const png = await toPng(canvas);
      for (let f = run.at; f < run.at + run.length; f++)
        files[`${fileName(p.name)}-${String(f + 1).padStart(digits, "0")}.png`] = [
          png,
          { level: 0 },
        ];
      onProgress(run.at + run.length - from, total);
    }
    return { data: await pack(files), warnings };
  }

  if (s.format === "sheet") {
    const list = runs(p, s.range);
    const grid = sheetGrid(list.length, width, height);
    if (Math.max(grid.width, grid.height) > MAX_SIDE || grid.width * grid.height > MAX_PIXELS)
      throw new Error(
        `The sheet would be ${grid.width} × ${grid.height} pixels, which is too large. Choose a smaller size or a shorter loop.`,
      );
    const sheet = document.createElement("canvas");
    sheet.width = grid.width;
    sheet.height = grid.height;
    const out = sheet.getContext("2d");
    if (!out) throw new Error("There is not enough memory for a picture this large.");
    const name = fileName(p.name);
    const frames = list.map((run, i) => {
      const x = (i % grid.columns) * width;
      const y = Math.floor(i / grid.columns) * height;
      draw(run.at);
      out.drawImage(canvas, x, y);
      return { x, y, width, height, duration: Math.round((run.length / p.fps) * 1000) };
    });
    const info = { image: `${name}.png`, width: grid.width, height: grid.height, frames };
    onProgress(1, 1);
    return {
      data: await pack({
        [`${name}.png`]: [await toPng(sheet), { level: 0 }],
        [`${name}.json`]: strToU8(`${JSON.stringify(info, null, 2)}\n`),
      }),
      warnings,
    };
  }

  if (s.format === "gif") {
    const gif = GIFEncoder();
    // GIF delays are whole hundredths of a second and players slow down anything under 2.
    const least = Math.ceil(p.fps / 50);
    let clock = 0;
    let skipped = 0;
    for (const run of runs(p, s.range)) {
      const length = run.length + skipped;
      if (length < least && run.at + run.length < to) {
        skipped = length;
        continue;
      }
      skipped = 0;
      draw(run.at);
      const { data } = ctx.getImageData(0, 0, width, height);
      const format = transparent ? "rgba4444" : "rgb565";
      const palette = quantize(data, 256, transparent ? { format, oneBitAlpha: true } : { format });
      const end = Math.round(((run.at + run.length - from) / p.fps) * 100);
      const clear = transparent ? palette.findIndex((c) => c[3] === 0) : -1;
      gif.writeFrame(applyPalette(data, palette, format), width, height, {
        palette,
        delay: Math.max(2, end - clock) * 10,
        ...(clear >= 0 ? { transparent: true, transparentIndex: clear } : {}),
        ...(transparent ? { dispose: 2 } : {}),
      });
      clock = end;
      onProgress(run.at + run.length - from, total);
      await rest();
    }
    gif.finish();
    return { data: gif.bytes(), warnings };
  }

  const codec = await videoCodec(s.format, width, height);
  if (!codec)
    throw new Error(
      "This system cannot encode that video format. Try another format or a smaller size.",
    );
  const target = new BufferTarget();
  const output = new Output({
    format:
      s.format === "mp4" ? new Mp4OutputFormat({ fastStart: "in-memory" }) : new WebMOutputFormat(),
    target,
  });
  const video = new CanvasSource(canvas, {
    codec,
    quality: QUALITY_HIGH,
    alpha: transparent ? "keep" : "discard",
  });
  output.addVideoTrack(video, { frameRate: p.fps });

  const mix = await mixdown(p, media, from / p.fps, to / p.fps);
  const sound = mix && (await audioCodec(s.format));
  let audio: AudioBufferSource | null = null;
  if (mix && sound) {
    audio = new AudioBufferSource({ codec: sound, quality: QUALITY_HIGH });
    output.addAudioTrack(audio);
    if (s.format === "mp4" && sound === "opus")
      warnings.push(
        "The sound uses Opus because this system cannot encode AAC. Some players, such as QuickTime, will play the video without sound.",
      );
  } else if (mix) warnings.push("The video has no sound because this system cannot encode it.");

  try {
    await output.start();
    // The two tracks are written together, because the file format interleaves them.
    const audioDone = audio && mix ? audio.add(mix).then(() => audio.close()) : Promise.resolve();
    audioDone.catch(() => {});
    for (let i = 0; i < total; i++) {
      draw(from + i);
      await video.add(i / p.fps, 1 / p.fps);
      onProgress(i + 1, total);
    }
    video.close();
    await audioDone;
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  }
  if (!target.buffer) throw new Error("The encoder returned nothing.");
  return { data: new Uint8Array(target.buffer), warnings };
}

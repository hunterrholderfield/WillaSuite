import { type AsyncZippable, zip } from "fflate";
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
import { mixdown } from "./audio";
import type { MediaStore } from "./media";
import { fontString, Renderer } from "./render";
import type { Project, Scene } from "./types";

export type Format = "mp4" | "webm" | "png-sequence" | "gif" | "png";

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
    id: "png-sequence",
    label: "PNG sequence",
    hint: "Every frame, lossless, in a zip.",
    ext: "zip",
    mime: "application/zip",
  },
  {
    id: "gif",
    label: "Animated GIF",
    hint: "Short loops. No sound.",
    ext: "gif",
    mime: "image/gif",
  },
  { id: "png", label: "Current frame", hint: "One PNG image.", ext: "png", mime: "image/png" },
];

export interface ExportSettings {
  format: Format;
  scale: number;
  transparent: boolean;
  /** Frames: [first, one past the last]. */
  range: [number, number];
  /** For the single-frame format. */
  frame: number;
}

/** Video encoders need even sizes. */
export function outputSize(
  scene: Scene,
  s: Pick<ExportSettings, "format" | "scale">,
): [number, number] {
  const even = s.format === "mp4" || s.format === "webm";
  const f = (v: number) =>
    even ? Math.max(2, Math.round((v * s.scale) / 2) * 2) : Math.max(1, Math.round(v * s.scale));
  return [f(scene.width), f(scene.height)];
}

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

/** Web fonts load on first use, so ask for every one before drawing the first frame. */
export async function loadFonts(project: Project) {
  const texts = project.scenes.flatMap((s) => s.layers.filter((l) => l.kind === "text"));
  await Promise.all(
    texts.map((l) => {
      const all = [l.props.text.value, ...l.props.text.keys.map((k) => k.v)].join("");
      return document.fonts.load(fontString(l, 20), all || "A").catch(() => []);
    }),
  );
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

export async function exportScene(
  project: Project,
  scene: Scene,
  media: MediaStore,
  s: ExportSettings,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<ExportResult> {
  const renderer = new Renderer(media);
  const canvas = document.createElement("canvas");
  const [width, height] = outputSize(scene, s);
  // An encoder-friendly size can differ from the rendered size by a pixel.
  const frameCanvas = document.createElement("canvas");
  frameCanvas.width = width;
  frameCanvas.height = height;
  const frameCtx = frameCanvas.getContext("2d", { willReadFrequently: s.format === "gif" })!;
  const warnings = new Set<string>();
  const transparent = s.transparent && s.format !== "mp4";
  if (!renderer.effectsAvailable)
    warnings.add("Effects were left out because WebGL is not available on this system.");

  const draw = async (frame: number) => {
    signal.throwIfAborted();
    for (const name of await renderer.prepare(project, scene, frame))
      warnings.add(`Some frames of ${name} did not load in time and may be wrong.`);
    renderer.render(canvas, project, scene, frame, {
      scale: s.scale,
      blurSamples: 16,
      transparent,
    });
    frameCtx.globalCompositeOperation = "copy";
    frameCtx.drawImage(canvas, 0, 0, width, height);
  };

  await loadFonts(project);
  const [from, to] = s.range;
  const total = to - from;

  if (s.format === "png") {
    await draw(s.frame);
    return { data: await toPng(frameCanvas), warnings: [...warnings] };
  }

  if (s.format === "png-sequence") {
    const files: AsyncZippable = {};
    const digits = Math.max(4, String(to).length);
    for (let i = 0; i < total; i++) {
      await draw(from + i);
      files[
        `${scene.name.replace(/[^\w-]+/g, "-")}-${String(from + i).padStart(digits, "0")}.png`
      ] = [await toPng(frameCanvas), { level: 0 }];
      onProgress(i + 1, total);
    }
    const data = await new Promise<Uint8Array>((resolve, reject) =>
      zip(files, (e, d) => (e ? reject(e) : resolve(d))),
    );
    return { data, warnings: [...warnings] };
  }

  if (s.format === "gif") {
    const gif = GIFEncoder();
    // GIF delays are whole hundredths of a second and players slow down anything under 2.
    const step = Math.max(1, Math.ceil(scene.fps / 50));
    let clock = 0;
    for (let i = 0; i < total; i += step) {
      await draw(from + i);
      const { data } = frameCtx.getImageData(0, 0, width, height);
      const format = transparent ? "rgba4444" : "rgb565";
      const palette = quantize(data, 256, transparent ? { format, oneBitAlpha: true } : { format });
      const end = Math.round((Math.min(total, i + step) / scene.fps) * 100);
      const clear = transparent ? palette.findIndex((c) => c[3] === 0) : -1;
      gif.writeFrame(applyPalette(data, palette, format), width, height, {
        palette,
        delay: Math.max(2, end - clock) * 10,
        ...(clear >= 0 ? { transparent: true, transparentIndex: clear, dispose: 2 } : {}),
      });
      clock = end;
      onProgress(Math.min(total, i + step), total);
      await new Promise((r) => setTimeout(r));
    }
    gif.finish();
    return { data: gif.bytes(), warnings: [...warnings] };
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
  const video = new CanvasSource(frameCanvas, {
    codec,
    quality: QUALITY_HIGH,
    alpha: transparent ? "keep" : "discard",
  });
  output.addVideoTrack(video, { frameRate: scene.fps });

  const mix = await mixdown(project, scene, media, from / scene.fps, to / scene.fps);
  const sound = mix && (await audioCodec(s.format));
  let audio: AudioBufferSource | null = null;
  if (mix && sound) {
    audio = new AudioBufferSource({ codec: sound, quality: QUALITY_HIGH });
    output.addAudioTrack(audio);
    if (s.format === "mp4" && sound === "opus")
      warnings.add(
        "The sound uses Opus because this system cannot encode AAC. Some players, such as QuickTime, will play the video without sound.",
      );
  } else if (mix) warnings.add("The video has no sound because this system cannot encode it.");

  try {
    await output.start();
    // The two tracks are written together, because the file format interleaves them.
    const audioDone = audio ? audio.add(mix!).then(() => audio.close()) : Promise.resolve();
    audioDone.catch(() => {});
    for (let i = 0; i < total; i++) {
      await draw(from + i);
      await video.add(i / scene.fps, 1 / scene.fps);
      onProgress(i + 1, total);
    }
    video.close();
    await audioDone;
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  }
  return { data: new Uint8Array(target.buffer!), warnings: [...warnings] };
}

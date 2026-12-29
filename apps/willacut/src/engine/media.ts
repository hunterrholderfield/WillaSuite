import { uid } from "../core/factory";
import type { MediaRef } from "../core/types";
import { notify } from "../state/store";
import type { MediaFile } from "./files";
import { OpenFile } from "./open-file";

export const MEDIA_EXTENSIONS: string[] = [
  ...["mp4", "m4v", "mov", "mkv", "webm", "ts", "mts", "m2ts", "3gp", "3g2"],
  ...["wav", "mp3", "m4a", "aac", "flac", "ogg", "oga", "opus"],
  ...["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp"],
];

/** Sound level over time, for drawing waveforms. */
export interface Peaks {
  /** Buckets per second. */
  rate: number;
  /** Loudest sample in each bucket, 0 to 1. Grows while the file is being read. */
  data: Float32Array;
  /** Buckets filled in so far. */
  filled: number;
}

const THUMB_WIDTH = 160;
const MAX_THUMBS = 600;
const MAX_WAITING = 200;
/** Thumbnails are shared by all times within a step this long, in seconds. */
const THUMB_STEP = 0.25;
const PEAK_RATE = 100;
const MAX_IMAGE_BYTES = 400e6;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Holds the open files behind a project's media, and small derived pictures of them. */
export class MediaPool {
  /** Set by the players. Background work slows down while something plays. */
  playing = false;
  #files = new Map<string, OpenFile>();
  #thumbs = new Map<string, CanvasImageSource | null>();
  /** Thumbnails to make. The last one is made first. */
  #waiting = new Map<string, { file: OpenFile; id: string; time: number }>();
  #making = false;
  #peaks = new Map<string, Peaks>();
  #peakQueue: { id: string; file: OpenFile; peaks: Peaks }[] = [];
  #reading = false;
  #images = new Set<OpenFile>();
  #listeners = new Set<() => void>();
  #changes = new Set<() => void>();
  #timer = 0;

  /**
   * Opens a new file and describes it. Throws an Error with a message for the person. `warn`
   * hears about a file that can be used but not completely.
   */
  async probe(
    file: MediaFile,
    warn: (text: string) => void = (t) => notify(t, true),
  ): Promise<MediaRef> {
    const open = await OpenFile.open(file);
    if (open.warning) warn(open.warning);
    const id = uid();
    this.#put(id, open);
    return {
      id,
      name: file.name,
      kind: open.kind,
      path: file.path,
      size: file.size,
      binId: null,
      duration: open.duration,
      width: open.width,
      height: open.height,
      fps: open.fps,
      hasAudio: open.hasAudio,
      mark: { in: null, out: null },
    };
  }

  /** Connects a known file, when a project opens or a missing file is found again. */
  async attach(ref: MediaRef, file: MediaFile): Promise<void> {
    const open = await OpenFile.open(file);
    if (open.kind !== ref.kind) {
      open.close();
      const kinds = { video: "a video", audio: "a sound file", image: "a picture" };
      throw new Error(`${file.name} is not ${kinds[ref.kind]}, but ${ref.name} was.`);
    }
    this.detach(ref.id);
    this.#put(ref.id, open);
  }

  #put(id: string, open: OpenFile) {
    this.#files.set(id, open);
    if (open.kind === "image") this.#useImage(open);
    this.#changed();
  }

  has(id: string): boolean {
    return this.#files.has(id);
  }

  /** The open file behind a media id, for the players. */
  file(id: string): OpenFile | undefined {
    return this.#files.get(id);
  }

  detach(id: string) {
    const file = this.#files.get(id);
    if (!file) return;
    file.close();
    this.#files.delete(id);
    this.#images.delete(file);
    this.#peaks.delete(id);
    for (const map of [this.#thumbs, this.#waiting])
      for (const key of map.keys()) if (key.startsWith(`${id}@`)) map.delete(key);
    this.#changed();
  }

  clear() {
    for (const id of [...this.#files.keys()]) this.detach(id);
  }

  /** Keeps recently used pictures decoded, up to a limit. */
  #useImage(file: OpenFile) {
    this.#images.delete(file);
    this.#images.add(file);
    const bytes = (f: OpenFile) => Math.min(f.width * f.height, 4096 * 4096) * 4;
    let total = 0;
    for (const f of [...this.#images].reverse()) {
      total += bytes(f);
      if (total <= MAX_IMAGE_BYTES || f === file) continue;
      f.dropImage();
      this.#images.delete(f);
    }
  }

  image(file: OpenFile): Promise<ImageBitmap> {
    this.#useImage(file);
    return file.image();
  }

  /** A picture about 160px wide near a time. Null until it is ready, then `subscribe` fires. */
  thumbnail(id: string, seconds: number): CanvasImageSource | null {
    const file = this.#files.get(id);
    if (!file || file.kind === "audio") return null;
    const last = Math.max(0, file.duration - 1 / file.fps);
    const time =
      file.kind === "image"
        ? 0
        : Math.min(last, Math.max(0, Math.round(seconds / THUMB_STEP) * THUMB_STEP));
    const key = `${id}@${time}`;
    const made = this.#thumbs.get(key);
    if (made !== undefined) {
      this.#thumbs.delete(key);
      this.#thumbs.set(key, made);
      return made;
    }
    this.#waiting.delete(key);
    this.#waiting.set(key, { file, id, time });
    if (this.#waiting.size > MAX_WAITING) this.#waiting.delete(this.#waiting.keys().next().value!);
    void this.#makeThumbs();
    return null;
  }

  async #makeThumbs() {
    if (this.#making) return;
    this.#making = true;
    // Leaves the first moments to whatever is waiting for a full picture.
    await wait(30);
    while (this.#waiting.size) {
      if (this.playing) await wait(200);
      const [key, job] = [...this.#waiting].at(-1) ?? [];
      if (!key || !job) break;
      const thumb = await this.#makeThumb(job.file, job.id, job.time).catch(() => null);
      this.#waiting.delete(key);
      if (job.file.closed) continue;
      this.#thumbs.set(key, thumb);
      if (this.#thumbs.size > MAX_THUMBS) this.#thumbs.delete(this.#thumbs.keys().next().value!);
      this.#notify();
      await wait(0);
    }
    this.#making = false;
  }

  async #makeThumb(file: OpenFile, id: string, time: number): Promise<CanvasImageSource | null> {
    const canvas = document.createElement("canvas");
    canvas.width = THUMB_WIDTH;
    canvas.height = Math.max(1, Math.round((THUMB_WIDTH * file.height) / file.width));
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    if (file.kind === "image") {
      context.imageSmoothingQuality = "high";
      context.drawImage(await this.image(file), 0, 0, canvas.width, canvas.height);
      return canvas;
    }
    let at = file.origin + time;
    // A frame that decodes on its own is far cheaper, so one that is close enough will do.
    const key = await file.packets!.getKeyPacket(at, { metadataOnly: true });
    if (key && at - key.timestamp < 2) {
      at = key.timestamp;
      const twin = this.#thumbs.get(`${id}@key${at}`);
      if (twin) return twin;
    }
    const sample =
      (await file.video!.getSample(at)) ?? (await file.video!.samples().next()).value ?? null;
    if (!sample) return null;
    sample.draw(context, 0, 0, canvas.width, canvas.height);
    sample.close();
    if (key?.timestamp === at) this.#thumbs.set(`${id}@key${at}`, canvas);
    return canvas;
  }

  /** Null until reading starts or when the file has no sound. `subscribe` fires as it grows. */
  peaks(id: string): Peaks | null {
    const made = this.#peaks.get(id);
    if (made) return made;
    const file = this.#files.get(id);
    if (!file?.audio) return null;
    const peaks = {
      rate: PEAK_RATE,
      data: new Float32Array(Math.ceil(file.duration * PEAK_RATE) + 1),
      filled: 0,
    };
    this.#peaks.set(id, peaks);
    this.#peakQueue.push({ id, file, peaks });
    void this.#readPeaks();
    return peaks;
  }

  async #readPeaks() {
    if (this.#reading) return;
    this.#reading = true;
    for (let job = this.#peakQueue.shift(); job; job = this.#peakQueue.shift())
      await this.#measure(job.file, job.peaks).catch(() => {});
    this.#reading = false;
  }

  async #measure(file: OpenFile, peaks: Peaks) {
    const { data } = peaks;
    let plane = new Float32Array(0);
    let rested = performance.now();
    for await (const sample of file.audio!.samples()) {
      const { numberOfFrames: n, sampleRate, numberOfChannels } = sample;
      const start = (sample.timestamp - file.origin) * PEAK_RATE;
      const perFrame = PEAK_RATE / sampleRate;
      if (plane.length < n) plane = new Float32Array(n);
      for (let c = 0; c < numberOfChannels; c++) {
        sample.copyTo(plane.subarray(0, n), { planeIndex: c, format: "f32-planar" });
        for (let i = 0; i < n; i++) {
          const bucket = Math.floor(start + i * perFrame);
          const v = Math.abs(plane[i]);
          if (v > data[bucket]) data[bucket] = Math.min(1, v);
        }
      }
      sample.close();
      peaks.filled = Math.max(
        peaks.filled,
        Math.min(data.length, Math.floor(start + n * perFrame)),
      );
      if (performance.now() - rested > 12) {
        this.#notify();
        await wait(this.playing ? 60 : 0);
        rested = performance.now();
      }
    }
    peaks.filled = data.length;
    this.#notify();
  }

  /** Runs after thumbnails or peaks change, at most a few times a second. Returns unsubscribe. */
  subscribe(run: () => void): () => void {
    this.#listeners.add(run);
    return () => this.#listeners.delete(run);
  }

  #notify() {
    if (this.#timer) return;
    this.#timer = window.setTimeout(() => {
      this.#timer = 0;
      for (const run of this.#listeners) run();
    }, 150);
  }

  /** Runs when files are connected or disconnected. Returns unsubscribe. */
  onFiles(run: () => void): () => void {
    this.#changes.add(run);
    return () => this.#changes.delete(run);
  }

  #changed() {
    for (const run of this.#changes) run();
    this.#notify();
  }
}

export const media = new MediaPool();

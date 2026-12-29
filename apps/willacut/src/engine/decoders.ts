import type { VideoSample } from "mediabunny";
import { clipEnd, framesNeeded, sourceTime, toFrames } from "../core/time";
import type { Clip, Sequence } from "../core/types";
import type { Picture, PictureLookup } from "./compositor";
import { media } from "./media";
import type { OpenFile } from "./open-file";

/** Allowance for containers that round frame times, WebM to whole milliseconds. */
const SLACK = 0.002;
/** Bytes of pictures kept to play one clip backwards. */
const REVERSE_BYTES = 160e6;

function canvasOf(sample: VideoSample, maxWidth: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  const k = Math.min(1, maxWidth / sample.displayWidth);
  canvas.width = Math.max(1, Math.round(sample.displayWidth * k));
  canvas.height = Math.max(1, Math.round(sample.displayHeight * k));
  sample.draw(canvas.getContext("2d")!, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** A run of consecutive frames, decoded forwards so that they can be shown backwards. */
interface Segment {
  from: number;
  to: number;
  frames: { at: number; picture: Picture }[];
  ready: Promise<void>;
  stopped: boolean;
}

/**
 * The picture of one clip. Moving forwards reuses one decoder that runs a few frames ahead.
 * Calls to `at` must not overlap.
 */
export class FrameReader {
  /** The latest picture. Stays valid until the next call to `at` or `close`. */
  picture: Picture | null = null;
  #frames: AsyncGenerator<VideoSample, void, unknown> | null = null;
  #held: VideoSample | null = null;
  #frame: VideoFrame | null = null;
  #next: VideoSample | null = null;
  #segments: Segment[] = [];
  #closed = false;

  constructor(readonly file: OpenFile) {}

  /** The frame shown at a time in seconds. Before the first and after the last frame it freezes. */
  async at(seconds: number, backwards = false, maxWidth = Number.POSITIVE_INFINITY) {
    const { file } = this;
    if (this.#closed) return null;
    const time = file.origin + Math.max(0, Math.min(seconds, file.duration)) + SLACK;
    if (backwards) await this.#backwards(time, maxWidth);
    else {
      this.#dropSegments();
      try {
        await this.#forwards(time);
      } catch (e) {
        // Browsers take decoders away from idle pages, and a fresh one then works.
        this.#stop();
        if (file.closed || this.#closed) return null;
        console.warn("Restarting a decoder", e);
        await this.#forwards(time);
      }
    }
    return this.picture;
  }

  async #forwards(time: number) {
    const held = this.#held;
    if (!this.#frames || !held) await this.#restart(time);
    else if (held.timestamp > time) await this.#restart(time);
    else if (time - held.timestamp > 0.5) {
      const key = await this.file.packets!.getKeyPacket(time, { metadataOnly: true });
      if (key && key.timestamp > (this.#next ?? held).timestamp) await this.#restart(time);
    }
    while (this.#next && this.#next.timestamp <= time) {
      this.#hold(this.#next);
      this.#next = null;
      this.#next = await this.#read();
    }
    this.#show();
  }

  async #restart(time: number) {
    this.#stop();
    this.#frames = this.file.video!.samples(time);
    const first = await this.#read();
    if (first) this.#hold(first);
    this.#next = await this.#read();
  }

  async #read(): Promise<VideoSample | null> {
    const result = await this.#frames?.next();
    if (!result || result.done) return null;
    if (this.#closed) {
      result.value.close();
      return null;
    }
    return result.value;
  }

  #hold(sample: VideoSample) {
    this.#held?.close();
    this.#held = sample;
  }

  #show() {
    const sample = this.#held;
    if (!sample || this.#closed) return;
    const key = `${this.file.serial}:${sample.timestamp}`;
    if (this.picture?.key === key) return;
    this.#frame?.close();
    this.#frame = null;
    let source: TexImageSource;
    if (this.file.turned) source = canvasOf(sample, Number.POSITIVE_INFINITY);
    else source = this.#frame = sample.toVideoFrame();
    this.picture = { source, width: sample.displayWidth, height: sample.displayHeight, key };
  }

  async #backwards(time: number, maxWidth: number) {
    let segment = this.#segments.find((s) => time >= s.from && time < s.to);
    if (!segment) {
      this.#dropSegments();
      segment = this.#load(time + SLACK, maxWidth);
    }
    for (const s of this.#segments) if (s.from > segment.from) s.stopped = true;
    this.#segments = this.#segments.filter((s) => !s.stopped);
    if (segment.from > this.file.origin && !this.#segments.some((s) => s.to === segment.from))
      this.#load(segment.from, maxWidth);
    await segment.ready;
    let best = segment.frames[0];
    for (const f of segment.frames) if (f.at <= time) best = f;
    if (!best || this.#closed) return;
    // The last picture may be a frame of the forward decoder, which is no longer needed.
    this.#stop();
    this.picture = best.picture;
  }

  #load(to: number, maxWidth: number): Segment {
    const { file } = this;
    const w = Math.min(maxWidth, file.width);
    const bytes = w * ((w * file.height) / file.width) * 4;
    const count = Math.max(4, Math.min(30, Math.floor(REVERSE_BYTES / 2 / bytes)));
    const from = Math.max(file.origin, to - count / file.fps);
    const segment: Segment = { from, to, frames: [], ready: Promise.resolve(), stopped: false };
    segment.ready = (async () => {
      const samples = file.video!.samples(from, to);
      for await (const sample of samples) {
        if (!segment.stopped) {
          const key = `${file.serial}:${sample.timestamp}:${maxWidth}`;
          const picture = {
            source: canvasOf(sample, maxWidth),
            width: sample.displayWidth,
            height: sample.displayHeight,
            key,
          };
          segment.frames.push({ at: sample.timestamp, picture });
        }
        sample.close();
        if (segment.stopped) break;
      }
    })().catch(() => {});
    this.#segments.push(segment);
    return segment;
  }

  #dropSegments() {
    for (const s of this.#segments) s.stopped = true;
    this.#segments = [];
  }

  #stop() {
    this.#frames?.return().catch(() => {});
    this.#frames = null;
    this.#held?.close();
    this.#next?.close();
    this.#frame?.close();
    this.#held = this.#next = null;
    this.#frame = null;
    this.picture = null;
  }

  close() {
    this.#closed = true;
    this.#stop();
    this.#dropSegments();
  }
}

interface Entry {
  file: OpenFile;
  reader: FrameReader | null;
  image: Picture | null;
  /** The running read, so that reads of one clip follow each other. */
  busy: Promise<unknown>;
  pending: number;
  used: number;
}

/** Decodes the pictures that frames of a sequence need, with a decoder for every visible clip. */
export class Pictures {
  /** Called once for a file that stops being readable. */
  onError: (file: OpenFile, error: unknown) => void = () => {};
  #entries = new Map<string, Entry>();
  #failed = new WeakSet<OpenFile>();
  /** Clips of the frame that was asked for last. */
  #needed = new Set<string>();

  #entry(clip: Clip): Entry | null {
    const file = clip.mediaId ? media.file(clip.mediaId) : undefined;
    const old = this.#entries.get(clip.id);
    if (old && old.file === file) return old;
    if (old) this.#drop(clip.id, old);
    if (!file || file.kind === "audio") return null;
    const entry: Entry = {
      file,
      reader: file.kind === "video" ? new FrameReader(file) : null,
      image: null,
      busy: Promise.resolve(),
      pending: 0,
      used: performance.now(),
    };
    this.#entries.set(clip.id, entry);
    return entry;
  }

  #read(clip: Clip, time: number, backwards: boolean, maxWidth: number): Promise<unknown> {
    const entry = this.#entry(clip);
    if (!entry) return Promise.resolve();
    const { file, reader } = entry;
    entry.pending++;
    const run = async () => {
      try {
        if (reader) await reader.at(time, backwards, maxWidth);
        else {
          const source = await media.image(file);
          const { width, height } = file;
          entry.image = { source, width, height, key: `${file.serial}` };
        }
      } catch (e) {
        if (file.closed || this.#failed.has(file)) return;
        this.#failed.add(file);
        this.onError(file, e);
      } finally {
        entry.pending--;
        entry.used = performance.now();
      }
    };
    entry.busy = entry.busy.then(run);
    return entry.busy;
  }

  /**
   * Gets every picture a frame needs. `direction` is where playback is heading, or 0 when stopped.
   * The pictures are valid until the next call.
   */
  async load(
    seq: Sequence,
    frame: number,
    direction = 0,
    maxWidth = Number.POSITIVE_INFINITY,
  ): Promise<PictureLookup> {
    const needs = framesNeeded(seq, frame);
    this.#needed = new Set(needs.map((n) => n.clip.id));
    await Promise.all(
      needs.map(({ clip, time }) =>
        this.#read(clip, time, direction !== 0 && direction < 0 !== clip.reverse, maxWidth),
      ),
    );
    if (!direction) this.sweep(1500, 2);
    return (clip) => {
      const entry = this.#entries.get(clip.id);
      return entry?.reader?.picture ?? entry?.image ?? null;
    };
  }

  /** Prepares clips that begin within the next `seconds`, and lets go of clips that are over. */
  warm(seq: Sequence, frame: number, direction: number, seconds: number, maxWidth: number) {
    const reach = toFrames(seq.rate, seconds) * direction;
    for (const track of seq.video) {
      if (track.muted) continue;
      for (const clip of track.clips) {
        if (!clip.enabled || !clip.mediaId || this.#entries.has(clip.id)) continue;
        // A transition starts showing its clips early.
        const lead = Math.max(
          0,
          ...track.transitions.map((t) =>
            t.left === clip.id || t.right === clip.id ? Math.ceil(t.length / 2) : 0,
          ),
        );
        const edge = direction > 0 ? clip.start - lead : clipEnd(clip) - 1 + lead;
        const ahead = (edge - frame) * Math.sign(direction);
        if (ahead < 0 || ahead > Math.abs(reach)) continue;
        void this.#read(
          clip,
          sourceTime(seq, clip, edge),
          direction < 0 !== clip.reverse,
          maxWidth,
        );
      }
    }
    this.sweep(300);
  }

  /** Closes the decoders of clips that were not needed for a while, and of all but a few others. */
  sweep(ms: number, spare = Number.POSITIVE_INFINITY) {
    const now = performance.now();
    const idle = [...this.#entries]
      .filter(([id, e]) => !e.pending && !this.#needed.has(id))
      .sort((a, b) => b[1].used - a[1].used);
    for (const [i, [id, entry]] of idle.entries()) {
      const age = now - entry.used;
      if (age > ms || (i >= spare && age > 100)) this.#drop(id, entry);
    }
  }

  #drop(id: string, entry: Entry) {
    entry.reader?.close();
    this.#entries.delete(id);
  }

  dispose() {
    for (const [id, entry] of this.#entries) this.#drop(id, entry);
  }
}

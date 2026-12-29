import { clipsFromMedia, makeSequence } from "../core/factory";
import { nearestRate, sequenceLength, toFrames, toSeconds } from "../core/time";
import type { MediaRef, Project, Sequence } from "../core/types";
import { activeSequence, get, notify, type State, set, useStore } from "../state/store";
import { Compositor, loadFonts } from "./compositor";
import { Pictures } from "./decoders";
import { Live, speakers } from "./live";
import { media } from "./media";
import type { OpenFile } from "./open-file";

type ViewerName = State["viewer"];

/** Clips are prepared this many seconds before playback reaches them. */
const WARM = 1;

/** Canvases that show the same picture. Draws at most once at a time, always the latest state. */
class Screen {
  readonly canvases = new Set<HTMLCanvasElement>();
  pictures = this.newPictures();
  dirty = true;
  #drawing: Promise<void> | null = null;

  constructor(readonly paint: (screen: Screen) => Promise<void>) {}

  newPictures() {
    const pictures = new Pictures();
    pictures.onError = unreadable;
    return pictures;
  }

  replacePictures(pictures: Pictures) {
    const old = this.pictures;
    this.pictures = pictures;
    // A drawing that has begun still needs them.
    Promise.resolve(this.#drawing).then(() => old.dispose());
  }

  touch() {
    this.dirty = true;
    wake();
  }

  /** Resolves when the running or newly started drawing is done. */
  draw(): Promise<void> {
    if (this.#drawing || !this.canvases.size) return this.#drawing ?? Promise.resolve();
    this.dirty = false;
    this.#drawing = this.paint(this)
      .catch((e) => console.error("Drawing the preview failed", e))
      .finally(() => {
        this.#drawing = null;
        if (this.dirty) wake();
      });
    return this.#drawing;
  }

  /** Copies a finished picture to every canvas, in one go so that nothing flickers. */
  show(from: CanvasImageSource | null, width: number, height: number) {
    for (const canvas of this.canvases) {
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const context = canvas.getContext("2d")!;
      context.clearRect(0, 0, width, height);
      if (from) context.drawImage(from, 0, 0, width, height);
    }
  }

  mount(canvas: HTMLCanvasElement) {
    listen();
    this.canvases.add(canvas);
    this.touch();
    return () => {
      this.canvases.delete(canvas);
      if (!this.canvases.size) this.pictures.dispose();
    };
  }
}

function unreadable(file: OpenFile, error: unknown) {
  console.error(error);
  notify(
    `${file.file.name} could not be read. Check that its disk is connected and that it is not damaged.`,
    true,
  );
}

/* ---- The two viewers ---- */

let compositor: Compositor | null = null;
const frameListeners = new Set<() => void>();

export const sequenceScreen = new Screen(async (screen) => {
  const { project, frame, quality, shuttle, viewer } = get();
  const seq = activeSequence(project);
  // The playhead can stand just past the end, where the last picture stays.
  const shown = Math.max(0, Math.min(frame, sequenceLength(seq) - 1));
  const direction = viewer === "sequence" ? Math.sign(shuttle) : 0;
  const lookup = await screen.pictures.load(seq, shown, direction, seq.width * quality);
  if (!compositor) {
    compositor = new Compositor();
    if (!compositor.available)
      notify("The preview needs WebGL 2. Updating the graphics driver usually brings it.", true);
  }
  if (!compositor.available || !screen.canvases.size) return;
  compositor.render(seq, project.luts, shown, lookup, { scale: quality });
  const { canvas } = compositor;
  screen.show(canvas, canvas.width, canvas.height);
  for (const run of frameListeners) run();
});

export const sourceScreen = new Screen(async (screen) => {
  const { sourceTime, quality, shuttle, viewer } = get();
  const source = openSource();
  if (!source) return screen.show(null, 16, 9);
  const { seq, ref } = source;
  if (ref.kind === "audio") return drawSound(screen, ref, sourceTime);
  const frame = Math.min(toFrames(seq.rate, sourceTime), sequenceLength(seq) - 0.5);
  const direction = viewer === "source" ? Math.sign(shuttle) : 0;
  const lookup = await screen.pictures.load(seq, frame, direction, ref.width * quality);
  const picture = lookup(seq.video[0].clips[0], 0);
  const k = Math.min(1, 1920 / ref.width, Math.max(quality, 480 / ref.width));
  const width = Math.max(1, Math.round(ref.width * k));
  screen.show(
    (picture?.source as CanvasImageSource | undefined) ?? null,
    width,
    Math.max(1, Math.round(ref.height * k)),
  );
});

/** Sound files have no picture, so their loudness is shown with the position in it. */
function drawSound(screen: Screen, ref: MediaRef, time: number) {
  const peaks = media.peaks(ref.id);
  screen.show(null, 960, 540);
  for (const canvas of screen.canvases) {
    const context = canvas.getContext("2d")!;
    const color = (name: string) => getComputedStyle(canvas).getPropertyValue(name) || "#888";
    context.fillStyle = color("--c-audio");
    for (let x = 0; peaks && x < 960; x += 3) {
      const at = (px: number) => Math.floor((px / 960) * ref.duration * peaks.rate);
      let level = 0;
      for (let i = at(x); i <= at(x + 3) && i < peaks.filled; i++)
        level = Math.max(level, peaks.data[i]);
      const h = Math.max(1, level * 400);
      context.fillRect(x, 270 - h / 2, 2, h);
    }
    context.fillStyle = color("--cut");
    context.fillRect((time / ref.duration) * 960 - 1, 0, 2, 540);
  }
}

let sourceCache: { ref: MediaRef; seq: Sequence } | null = null;

/** The file in the clip viewer as a little sequence of its own, so that it plays the same way. */
export function openSource(): { ref: MediaRef; seq: Sequence } | null {
  const { project, sourceId } = get();
  const ref = project.media.find((m) => m.id === sourceId);
  if (!ref) return null;
  const old = sourceCache?.ref;
  if (old?.id === ref.id && old.duration === ref.duration && sourceCache) {
    sourceCache.ref = ref;
    return sourceCache;
  }
  const seq = makeSequence({ rate: nearestRate(ref.fps || 30) });
  const { video, audio } = clipsFromMedia(seq, ref, 0, ref.duration);
  if (video) seq.video[0].clips = [video];
  if (audio) seq.audio[0].clips = [audio];
  sourceCache = { ref, seq };
  return sourceCache;
}

/* ---- Playback ---- */

interface Playing {
  live: Live;
  viewer: ViewerName;
  sequenceId: string;
  /** Where the player last put the playhead. Any other value means that somebody moved it. */
  at: number;
  /** The next round of a loop, made ready early so that it follows without a gap. */
  next: { live: Live; pictures: Pictures; start: number; stop: number; begun: boolean } | null;
}
let playing: Playing | null = null;
/** Set after a jump during playback, to go on once the playhead rests. */
let resumeAt = 0;

/** What the viewer in front plays, and from where to where. */
function subject(s: State) {
  if (s.viewer === "sequence") {
    const seq = activeSequence(s.project);
    const end = sequenceLength(seq);
    const { range } = seq;
    return {
      seq,
      end,
      from: s.loop ? (range.in ?? 0) : 0,
      to: s.loop ? Math.min(end, range.out ?? end) : end,
    };
  }
  const source = openSource();
  if (!source) return null;
  const { seq, ref } = source;
  const end = sequenceLength(seq);
  const at = (t: number | null) => (t === null ? null : Math.round(toFrames(seq.rate, t)));
  return {
    seq,
    end,
    from: s.loop ? (at(ref.mark.in) ?? 0) : 0,
    to: s.loop ? Math.min(end, at(ref.mark.out) ?? end) : end,
  };
}

const position = (s: State, seq: Sequence) =>
  s.viewer === "sequence" ? s.frame : toFrames(seq.rate, s.sourceTime);
const place = (viewer: ViewerName, seq: Sequence, frame: number): Partial<State> =>
  viewer === "sequence" ? { frame } : { sourceTime: toSeconds(seq.rate, frame) };
const placed = (s: State) => (s.viewer === "sequence" ? s.frame : s.sourceTime);

function halt() {
  dropNext();
  playing?.live.stop();
  playing = null;
}

function dropNext() {
  if (!playing?.next) return;
  playing.next.live.stop();
  playing.next.pictures.dispose();
  playing.next = null;
}

function start() {
  halt();
  resumeAt = 0;
  const s = get();
  const what = subject(s);
  if (!what || what.to <= what.from) return set({ shuttle: 0 });
  const { seq, from, to } = what;
  let frame = position(s, seq);
  if (s.shuttle > 0 && (frame >= to || (s.loop && frame < from))) frame = from;
  if (s.shuttle < 0 && (frame <= from || frame > to)) frame = to - 1;
  frame = Math.floor(frame + 0.01);
  const live = new Live(seq, frame, s.shuttle);
  const jump = place(s.viewer, seq, frame);
  playing = {
    live,
    viewer: s.viewer,
    sequenceId: s.project.activeSequenceId,
    at: jump.frame ?? jump.sourceTime ?? 0,
    next: null,
  };
  set(jump);
  const screen = screenOf(s.viewer);
  screen.dirty = true;
  const picture = Promise.race([screen.draw(), new Promise((r) => setTimeout(r, 600))]);
  Promise.all([picture, live.prepare()]).then(() => live.begin());
  wake();
}

const screenOf = (viewer: ViewerName) => (viewer === "sequence" ? sequenceScreen : sourceScreen);

/** Gets the next round of a loop ready when `left` seconds remain until `stop`. */
function prepareNext(s: State, seq: Sequence, start: number, stop: number, left: number) {
  if (!playing) return;
  const { next, live } = playing;
  if (next && (next.start !== start || next.stop !== stop)) dropNext();
  if (left > WARM) return;
  if (!playing.next) {
    // Decoders of its own, because the clip at the start may still be showing.
    const pictures = screenOf(s.viewer).newPictures();
    const width = s.viewer === "sequence" ? seq.width * s.quality : Number.POSITIVE_INFINITY;
    void pictures.load(seq, start, s.shuttle, width);
    playing.next = { live: new Live(seq, start, s.shuttle), pictures, start, stop, begun: false };
    void playing.next.live.prepare();
  } else if (!playing.next.begun && left < 0.25) {
    const at = live.timeOf(stop);
    playing.next.live.begin(at);
    live.endAt(at);
    playing.next.begun = true;
  }
}

/** Moves the playhead to where the sound is. */
function follow() {
  if (!playing?.live.running) return;
  const s = get();
  const what = subject(s);
  if (!what) return set({ shuttle: 0 });
  const { seq, from, to, end } = what;
  const now = playing.live.position();
  const forward = s.shuttle > 0;
  const [first, last] = forward ? [from, to] : [to - 1, from];
  if (s.loop && to > from)
    prepareNext(s, seq, first, last, toSeconds(seq.rate, last - now) / s.shuttle);
  if (forward ? now >= to : now <= from) {
    if (s.loop && to > from) {
      const jump = place(s.viewer, seq, first);
      playing.at = jump.frame ?? jump.sourceTime ?? 0;
      const { next } = playing;
      if (!next?.begun) {
        set(jump);
        return start();
      }
      const screen = screenOf(s.viewer);
      playing.live.stop();
      screen.replacePictures(next.pictures);
      playing.live = next.live;
      playing.next = null;
      return set(jump);
    }
    const stop = forward ? end : 0;
    playing.at = -1;
    set({ ...place(s.viewer, seq, stop), shuttle: 0 });
    return;
  }
  const jump = place(s.viewer, seq, forward ? Math.floor(now) : Math.ceil(now));
  const at = jump.frame ?? jump.sourceTime ?? 0;
  if (at === playing.at) return;
  playing.at = at;
  set(jump);
}

let warmed = 0;
function warm() {
  const now = performance.now();
  if (!playing?.live.running || now - warmed < 100) return;
  warmed = now;
  const s = get();
  if (s.viewer !== "sequence") return;
  const seq = activeSequence(s.project);
  sequenceScreen.pictures.warm(seq, s.frame, s.shuttle, WARM, seq.width * s.quality);
}

/* ---- The loop ---- */

let waiting = 0;
function wake() {
  if (!waiting) waiting = requestAnimationFrame(turn);
}

function turn() {
  waiting = 0;
  if (resumeAt && performance.now() > resumeAt && get().shuttle) start();
  follow();
  for (const screen of [sequenceScreen, sourceScreen]) if (screen.dirty) void screen.draw();
  warm();
  if (get().shuttle) wake();
}

let fonts = "";
function useFonts(project: Project) {
  const seq = activeSequence(project);
  const used = new Set<string>();
  if (seq.captions.length) used.add(seq.captionStyle.font);
  for (const track of seq.video)
    for (const { title } of track.clips)
      if (title) used.add(`${title.font} ${title.weight} ${title.italic}`);
  const names = [...used].sort().join();
  if (names === fonts) return;
  fonts = names;
  loadFonts(seq).then(
    () => sequenceScreen.touch(),
    () => {},
  );
}

let listening = false;
/** Starts following the store. Called when a viewer mounts or playback is first asked for. */
export function listen() {
  if (listening) return;
  listening = true;
  useFonts(get().project);
  useStore.subscribe((s, before) => {
    if (s.shuttle !== before.shuttle || (s.shuttle && s.viewer !== before.viewer)) {
      media.playing = s.shuttle !== 0;
      if (!s.shuttle) halt();
      else if (s.viewer !== before.viewer) set({ shuttle: 0 });
      else start();
    } else if (playing && placed(s) !== playing.at) {
      // Somebody moved the playhead. Dragging sends many moves, so sound waits for the last.
      dropNext();
      playing.live.stop();
      playing.at = placed(s);
      resumeAt = performance.now() + 80;
    }
    if (s.project !== before.project) {
      useFonts(s.project);
      if (playing?.viewer === "sequence") {
        const [seq, old] = [activeSequence(s.project), activeSequence(before.project)];
        if (seq.id !== playing.sequenceId) set({ shuttle: 0 });
        else if (seq.rate.join() !== old.rate.join()) resumeAt = 1;
        else {
          playing.live.update(seq);
          playing.next?.live.update(seq);
        }
      }
    }
    const view = s.viewer !== before.viewer || s.quality !== before.quality;
    if (view || s.project !== before.project || s.redraw !== before.redraw) {
      sequenceScreen.touch();
      sourceScreen.touch();
    } else if (s.frame !== before.frame) sequenceScreen.touch();
    else if (s.sourceTime !== before.sourceTime || s.sourceId !== before.sourceId)
      sourceScreen.touch();
  });
  media.onFiles(() => {
    sequenceScreen.touch();
    sourceScreen.touch();
  });
  media.subscribe(() => {
    if (openSource()?.ref.kind === "audio") sourceScreen.touch();
  });
}

/** Sets the speed. Called from a click or key press, which is when browsers allow sound. */
export function play(shuttle: number) {
  listen();
  if (shuttle) speakers();
  set({ shuttle });
}

export const liveLevels = () =>
  playing?.live.running ? { viewer: playing.viewer, levels: playing.live.levels() } : null;

export function onFrame(run: () => void) {
  frameListeners.add(run);
  return () => {
    frameListeners.delete(run);
  };
}

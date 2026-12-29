/**
 * Recording. In the desktop app the sound comes from Rust (src-tauri/src/record.rs), because the web views
 * do not all allow the microphone. In a browser it comes from the page.
 */
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import captureUrl from "./capture.ts?worker&url";
import { Take } from "./take";
import type { InputDevice, Recording } from "./types";

type Options = { device: string | null; rate: number };

const LOST = "The input device was disconnected. What was recorded until then is kept.";
const NONE = "No input device was found. Connect a microphone, then try again.";

const asError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)));

/** Puts a take and the way to end it together. */
class Session implements Recording {
  private report: ((message: string) => void) | null = null;
  private result: Promise<Float32Array[]> | null = null;
  private failure: string | null = null;
  constructor(
    private readonly take: Take,
    private readonly close: () => Promise<void>,
  ) {}
  get onError() {
    return this.report;
  }
  /** The device may already be gone by the time somebody listens. */
  set onError(fn) {
    this.report = fn;
    if (this.failure) fn?.(this.failure);
  }
  levels = () => this.take.levels();
  length = () => this.take.length();
  peaks = (channel: number) => this.take.peaks(channel);
  stop = () => {
    this.result ??= this.close().then(() => this.take.finish());
    return this.result;
  };
  fail(message: string) {
    if (this.result || this.failure) return;
    this.failure = message;
    this.report?.(message);
  }
}

/* ---------- desktop app ---------- */

/** Samples come as bytes, everything else as JSON. */
type FromApp = ArrayBuffer | { type: "failed"; message: string } | { type: "end" };

const startNative = async ({ device, rate }: Options): Promise<Session> => {
  // Sound can arrive before the answer that says what it looks like.
  const early: Float32Array[] = [];
  let take: Take | null = null,
    session: Session | null = null,
    failed: string | null = null,
    ended = () => {};
  const end = new Promise<void>((resolve) => {
    ended = resolve;
  });
  const audio = new Channel<FromApp>((m) => {
    if (m instanceof ArrayBuffer) {
      const data = new Float32Array(m);
      if (take) take.pushMixed(data);
      else early.push(data);
    } else if (m.type === "end") ended();
    else if (session) session.fail(m.message);
    else failed = m.message;
  });
  const input = await invoke<{ rate: number; channels: number }>("start_recording", {
    device,
    audio,
  });
  if (failed) throw new Error(failed);
  take = new Take(input.channels, input.rate, rate);
  for (const data of early) take.pushMixed(data);
  session = new Session(take, async () => {
    await invoke("stop_recording");
    // The last sound can arrive after the answer.
    await Promise.race([end, new Promise((r) => setTimeout(r, 3000))]);
  });
  return session;
};

/* ---------- browser ---------- */

const explain = (e: unknown): Error => {
  switch (e instanceof DOMException ? e.name : "") {
    case "NotAllowedError":
      return new Error(
        "The microphone is blocked. Allow it for this page in the browser's site settings, then try again.",
      );
    case "NotFoundError":
    case "OverconstrainedError":
      return new Error(NONE);
    case "NotReadableError":
      return new Error("Another app is using the input device. Close it, then try again.");
    default:
      return asError(e);
  }
};

const startInPage = async ({ device, rate }: Options): Promise<Session> => {
  if (!navigator.mediaDevices) throw new Error("This browser cannot record here.");
  const stream = await navigator.mediaDevices
    .getUserMedia({
      audio: {
        ...(device ? { deviceId: { exact: device } } : {}),
        channelCount: { ideal: 2 },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    })
    .catch((e) => {
      throw explain(e);
    });
  const [track] = stream.getAudioTracks(),
    context = new AudioContext();
  const close = () => {
    for (const t of stream.getTracks()) t.stop();
    void context.close();
  };
  try {
    await context.audioWorklet.addModule(captureUrl);
    await context.resume();
    const channels = Math.min(2, track.getSettings().channelCount ?? 1),
      node = new AudioWorkletNode(context, "willasound-capture", {
        channelCount: channels,
        channelCountMode: "explicit",
      }),
      take = new Take(channels, context.sampleRate, rate);
    let ended = () => {};
    const end = new Promise<void>((resolve) => {
      ended = resolve;
    });
    node.port.onmessage = ({ data }: MessageEvent<Float32Array[] | null>) => {
      if (data) take.push(data);
      else ended();
    };
    // Its output is silent. It is only connected because some browsers skip nodes that lead nowhere.
    context.createMediaStreamSource(stream).connect(node).connect(context.destination);
    const session = new Session(take, async () => {
      node.port.postMessage(null);
      await Promise.race([end, new Promise((r) => setTimeout(r, 500))]);
      close();
    });
    track.addEventListener("ended", () => session.fail(LOST));
    return session;
  } catch (e) {
    close();
    throw asError(e);
  }
};

/* ---------- both ---------- */

export const listInputs = async (): Promise<InputDevice[]> => {
  if (isTauri())
    return invoke<InputDevice[]>("list_inputs").catch((e) => {
      throw asError(e);
    });
  const found = (await navigator.mediaDevices?.enumerateDevices()) ?? [],
    inputs = found.filter((d) => d.kind === "audioinput" && d.deviceId !== "communications");
  // Before the microphone is allowed, browsers hide the names, and some the ids.
  return inputs.map((d, i) => ({
    id: d.deviceId,
    name: d.label || `Input ${i + 1}`,
    channels: 2,
    isDefault:
      d.deviceId === "default" || (i === 0 && !inputs.some((x) => x.deviceId === "default")),
  }));
};

let latest: Session | null = null;
/** Starts recording every channel of a device. A recording that is still running is stopped first. */
export const startRecording = async (o: Options): Promise<Recording> => {
  await latest?.stop().catch(() => {});
  latest = null;
  try {
    latest = await (isTauri() ? startNative(o) : startInPage(o));
    return latest;
  } catch (e) {
    throw asError(e);
  }
};

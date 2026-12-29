/** Runs the slow work on pixels away from the window. photo.ts starts it. */
import { type Profile, parseProfile } from "./icc";
import { type Job, runJob } from "./jobs";

export interface Ask {
  id: number;
  profile: number;
  /** The file of the profile, the first time it is used. */
  bytes: Uint8Array | null;
  job: Job;
}
export type Answer = { id: number; out: Uint8Array<ArrayBuffer> } | { id: number; error: string };

const profiles = new Map<number, Profile>();
self.onmessage = ({ data: { id, profile, bytes, job } }: MessageEvent<Ask>) => {
  const say = (answer: Answer, transfer: Transferable[] = []) =>
    self.postMessage(answer, { transfer });
  try {
    if (bytes) profiles.set(profile, parseProfile(bytes));
    const out = runJob(profiles.get(profile) as Profile, job);
    say({ id, out }, [out.buffer]);
  } catch (e) {
    say({ id, error: e instanceof Error ? e.message : String(e) });
  }
};
self.postMessage("ready");

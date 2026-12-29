/** The slow work on pixels, the same in the worker and without one. */
import { encodeCmykJpeg } from "./cmykJpeg";
import { type Flat, inkDrawing } from "./flats";
import { convertPixels, type Profile, proofPixels } from "./icc";

type Pixels = Uint8ClampedArray<ArrayBuffer>;
export type Job =
  | { kind: "jpeg"; rgba: Pixels; w: number; h: number; quality: number }
  | { kind: "proof"; rgba: Pixels }
  | { kind: "drawing"; rgba: Pixels; w: number; h: number; flats: Flat[]; mixed: boolean };

const STEP = 4 << 20;
export const runJob = (profile: Profile, job: Job): Uint8Array<ArrayBuffer> => {
  const { rgba } = job,
    bytes = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.length);
  if (job.kind === "drawing")
    return inkDrawing(
      profile,
      bytes,
      job.w,
      job.h,
      job.flats,
      job.mixed,
    ) as Uint8Array<ArrayBuffer>;
  if (job.kind === "proof") {
    proofPixels(profile, rgba, { paper: true });
    return bytes;
  }
  // The inks take the place of the colors, because a large photo needs a lot of memory already.
  for (let i = 0; i < bytes.length; i += STEP)
    bytes.set(convertPixels(profile, bytes.subarray(i, i + STEP)), i);
  return encodeCmykJpeg(bytes, job.w, job.h, job.quality);
};

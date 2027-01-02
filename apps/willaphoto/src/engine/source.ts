/** Pixels of a photo as the host delivers them. */
export interface Source {
  width: number;
  height: number;
  /** Size of the whole photo, when this is a smaller copy. */
  fullWidth: number;
  fullHeight: number;
  /** `srgb` has four bytes per pixel, `linear` three half floats in Rec. 2020. */
  kind: "srgb" | "linear";
  data: Uint8Array | Uint16Array;
  /** From a camera RAW file, which still needs the contrast of a finished photo. */
  raw: boolean;
  /** Color temperature the camera chose, 0 when unknown. */
  kelvin: number;
  /** Stops that make a RAW file look like the camera's own picture. */
  baseline: number;
  headroom: number;
}

/** Reads what `Picture::pack` in the desktop side wrote. */
export const unpack = (buffer: ArrayBuffer): Source => {
  const head = new DataView(buffer, 0, 32),
    n = (i: number) => head.getUint32(i * 4, true),
    f = (i: number) => head.getFloat32(i * 4, true),
    linear = n(0) > 0;
  return {
    kind: linear ? "linear" : "srgb",
    raw: n(0) === 2,
    width: n(1),
    height: n(2),
    fullWidth: n(3),
    fullHeight: n(4),
    kelvin: f(5),
    baseline: f(6),
    headroom: f(7),
    data: linear ? new Uint16Array(buffer, 32) : new Uint8Array(buffer, 32),
  };
};

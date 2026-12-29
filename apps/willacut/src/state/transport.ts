/** Playback controls for whichever viewer is showing (`viewer` in the store). */
export function togglePlay() {}
export function pause() {}
/** Like the J, K and L keys: repeated presses in one direction go 1x, 2x, 4x, 8x. K stops. */
export function shuttle(_direction: -1 | 0 | 1) {}
/** Moves by frames and stops playback. */
export function step(_frames: number) {}

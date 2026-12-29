import type { Caption, Clip, Ease, Effect, PropKey, TitleSpec, Transition } from "../core/types";
import type { MediaFile } from "../engine/files";

/** Every edit the interface can make. Each call is one undo step unless a `merge` name says otherwise. */

/* Media */
/** Adds files to the project. Files it cannot read are reported and skipped. Returns new media ids. */
export async function importFiles(_files: MediaFile[]): Promise<string[]> {
  return [];
}
/** `insert` pushes later clips along, `overwrite` replaces, `append` goes at the end. */
export type PlaceMode = "insert" | "overwrite" | "append";
export function placeMedia(_mediaIds: string[], _mode: PlaceMode) {}
export function removeMedia(_ids: string[]) {}

/* Generated clips, placed at the playhead on the first free video track */
export function addTitle(
  _title: Partial<TitleSpec>,
  _name: string,
  _place?: { x?: number; y?: number },
) {}
export function addSolid(_color: string) {}
export function addAdjustment() {}

/* Selected clips */
export function selectClips(_ids: string[], _additive?: boolean) {}
export function selectAll() {}
export function removeSelected(_ripple: boolean) {}
export function splitAtPlayhead(_allTracks?: boolean) {}
export function copySelected() {}
export function cutSelected() {}
export function paste(_mode?: "overwrite" | "insert") {}
export function duplicateSelected() {}
export function nudgeSelected(_frames: number) {}
export function toggleEnabled() {}
export function linkSelected(_link: boolean) {}
export function setSpeed(_clipIds: string[], _speed: number, _reverse: boolean, _ripple: boolean) {}
/** Trims the clips under the playhead to it. */
export function trimToPlayhead(_edge: "start" | "end", _ripple: boolean) {}
/** Changes plain fields such as `name`, `blend`, `fadeIn`, `color`. */
export function patchClips(
  _ids: string[],
  _patch: Partial<Pick<Clip, "name" | "blend" | "fadeIn" | "fadeOut" | "color" | "enabled">>,
  _merge?: string,
) {}
export function patchTitle(_clipId: string, _patch: Partial<TitleSpec>, _merge?: string) {}

/* Animated numbers. `path` is a clip property, or "effectId/paramKey" for an effect's number. */
export type AnimPath = PropKey | `${string}/${string}`;
/** Sets the number at the playhead: adds or changes a keyframe when it is animated. */
export function setValue(_clipIds: string[], _path: AnimPath, _value: number, _merge?: string) {}
/** Adds a keyframe at the playhead, or removes the one that is there. */
export function toggleKeyframe(_clipId: string, _path: AnimPath) {}
/** Removes all keyframes and keeps the current value, or adds the first one. */
export function toggleAnimated(_clipId: string, _path: AnimPath) {}
export function jumpToKeyframe(_clipId: string, _path: AnimPath, _direction: -1 | 1) {}
export function setEase(_clipId: string, _path: AnimPath, _keyId: string, _ease: Ease) {}
export function resetValue(_clipIds: string[], _path: AnimPath) {}

/* Effects and transitions */
/** Adds an effect to clips (default: the selection). Skips clips of the wrong kind and says so. */
export function applyEffect(_type: string, _clipIds?: string[]) {}
export function patchEffect(
  _clipId: string,
  _effectId: string,
  _patch: Partial<Effect>,
  _merge?: string,
) {}
export function setEffectText(
  _clipId: string,
  _effectId: string,
  _key: string,
  _value: string,
  _merge?: string,
) {}
export function removeEffect(_clipId: string, _effectId: string) {}
export function moveEffect(_clipId: string, _effectId: string, _by: -1 | 1) {}
export function copyEffects() {}
export function pasteEffects() {}
/** Adds a transition at the cut nearest the playhead on the selected or targeted track. */
export function applyTransition(_type: string) {}
export function patchTransition(
  _id: string,
  _patch: Partial<Pick<Transition, "type" | "length">>,
  _merge?: string,
) {}
export function removeTransition(_id: string) {}

/* Tracks, markers, range, captions, sequences */
export function addTrack(_kind: "video" | "audio") {}
export function removeTrack(_id: string) {}
export function patchTrack(
  _id: string,
  _patch: Partial<{
    name: string;
    muted: boolean;
    solo: boolean;
    locked: boolean;
    height: number;
    volume: number;
    pan: number;
  }>,
  _merge?: string,
) {}
export function setMasterVolume(_db: number, _merge?: string) {}
export function addMarker(_name?: string) {}
export function patchMarker(
  _id: string,
  _patch: { name?: string; color?: string; frame?: number },
  _merge?: string,
) {}
export function removeMarker(_id: string) {}
/** Goes to the previous or next cut, marker or edge. */
export function jumpToEdit(_direction: -1 | 1) {}
/** Marks the range at the playhead. In the clip viewer it marks the file instead. */
export function mark(_edge: "in" | "out") {}
export function clearMarks() {}
/** Removes the marked range from every unlocked track. `ripple` closes the gap. */
export function removeRange(_ripple: boolean) {}
export function addCaption() {}
export function patchCaption(_id: string, _patch: Partial<Caption>, _merge?: string) {}
export function removeCaption(_id: string) {}
export function newSequence() {}
export function duplicateSequence(_id: string) {}
export function removeSequence(_id: string) {}

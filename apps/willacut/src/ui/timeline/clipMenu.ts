import { closeGap, gapAt, locate, tracksOf } from "../../core/edit";
import {
  canPaste,
  canPasteEffects,
  copyEffects,
  copySelected,
  cutSelected,
  cutTargets,
  duplicateSelected,
  linkSelected,
  paste,
  pasteEffects,
  patchClips,
  patchTransition,
  removeSelected,
  removeTransition,
  run,
  selectAll,
  selectClips,
  selectTransition,
  splitAtPlayhead,
  toggleEnabled,
} from "../../state/actions";
import { activeSequence, get, set } from "../../state/store";
import type { MenuItem } from "../controls";
import type { Hit } from "./hit";
import { setView, zoomToFit } from "./view";

const sequence = () => activeSequence(get().project);

/** Opens a clip's file in the clip viewer, at the frame under the playhead when it is there. */
export function openFile(id: string) {
  const clip = locate(sequence(), id)?.clip;
  if (clip?.mediaId) set({ sourceId: clip.mediaId, sourceTime: clip.srcIn, viewer: "source" });
}

export function openClipMenu(x: number, y: number, hit: Hit, frame: number) {
  setView({ menu: { x, y, items: itemsFor(x, y, hit, frame) } });
}

function itemsFor(x: number, y: number, hit: Hit, frame: number): (MenuItem | null)[] {
  if (hit.on === "transition") {
    selectTransition(hit.id);
    const { rate } = sequence();
    const second = rate[0] / rate[1];
    const length = tracksOf(sequence())
      .flatMap((t) => t.transitions)
      .find((t) => t.id === hit.id)?.length;
    return [
      ...[0.25, 0.5, 1, 2].map((s) => ({
        label: s === 1 ? "1 second" : `${s} seconds`,
        checked: length === Math.round(second * s),
        run: () => patchTransition(hit.id, { length: Math.round(second * s) }),
      })),
      null,
      { label: "Delete transition", keys: "Del", run: () => removeTransition(hit.id) },
    ];
  }
  if (hit.on === "empty") {
    const track = tracksOf(sequence()).find((t) => t.id === hit.trackId);
    const gap = track && !track.locked ? gapAt(track, frame) : null;
    return [
      { label: "Paste at playhead", keys: "Ctrl V", disabled: !canPaste(), run: () => paste() },
      { label: "Paste and push later clips", disabled: !canPaste(), run: () => paste("insert") },
      null,
      {
        label: "Close gap",
        disabled: !gap,
        run: () => track && run((p, seq) => closeGap(p, seq, track.id, frame)),
      },
      { label: "Select all", keys: "Ctrl A", run: selectAll },
      { label: "Fit the whole sequence", run: zoomToFit },
    ];
  }
  if (!get().selection.includes(hit.id)) selectClips([hit.id]);
  const { clip, track } = locate(sequence(), hit.id)!;
  const { selection } = get();
  const many = selection.length > 1;
  const locked = track.locked;
  const file = clip.kind === "media";
  return [
    {
      label: "Cut at playhead",
      disabled: !cutTargets().some((id) => selection.includes(id)),
      run: () => splitAtPlayhead(),
    },
    null,
    { label: "Cut", keys: "Ctrl X", disabled: locked, run: cutSelected },
    { label: "Copy", keys: "Ctrl C", run: copySelected },
    { label: "Duplicate", disabled: locked, run: duplicateSelected },
    { label: "Delete", keys: "Del", disabled: locked, run: () => removeSelected(false) },
    { label: "Delete and close gap", disabled: locked, run: () => removeSelected(true) },
    null,
    {
      label: "Speed and direction…",
      disabled: locked || !file,
      run: () => set({ dialog: "speed" }),
    },
    { label: "Enabled", checked: clip.enabled, disabled: locked, run: toggleEnabled },
    clip.linkId
      ? { label: "Unlink", disabled: locked, run: () => linkSelected(false) }
      : { label: "Link", disabled: locked || !many, run: () => linkSelected(true) },
    {
      label: "Rename…",
      disabled: locked,
      run: () =>
        setView({
          prompt: {
            x,
            y,
            label: "Clip name",
            value: clip.name,
            save: (name) => name && patchClips([clip.id], { name }),
          },
        }),
    },
    null,
    { label: "Copy effects", disabled: !clip.effects.length, run: copyEffects },
    { label: "Paste effects", disabled: locked || !canPasteEffects(), run: pasteEffects },
    null,
    { label: "Open file in clip viewer", disabled: !file, run: () => openFile(clip.id) },
  ];
}

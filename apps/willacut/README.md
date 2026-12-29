# WillaCut

Video editing for WillaSuite.

```sh
pnpm tauri dev    # the desktop app
pnpm dev          # the editor alone, in a browser at http://localhost:1460
pnpm test
```

## What it does

- **Editing:** any number of video and audio tracks, linked picture and sound, insert and overwrite, ripple, roll, slip and slide, speed and reverse, markers, several sequences in one project.
- **Picture:** 26 effects with keyframes, color correction with scopes and LUTs, chroma key, 15 transitions, blend modes, adjustment layers and titles.
- **Sound:** a mixer with live meters, volume and pan keyframes, crossfades, EQ, compressor, reverb and more.
- **Captions:** written on the timeline, imported and exported as SRT or VTT, burned in or left out.
- **Export:** MP4, MOV, WebM, WAV and single frames.

The scissors on the playhead cut the selected clips, or the clips on the targeted tracks when none are selected.

## Where things are

| Path                | What it holds                                                                     |
| ------------------- | --------------------------------------------------------------------------------- |
| `src/core`          | The project format, time, and every edit as a plain function. No interface.       |
| `src/core/types.ts` | The project format. Start here.                                                   |
| `src/engine`        | Decoding, the compositor, effects, sound, playback and export.                    |
| `src/state`         | The open project, undo, playback controls and the actions the interface can take. |
| `src/ui`            | The interface.                                                                    |
| `src-tauri`         | The desktop shell, which reads and writes files in pieces.                        |

To add a picture effect, add an entry to `src/engine/video-effects.ts` and its shader to `src/engine/effect-shaders.ts`. To add a transition, add it to `src/engine/transitions.ts`. Both then appear in the library and save with the project.

## Project files

A `.willacut` file is JSON. It points to media on disk and never changes or copies it. When a project moves together with its media, WillaCut finds the files in the same place relative to the project, and otherwise asks. `src/core/project.ts` checks everything it reads, because a project can come from anywhere.

## Video formats

The system's web view decodes and encodes video, so the formats depend on the computer. The export window turns off what it cannot make. On Linux, MP4 and many camera formats need the GStreamer codec packages, such as `gstreamer1.0-libav` and `gstreamer1.0-plugins-ugly`.

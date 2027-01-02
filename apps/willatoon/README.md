# WillaToon

Frame-by-frame animation for WillaSuite.

```sh
pnpm tauri dev    # the desktop app
pnpm dev          # the editor alone, in a browser at http://localhost:1510
pnpm test
```

## What it does

- **Drawing:** a brush with pen pressure, steadying and thin ends, an eraser that cuts lines, lines, rectangles and ellipses, and a tool that bends lines. Everything stays sharp at any size.
- **Color:** a fill that closes gaps in the lines, and a palette. Changing a palette color changes it in every drawing.
- **Timeline:** layers of drawings, each held for as many frames as you like. Drawings can be copied, shown again, repeated to the end, reversed and moved. A layer can be shown only inside the layer below.
- **Onion skin:** the drawings before and after, as many as you want to see.
- **In-betweens:** a drawing can move, turn, scale and fade from one key to the next, or change shape into the next drawing. In-betweens can be made into ordinary drawings and touched up.
- **Camera and sound:** pans and zooms, any number of sounds, and sound while stepping through frames.
- **Import:** pictures and numbered picture sequences.
- **Export:** MP4, WebM, animated GIF, PNG frames, a sprite sheet with a frame list, and single frames as PNG or SVG.

## What is missing

- Symbols with their own timelines, bones, text, gradients and textured brushes.
- Interactive output, such as buttons or web pages.
- Several scenes in one file.
- Importing video to draw over. Import it as numbered pictures instead.

## Where things are

| Path                | What it holds                                                                       |
| ------------------- | ----------------------------------------------------------------------------------- |
| `src/core`          | The project format, geometry, timeline, in-betweens and fill. No browser, no React. |
| `src/core/types.ts` | The project format. Start here.                                                     |
| `src/engine`        | Painting frames, media, sound, files and export.                                    |
| `src/state`         | The open project, undo, playback and every action the interface can take.           |
| `src/ui`            | The interface.                                                                      |
| `src-tauri`         | The desktop shell.                                                                  |

Brush strokes are kept as a line with a width at every point, so they can still be bent and recolored. The eraser turns the strokes it touches into outlines. The fill looks at the painted picture, floods it, and turns the flooded patch back into an outline.

## Project files

A `.willatoon` file is a zip with `project.json` and the pictures and sounds inside it, so it opens on another computer without missing files. `src/core/project.ts` checks everything it reads, because a project can come from anywhere.

## Sprite sheets

The zip holds one PNG and one JSON file. `frames` in the JSON lists where each picture is in the sheet and its `duration` in milliseconds. Frames that look the same as the one before are stored once, with a longer duration.

## Video formats

Video is encoded by the system's web view, so the formats on offer depend on the computer. The export window turns off what it cannot make. GIF, PNG frames and sprite sheets always work. On Linux, WebKitGTK may not offer MP4, so use WebM there.

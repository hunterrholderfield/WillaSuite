# WillaEffects

Motion graphics and compositing for WillaSuite.

```sh
pnpm tauri dev    # the desktop app
pnpm dev          # the editor alone, in a browser at http://localhost:1450
pnpm test
```

## What it does

- **Layers:** shapes, pen paths, text, images, video, sound, nested scenes, rigs that other layers follow, and filter layers that affect everything below them.
- **Animation:** keyframes on every property, a curve editor, curved motion paths, one-click moves and expressions such as `wiggle(2, 40)`.
- **Compositing:** blend modes, masks, mattes, motion blur and 28 effects.
- **Export:** MP4, WebM, animated GIF, PNG sequence and single frames.

## Where things are

| Path                  | What it holds                                                                |
| --------------------- | ---------------------------------------------------------------------------- |
| `src/engine`          | The document model, animation, rendering, sound, files and export. No React. |
| `src/engine/types.ts` | The project format. Start here.                                              |
| `src/state`           | The open project, undo, playback and every action the interface can take.    |
| `src/ui`              | The interface.                                                               |
| `src-tauri`           | The desktop shell.                                                           |

To add an effect, add an entry to `src/engine/effects.ts`. It appears in the library, gets keyframes and saves with no other changes. To add a layer property, add it to `src/engine/defs.ts` and use it in `src/engine/render.ts`.

## Project files

A `.willaeffects` file is a zip with `project.json` and the media inside it, so it opens on another computer without missing files. `src/engine/project.ts` checks everything it reads, because a project can come from anywhere. Expressions run in a small interpreter in `src/engine/expr.ts` and are never passed to `eval`.

## Video formats

Video is encoded by the system's web view, so the formats on offer depend on the computer. The export window turns off what it cannot make. PNG sequence and GIF always work. On Linux, WebKitGTK may not offer MP4 (Ubuntu 24.04 does not), so use WebM there.

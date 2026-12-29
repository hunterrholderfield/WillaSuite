# WillaDraw

The vector illustration editor of WillaSuite.

```sh
pnpm install
pnpm --filter @willasuite/willadraw tauri dev   # the desktop app
pnpm --filter @willasuite/willadraw dev         # the same editor in a browser, at localhost:1440
```

## What it does

- **Draw:** pen, pencil, line, rectangle, ellipse, polygon, star and text.
- **Edit:** move, scale and turn; edit points and handles; join, cut and combine paths; clip; group; align and space out.
- **Color:** solid colors, linear and radial gradients, dashes, opacity, blend modes and saved swatches.
- **Organize:** layers, several boards per drawing, guides, grid, rulers and snapping.
- **Files:** saves `.willadraw`, opens and exports SVG, exports PNG and PDF, places images.

Not there yet: turning text into outlines, text on a path, brushes, symbols, effects and CMYK color. SVG files that use filters, masks or patterns open without those parts, and WillaDraw says so.

## How it works

| Folder       | What it holds                                                                               |
| ------------ | ------------------------------------------------------------------------------------------- |
| `src/model`  | The drawing itself: node types, path math, the layer tree. No interface code.               |
| `src/io`     | The file format, SVG import and export, PNG, PDF, and file access.                          |
| `src/state`  | The store with undo, every action, and the list of commands behind the menus and shortcuts. |
| `src/canvas` | The drawing surface, the tools, snapping and rulers.                                        |
| `src/ui`     | Panels, menus and dialogs.                                                                  |
| `src-tauri`  | The desktop side: dialogs, files, fonts.                                                    |

- Nodes are never changed in place. Undo keeps earlier documents, and unchanged nodes are not drawn again.
- All changes go through `edit()` in `src/state/store.ts`. Between `beginGesture()` and `endGesture()` they count as one undo step.
- Transforms are applied to the shapes themselves, so groups have none and stroke widths stay the same when a shape is resized.
- The PDF export puts in shapes and fonts, never a screenshot. Only text that a font file can't show just as the canvas does, such as emoji, goes in as a picture. Colors are RGB.
- The desktop side reads and writes only files that were picked in a dialog or handed over at launch.

Combining shapes and smoothing pencil strokes use [Paper.js](http://paperjs.org) (MIT).

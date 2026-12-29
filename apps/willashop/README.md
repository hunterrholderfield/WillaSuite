# WillaShop

The photo editor of WillaSuite. It works on layers and runs offline. Opening a picture never changes the original file.

```sh
pnpm tauri dev    # the desktop app
pnpm dev          # the interface alone, at http://localhost:1430
pnpm test         # pixel math
pnpm e2e          # the real interface in a browser
```

The browser tests use Playwright. The first time, run `pnpm exec playwright install chromium`.

## What it does

- **Layers:** pictures, text, shapes and adjustments, with masks, clipping, 17 blend modes and effects. Groups can hold layers and other groups, and take a mask, opacity, blending and effects of their own.
- **Tools:** move and transform, box, lasso and color selection, crop and straighten, brush, eraser, heal, clone, retouch, fill, gradient, text, shapes and color picker.
- **Adjustments:** 14 kinds, including levels, curves and white balance. They stay editable.
- **Filters:** 15 kinds, with a live preview.
- **Files:** opens PNG, JPEG, WebP, TIFF, GIF, BMP, PSD and its own `.willashop` projects. Exports PNG, JPEG, WebP and PSD.

## Limits

- Color is 8 bits per channel in sRGB. There is no CMYK, HDR or camera RAW.
- Images can have up to 120 megapixels, and 16,384 pixels on a side.
- PSD import turns text into pixels and leaves out adjustment layers. PSD export bakes adjustments in, and turns a group with effects into one picture. Other groups are kept both ways.
- Picking several layers is for grouping, reordering and deleting them. To move or scale them together, group them first.
- A group with effects, or with a clipped layer on it, always blends as one picture, even when it is set to pass through.
- There are no saved brushes yet.
- Projects with groups need this version of WillaShop or a newer one. Projects without groups still open in the first version.
- WebP export needs a web view that can write it. The Mac one cannot, and the app says so.

## How it is built

| Folder       | What it holds                                                               |
| ------------ | --------------------------------------------------------------------------- |
| `src/engine` | Pixels: compositing, brush strokes, filters, selections, history. No React. |
| `src/state`  | Open documents and every action that changes them.                          |
| `src/io`     | File formats, and the difference between desktop and browser.               |
| `src/ui`     | The interface. `interactions.ts` holds what each tool does when dragged.    |
| `src-tauri`  | The desktop shell.                                                          |

Layers are one flat list, bottom to top. A layer in a group names it in `parent`, and the group comes right after its contents. Change the order through `src/engine/tree.ts`, which keeps that true.

Document states are immutable, except that brush strokes edit a layer's canvas in place. Each stroke saves the changed rectangle before and after, which keeps undo small. After such an edit the layer object must be replaced, because thumbnails and cached bounds compare layers by identity.

Willa's pictures in `public/willa` and `src-tauri/icons` are copies of the `willashop` files in `packages/mascot/assets`.

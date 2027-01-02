# WillaPhoto

A photo library and RAW editor for WillaSuite.

```sh
pnpm tauri dev    # the desktop app
pnpm dev          # the app alone, in a browser at http://localhost:1490
pnpm test
pnpm e2e          # tests every tool in a real browser
```

## What it does

- **Library:** shows the folders you add, without moving or changing your files. Stars, flags, color labels, keywords, titles and captions, albums you fill by hand and albums that fill themselves from a saved search. Search and filters by camera, lens, date and more.
- **Compare:** two or more photos side by side, zoomed together.
- **Light and color:** exposure, contrast, highlights, shadows, whites and blacks, white balance in Kelvin for RAW files, vibrance, curves, a mixer for eight colors, color wheels, and black and white.
- **Detail:** texture, clarity, haze, sharpening, noise reduction, vignette, grain, lens distortion and color fringes.
- **Crop:** ratios, straightening and perspective.
- **Masks:** a brush, and straight and round fades, each limited to a brightness or a color if you like.
- **Repair:** heal or clone spots.
- **Looks:** ready-made ones and your own. Edits can be copied to any number of photos.
- **Export:** JPEG, PNG and TIFF, one photo or hundreds, with a size limit, names from a pattern, and sRGB or Display P3 colors.
- **WillaShop:** opens a photo there with its edits.

Edits never touch the original file. They are kept in the library and can be undone or changed at any time.

## What is missing

- HEIC photos.
- Automatic corrections for specific lenses. Set distortion and fringes by hand.
- Joining photos into a panorama or HDR picture.
- Face recognition, a map, slideshows, watermarks and shooting with the camera plugged in.
- Masks that find a person or the sky by themselves.
- Writing `.xmp` files. Ratings and keywords in them are read when a photo is added.

Cameras that came out recently may not be supported yet. Their photos appear in the grid when the camera saved a preview inside the file, but they cannot be edited.

## Where things are

| Path                 | What it holds                                                                           |
| -------------------- | --------------------------------------------------------------------------------------- |
| `src/model`          | Photos, edits, color, curves, geometry, looks and filters. No browser, no React.        |
| `src/model/types.ts` | What a photo and its edits are. Start here.                                             |
| `src/engine`         | The picture itself, painted with WebGL 2.                                               |
| `src/state`          | The open library, undo and every action the interface can take.                         |
| `src/host`           | What the app needs from the computer: one version for the desktop, one for a browser.   |
| `src/ui`             | The interface.                                                                          |
| `src-tauri`          | The library database, folder scanning, reading photos, small pictures and export files. |

One engine paints the screen, the small pictures and the exports, so they always match. It works in linear light with Rec. 2020 colors and converts at the very end. Large exports are painted in pieces.

Edits hold only what differs from the starting point. Positions of masks and repairs are measured in long edges of the uncropped photo, so they stay put when the crop changes.

The web side names photos only by number and can only reach folders that were picked in a dialog, added to the library or passed in by the hub.

## RAW files

RAW files are read with [rawler](https://github.com/dnglab/dnglab) (LGPL-2.1), from the dnglab project.

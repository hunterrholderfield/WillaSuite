<div align="center">

<img src="docs/images/willa-shake.gif" width="320" alt="Animated comic of Willa, a golden retriever, sitting on a rug, raising a paw to shake and putting it back down">

# WillaSuite

**An open source creative suite for Windows, macOS and Linux.**

[![License: MIT](https://img.shields.io/badge/license-MIT-d99a4e)](LICENSE.md)
![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-d99a4e)
![Status](https://img.shields.io/badge/status-early%20version-d99a4e)

</div>

WillaSuite is a set of free creative apps with one hub to open them from. There are apps for photos, drawings, motion graphics, video, sound, page layout, PDFs and frame-by-frame animation. One installer has them all, and you pick the ones you want.

## [Download WillaSuite](https://github.com/hunterrholderfield/willasuite/releases/latest)

The download page has install steps for Windows, Mac (Apple silicon only) and Linux. The installer always adds the hub, shows what each app does, and lets you pick all of them or just a few. Run it again to add more.

![The WillaSuite hub, with the nine apps hanging from a dog collar and a list of recent files below](docs/images/hub.png)

## The apps

| App              | What it's for                      | What it can do                                                                                                             |
| ---------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **WillaShop**    | Editing and retouching photos      | Layers, groups and masks, healing and cloning, 14 adjustments you can change later, and 15 filters. Opens and exports PSD. |
| **WillaDraw**    | Drawing logos and illustrations    | Pen, pencil, shapes and text, gradients, layers and several boards per drawing. Opens and exports SVG, exports PDF.        |
| **WillaEffects** | Creating motion graphics           | Keyframes on every property, a curve editor, masks, motion blur and 28 effects. Exports video, GIF and PNG.                |
| **WillaCut**     | Editing video                      | Any number of tracks, color correction, 15 transitions, titles, captions and a sound mixer.                                |
| **WillaSound**   | Recording and mixing audio         | Multitrack recording, noise and click repair, 19 live effects and automation. Exports WAV, AIFF, FLAC and MP3.             |
| **WillaPages**   | Laying out print and digital pages | Linked text frames, styles, tables and eight templates. Exports PDF for screen, or for print with color profiles.          |
| **WillaPDF**     | Reading, editing and signing PDFs  | Changes text and pictures in place, comments, forms, signatures and blacking out. Combines and reorders pages.             |
| **WillaToon**    | Animating frame by frame           | Brush, fill and eraser, onion skin, automatic in-betweens, a camera and sound. Exports video, GIF and sprite sheets.       |
| **WillaPhoto**   | Organizing and developing photos   | RAW files, stars and albums, curves and color wheels, masks, repair and looks. Exports JPEG, PNG and TIFF in bulk.         |

![Screenshots of WillaShop, WillaDraw, WillaEffects, WillaCut, WillaSound, WillaPages, WillaPDF, WillaToon and WillaPhoto](docs/images/apps.jpg)

The video and audio formats you can open and export depend on your computer. Each app's own page lists more of what it does, and some list what is missing: [WillaShop](apps/willashop/README.md), [WillaDraw](apps/willadraw/README.md), [WillaEffects](apps/willaeffects/README.md), [WillaCut](apps/willacut/README.md), [WillaSound](apps/willasound/README.md), [WillaPages](apps/willapages/README.md), [WillaPDF](apps/willapdf/README.md), [WillaToon](apps/willatoon/README.md) and [WillaPhoto](apps/willaphoto/README.md).

## Status

This is an early version, so expect bugs and keep copies of work that matters.

- The installers are not signed by Microsoft or Apple yet, so Windows and macOS warn you when you open them. The download page explains what to do.
- The apps have had little testing on Windows, and none by hand on a Mac.

If something goes wrong, please [report it on the issues page](https://github.com/hunterrholderfield/willasuite/issues). Say which app and which system you use, and what you were doing.

## Updates

From version 0.2.0 on, the hub finds new versions and installs them for you, for itself and the apps you have. If you have 0.1.0, run the new installer once. Your apps and files stay as they are.

## Meet Willa

Willa is a golden retriever and the mascot of the suite. The comic at the top is drawn from [this photo](assets/reference/willa.jpg). In the hub and on the app icons, Willa is a cartoon, with a different design for each app.

## Working on the code

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to set up the project, where things are and how to add an app.

## License

WillaSuite is open source under the [MIT License](LICENSE.md). You can use, change and share it, including commercially.

Some parts come from other projects under their own licenses. WillaPhoto reads RAW files with [rawler](https://github.com/dnglab/dnglab) (LGPL-2.1), and WillaSound writes MP3 files with [lamejs](https://github.com/breezystack/lamejs) (LGPL-3.0).

Created and maintained by [**ANOMALIZING LLC**](https://anomaliz.ing).

WillaSuite is an independent project with its own code, names and artwork. It is not affiliated with or endorsed by Adobe.

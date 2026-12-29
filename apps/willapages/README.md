# WillaPages

The page layout app of WillaSuite, for magazines, books, reports, posters, cards and slides.

```sh
pnpm install
pnpm --filter @willasuite/willapages tauri dev   # the desktop app
pnpm --filter @willasuite/willapages dev         # the same editor in a browser, at localhost:1480
```

## What it does

- **Pages:** single or facing pages, base pages that repeat behind others, page numbers and sections, margins, columns, bleed, guides and a baseline grid.
- **Text:** frames that link so text flows on, paragraph and character styles, balanced line breaks, hyphenation in 14 languages, drop caps, lists, tabs, rules, links, find and replace, and a table of contents.
- **Items:** pictures with cropping, shapes, lines, tables, layers, text wrap, shadows, snapping and alignment.
- **Color:** CMYK and RGB swatches, tints and spot inks. Colors are shown as they print on the chosen paper, for five kinds of printing or with an ICC profile from a print shop. The Print colors view also shows photos and the tint of the paper.
- **Output:** PDF for print (PDF/X-4 with everything in inks, photos too, bleed, crop marks) or screen (links, bookmarks), and PNG. A list of checks points out problems before you export.
- **Start:** eight templates. Places `.txt`, `.md`, PNG, JPEG, WebP, GIF and SVG files.

Not there yet: right-to-left text, gradients, text on a path, footnotes, merged table cells, and opening files from other layout apps. The PDF/X-4 files pass our own checks, but no certified checker has seen them yet.

## How it works

| Folder       | What it holds                                                                           |
| ------------ | --------------------------------------------------------------------------------------- |
| `src/model`  | The document: types, text editing, styles, geometry. No interface code.                 |
| `src/text`   | Typesetting: fonts, line breaking, flow through frames, wrap, and where the caret goes. |
| `src/render` | Draws a page on a canvas. The work area, thumbnails and PNG export share it.            |
| `src/color`  | Reads ICC profiles and turns colors, photos and drawings into inks and back.            |
| `src/canvas` | The work area: tools, handles, snapping, rulers and typing on the page.                 |
| `src/io`     | The file format, PDF and PNG export, checks, text import, contents and templates.       |
| `src/state`  | The store with undo, every action, files, recovery, and the commands behind the menus.  |
| `src/ui`     | Panels, menus and dialogs.                                                              |
| `src-tauri`  | The desktop side: dialogs, files, fonts.                                                |

- Text is set from the font files themselves with [fontkit](https://github.com/foliojs/fontkit), never by the web view. That is why lines break the same on every system, on screen and in the PDF.
- All changes go through `edit()` in `src/state/store.ts`. Between `beginGesture()` and `endGesture()` they count as one undo step.
- Items belong to a page and are measured in points from its top left corner. `spreads()` in `src/model/doc.ts` places pages on the pasteboard.
- CMYK swatches keep their exact inks. RGB colors and photos are converted with the profile of the document (`setup.profile`), relative colorimetric with black point compensation. Pure black in RGB colors and drawings becomes black ink alone, and black and white JPEGs print with black ink only. The Print colors view does not know about that last rule and shows them in four inks.
- A flat color in an SVG that equals the plain RGB of a CMYK swatch stands for that swatch, so drawings match the shapes around them.
- The desktop side reads and writes only files that were picked in a dialog or handed over at launch.

The fonts in `public/fonts` are under the SIL Open Font License, see `public/fonts/LICENSES.txt`.
The color profiles in `public/profiles` are CC0, see `public/profiles/LICENSES.txt`.

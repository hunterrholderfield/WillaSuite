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
- **Color:** CMYK and RGB swatches, tints and spot inks.
- **Output:** PDF for print (CMYK, bleed, crop marks) or screen (links, bookmarks), and PNG. A list of checks points out problems before you export.
- **Start:** eight templates. Places `.txt`, `.md`, PNG, JPEG, WebP, GIF and SVG files.

Not there yet: ICC color profiles and PDF/X, right-to-left text, gradients, text on a path, footnotes, merged table cells, and opening files from other layout apps. Photos in a print PDF stay RGB.

## How it works

| Folder       | What it holds                                                                           |
| ------------ | --------------------------------------------------------------------------------------- |
| `src/model`  | The document: types, text editing, styles, geometry. No interface code.                 |
| `src/text`   | Typesetting: fonts, line breaking, flow through frames, wrap, and where the caret goes. |
| `src/render` | Draws a page on a canvas. The work area, thumbnails and PNG export share it.            |
| `src/canvas` | The work area: tools, handles, snapping, rulers and typing on the page.                 |
| `src/io`     | The file format, PDF and PNG export, checks, text import, contents and templates.       |
| `src/state`  | The store with undo, every action, files, recovery, and the commands behind the menus.  |
| `src/ui`     | Panels, menus and dialogs.                                                              |
| `src-tauri`  | The desktop side: dialogs, files, fonts.                                                |

- Text is set from the font files themselves with [fontkit](https://github.com/foliojs/fontkit), never by the web view. That is why lines break the same on every system, on screen and in the PDF.
- All changes go through `edit()` in `src/state/store.ts`. Between `beginGesture()` and `endGesture()` they count as one undo step.
- Items belong to a page and are measured in points from its top left corner. `spreads()` in `src/model/doc.ts` places pages on the pasteboard.
- The desktop side reads and writes only files that were picked in a dialog or handed over at launch.

The fonts in `public/fonts` are under the SIL Open Font License, see `public/fonts/LICENSES.txt`.

# WillaPDF

The PDF app of WillaSuite: read, edit, fill in and sign PDFs.

```sh
pnpm install
pnpm --filter @willasuite/willapdf tauri dev   # the desktop app
pnpm --filter @willasuite/willapdf dev         # the same app in a browser, at localhost:1500
```

## What it does

- **Read:** page pictures, bookmarks, links, find, zoom, print.
- **Mark up:** highlight, underline, strike out, notes, pen, shapes, arrows and stamps. They are saved as normal PDF comments, so other apps show them, and they can still be changed here.
- **Edit:** change, restyle, move or delete the text and pictures a PDF came with, and add text, pictures and form fields. Lines break again when a paragraph changes.
- **Black out:** saving takes the words, pictures and drawings under a box out of the file. The result is read back to check that the words are gone. Where a picture or drawing is only partly covered, the whole page becomes a picture, and the app says so.
- **Fill & sign:** fill in forms, place a signature (drawn, typed or from a photo), initials, ticks and the date. Sign with a digital ID, make one, and check whether a signed file was changed.
- **Pages:** reorder, turn, duplicate, delete, add blank pages or pages from other PDFs and pictures, and combine files.
- **Output:** PDF, a fixed PDF without comments or fields, PNG, JPEG or text. Passwords use AES-256.

Not there yet:

- Scanned pages have no text to edit or find, because there is no text recognition.
- Right-to-left text and text in fonts without a letter table can be read but not changed.
- Scripts in forms do not run, and XFA forms are not supported.
- When files are combined, form fields of the added files become plain text and boxes.
- Saving changes to a signed file removes its digital signature, after a question. Files with a password cannot be signed digitally.
- A file that only limits printing or copying is saved without those limits.
- Checking a signature shows whether the file changed. It does not check who the signer is, whether their certificate was withdrawn, or add a time stamp from a server.

## How it works

| Folder      | What it holds                                                                                   |
| ----------- | ----------------------------------------------------------------------------------------------- |
| `src/model` | The document, geometry, text wrapping and finding. No interface code.                           |
| `src/pdf`   | Reading and changing page instructions, writing files, forms, blacking out, digital signatures. |
| `src/view`  | The pages on screen, and everything that is drawn or typed on them.                             |
| `src/state` | The store with undo, files, recovery, search, and the commands behind the menus.                |
| `src/ui`    | Menus, panels and dialogs.                                                                      |
| `src/io`    | Opening and saving files.                                                                       |
| `src-tauri` | The desktop side: dialogs, files, links and printing.                                           |

- [pdf.js](https://github.com/mozilla/pdf.js) draws pages, and [pdf-lib](https://github.com/cantoo-scribe/pdf-lib) writes files. [Forge](https://github.com/digitalbazaar/forge) handles digital IDs and [fontkit](https://github.com/foliojs/fontkit) measures text.
- The opened file is never changed in memory. A page holds a list of changes, and `build()` in `src/pdf/build.ts` applies them when saving. Unchanged files are written back byte for byte.
- `src/pdf/content.ts` runs the instructions of a page and notes where each letter and picture comes from. `blocks.ts` joins letters into paragraphs. An edit takes out only the letters that changed, and sets new ones in the font of the file. Words with letters that font lacks use a Liberation font.
- Pages with changed text or pictures are built as a one-page PDF and drawn by pdf.js, so the screen shows what will be saved.
- Points are in PDF units with y up. `pageToView()` in `src/model/geometry.ts` turns them into pixels.
- All changes go through `edit()` in `src/state/store.ts`.
- The desktop side reads and writes only files that were picked in a dialog or handed over at launch, and opens only web and mail links.
- Unsaved work is backed up in the web view's storage and comes back after a crash. Documents with a password are not backed up.

The fonts in `public/fonts` and `public/sign` are under the SIL Open Font License, see `public/fonts/LICENSES.txt`.

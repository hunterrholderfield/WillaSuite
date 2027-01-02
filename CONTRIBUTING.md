# Working on WillaSuite

## Set up

Install [Node.js 22 or newer](https://nodejs.org), [pnpm](https://pnpm.io) and [what Tauri needs on your system](https://v2.tauri.app/start/prerequisites/). Then:

```sh
pnpm install
pnpm hub        # opens the hub and reloads as you edit
```

Before you open a pull request:

```sh
pnpm format && pnpm typecheck && pnpm test
cargo fmt --all && cargo clippy --workspace --all-targets && cargo test --workspace
```

## Where things are

| Folder              | What it holds                                                   |
| ------------------- | --------------------------------------------------------------- |
| `apps/hub`          | The WillaSuite hub. It opens first and launches the other apps. |
| `apps/<app id>`     | One folder per app, such as `apps/willashop`.                   |
| `packages/ui`       | Shared look: colors, fonts, buttons, fields, dialogs, messages. |
| `packages/catalog`  | `apps.json`, the one list of apps that everything else reads.   |
| `packages/mascot`   | Willa's artwork and animation.                                  |
| `crates/suite-core` | Shared desktop code: finding and launching apps, recent files.  |
| `installer`         | The installer that holds every app and lets people pick.        |

## Adding an app

The hub finds and launches an app without any changes to the hub when the app follows these rules.

1. **Catalog.** The app is listed in `packages/catalog/apps.json`. `description` is what the installer shows beside the app. `opens` holds the file extensions the hub passes to it. Each extension belongs to one app.
2. **Names.** The Cargo package, and so the executable, is named after the app id: `willashop`. In `tauri.conf.json`, `productName` is the app name, `WillaShop`, and `identifier` is `ing.anomaliz.willasuite.willashop`.
3. **Workspace.** Put the desktop side in `apps/<app id>/src-tauri`, with `version.workspace = true` and `tauri.workspace = true`. Do not add a lockfile or `[profile]` section there. All apps build into the root `target` folder, which is where the hub looks during development.
4. **Port.** The development server uses its own port: hub 1420, WillaShop 1430, WillaDraw 1440, WillaEffects 1450, WillaCut 1460, WillaSound 1470, WillaPages 1480, WillaPhoto 1490, WillaPDF 1500, WillaToon 1510. Set the same port in `vite.config.ts` and `tauri.conf.json`.
5. **Opening files.** Files to open arrive as plain command line arguments, each an absolute path.
6. **One window.** Use `tauri-plugin-single-instance`. The hub starts the executable again when the app is already open, and the running copy should come forward and open any files it is given.
7. **Recent files.** Call `suite_core::recents::record("willashop", &path)` whenever a file is opened or saved. It then shows up in the hub.
8. **Installers.** Nothing to add: the Installers workflow finds every app with a `src-tauri/tauri.conf.json`. A pull request builds only the apps whose desktop side it changes, or all of them when it changes shared desktop code. To build them all, start the workflow by hand. It also puts them all into the suite installer, which reads its list from the catalog.

To try an app from the hub, build it once with `pnpm tauri build --debug --no-bundle` in its folder, then run `pnpm hub`.

## The suite installer

`installer/build.mjs` packs the finished installers of the hub and every app into one file per system: `WillaSuite-Setup-Windows.exe` (NSIS), `WillaSuite-Setup-Mac.pkg` and `WillaSuite-Setup-Linux.run`. Each app stays a separate install underneath, so it can be updated or removed on its own. The Installers workflow builds and tries all three. On a pull request that changes the installer or the catalog, it uses the apps from the newest full run on `main`, which GitHub keeps for 14 days, and builds the ones that run does not have, such as a new app. Keep an app's `description` in the catalog to 72 letters: it gets two lines on the Windows page, which has room for ten apps.

## Making a release

1. **Version.** Change `version` under `[workspace.package]` in `Cargo.toml`, run `cargo update --workspace`, and add a part for that version to `CHANGELOG.md`. Merge that into `main`.
2. **Installers.** Start the [Installers workflow](https://github.com/hunterrholderfield/willasuite/actions/workflows/installers.yml) by hand on `main` and wait until every job passes. If a machine was not available, choose "Re-run failed jobs".
3. **Draft.** Start the [Release workflow](https://github.com/hunterrholderfield/willasuite/actions/workflows/release.yml) by hand on `main`. It takes the installers from step 2 and stops if one is missing.
4. **Publish.** Open the draft on the [releases page](https://github.com/hunterrholderfield/willasuite/releases), try the installers, and press Publish. This also creates the version tag.

To replace a draft, run step 3 again. Changes made to the draft by hand are lost, so change the text in `CHANGELOG.md` or `.github/release/notes.md` instead.

## Shared interface

Import `@willasuite/ui/styles.css` once, wrap the app in `ToastProvider`, and use the `--w-*` variables instead of fixed colors so that light and dark both work.

## Original work only

WillaSuite does the same jobs as well-known creative apps with its own code, names, icons and layout. Do not copy code, artwork or interface designs from other products.

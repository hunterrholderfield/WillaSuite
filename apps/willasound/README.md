# WillaSound

The audio recorder, editor and mixer of WillaSuite.

```sh
pnpm install
pnpm --filter @willasuite/willasound tauri dev   # the desktop app
pnpm --filter @willasuite/willasound dev         # the same editor in a browser, at localhost:1470
```

On Linux, building the desktop app also needs `libasound2-dev`.

New here? Choose File, Open the example.

## What it does

- **Record:** any input, onto one or more tracks, while the rest plays.
- **Edit a sound:** cut, paste, fade and more on the waveform, down to single samples. Show frequencies and select a box in them to lower or heal only that part.
- **Repair:** noise reduction, clicks, clipping, hum, long pauses, uneven voices.
- **Change:** length, pitch, speed, loudness to a target. Make tones, noise and click tracks.
- **Mix:** tracks, buses, sends, 19 live effects, automation, crossfades, markers, metronome.
- **Files:** saves `.willasound`; imports WAV, AIFF, MP3, FLAC, OGG, Opus and M4A; exports WAV, AIFF, FLAC and MP3, as a mix or one file per track.

Not there yet: plug-ins (VST and AU), surround, MIDI, hearing effects on the input while recording, video, and saved effect presets.

## How it works

| Folder       | What it holds                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------------- |
| `src/model`  | The session and the samples. Start with `types.ts`.                                                   |
| `src/dsp`    | Sound processing: `effects` run live, `processes` need a whole selection. No interface code.          |
| `src/engine` | The mixer, playback, recording and rendering.                                                         |
| `src/io`     | File formats, the session file and crash recovery.                                                    |
| `src/state`  | The store with undo, every edit, playback control and the commands behind the menus.                  |
| `src/ui`     | The interface: `wave` for one sound, `mix` for the timeline and mixer, `effects`, `meter` and `time`. |
| `src-tauri`  | The desktop side: dialogs, files and recording.                                                       |

- Samples are never changed. A sound is a list of pieces of sample buffers, so cutting a long recording is instant and undo costs almost no memory.
- The same `Mixer` runs live in the audio thread and in the export, so a file sounds like what you heard.
- All changes go through `edit()` in `src/state/store.ts`. Between `beginGesture()` and `endGesture()` they count as one undo step.
- The desktop app records through the system directly, because web views do not reliably allow a microphone. In a browser it uses the browser's own recording.
- MP3, FLAC, OGG, Opus and M4A are decoded by the system's web view, so what opens can differ between computers. WAV and AIFF always open.

To add an effect, add an entry to a file in `src/dsp/effects`. It appears in the list, gets automation and saves with no other changes.

MP3 export uses [lamejs](https://github.com/breezystack/lamejs) (LGPL-3.0), which is loaded as a file of its own.

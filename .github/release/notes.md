{{changes}}

## Download

One installer has the hub and every app. It shows what each app does, and you pick the ones you want.

{{suites}}

<details>
<summary><strong>Single apps</strong></summary>

You only need these if you don't want to use the installer above. The hub finds and opens the apps you install.

{{downloads}}

</details>

## Install

<details>
<summary><strong>Windows</strong></summary>

You need Windows 10 or 11 on a regular (x64) PC.

1. Run `WillaSuite-Setup-Windows.exe`.
2. Windows may say it "protected your PC", because the installers are not signed yet. Choose **More info**, then **Run anyway**.
3. Pick your apps and choose **Install**.
4. Open WillaSuite from the Start menu.

To add apps later, run the installer again.

</details>

<details>
<summary><strong>Mac</strong></summary>

You need a Mac with Apple silicon (M1 or newer). Intel Macs are not supported yet.

1. Open `WillaSuite-Setup-Mac.pkg`. The Mac blocks it, because Apple has not checked it. Close that message.
2. Go to **System Settings**, then **Privacy & Security**. Scroll down and choose **Open Anyway**.
3. Pick your apps and install them.
4. Open WillaSuite from Applications.

To add apps later, run the installer again. If you install a single app from its disk image instead, drag it to **Applications**, open it once, and allow it the same way.

</details>

<details>
<summary><strong>Linux</strong></summary>

You need an x86-64 computer with Ubuntu 24.04, Debian 13, Fedora 40 or anything newer.

- **Ubuntu, Debian and Fedora:** open a terminal in the folder with the download, run `sh WillaSuite-Setup-Linux.run`, and pick your apps. To add apps later, run it again.
- **Others:** get the `.AppImage` files under "Single apps", put them in one folder, allow them to run with `chmod +x Willa*.AppImage`, and open WillaSuite. On some systems you need to install FUSE 2 first.

For MP4 in WillaCut, also install your system's GStreamer codec packages, such as `gstreamer1.0-libav`.

</details>

## Updates

**Coming from 0.1.0?** That version can't update itself, so run the new installer once. Your files stay as they are.

After that, the hub finds and downloads new versions of itself and of the apps you have. Windows installs them without questions, and Mac and Linux ask for your password. If you use the `.AppImage` files, the hub only tells you about a new version and links to it.

## Good to know

- This is an early version. Keep copies of work that matters.
- WillaPDF, WillaToon and WillaPhoto are new and have only been tried by hand on Linux.
- WillaPhoto can't open HEIC photos, the usual kind from an iPhone. Of the RAW kinds, only DNG has been tried.
- WillaPDF can't read the words in scanned pages. Before you rely on a PDF you saved, open it once to check it.
- WillaPhoto uses [rawler](https://github.com/dnglab/dnglab) (LGPL-2.1) and WillaSound uses [lamejs](https://github.com/breezystack/lamejs) (LGPL-3.0). The source code of this version is attached below.
- Something wrong? [Report it here]({{repo}}/issues/new) and say which app and which system you use.

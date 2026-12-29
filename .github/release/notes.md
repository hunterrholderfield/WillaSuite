{{changes}}

## Download

Get the hub first, then any apps you want. The hub finds and opens the apps you install.

{{downloads}}

Everything at once: {{bundles}}

## Install

<details>
<summary><strong>Windows</strong></summary>

You need Windows 10 or 11 on a regular (x64) PC.

1. Run the file you downloaded.
2. Windows may say it "protected your PC", because the installers are not signed yet. Choose **More info**, then **Run anyway**.
3. Open WillaSuite from the Start menu.

</details>

<details>
<summary><strong>Mac</strong></summary>

You need a Mac with Apple silicon (M1 or newer). Intel Macs are not supported yet.

1. Open the file you downloaded, agree to the license, and drag the app to **Applications**.
2. Open the app. The Mac blocks it, because Apple has not checked it. Close that message.
3. Go to **System Settings**, then **Privacy & Security**. Scroll down and choose **Open Anyway**.

Do this once for each app. If you open an app from the hub and nothing happens, open it once from Applications first.

</details>

<details>
<summary><strong>Linux</strong></summary>

You need an x86-64 computer with Ubuntu 24.04, Debian 13, Fedora 40 or anything newer.

- **Ubuntu and Debian:** download the `.deb` files, then run `sudo apt install ./Willa*.deb` in that folder.
- **Fedora:** download the `.rpm` files, then run `sudo dnf install ./Willa*.rpm` in that folder.
- **Others:** put the `.AppImage` files in one folder, allow them to run with `chmod +x Willa*.AppImage`, and open WillaSuite. On some systems you need to install FUSE 2 first.

For MP4 in WillaCut, also install your system's GStreamer codec packages, such as `gstreamer1.0-libav`.

</details>

## Good to know

- This is an early version. Keep copies of work that matters.
- Installing a newer version replaces the old one and keeps your files.
- Something wrong? [Report it here]({{repo}}/issues/new) and say which app and which system you use.

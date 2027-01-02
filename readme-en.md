<div align="center">

<img src="./src/assets/images/app-icon.png" width="120" alt="">

# MusicFree

[中文](./readme.md) | **English**

![GitHub Repo stars](https://img.shields.io/github/stars/M9638318/Musicfree)
![GitHub forks](https://img.shields.io/github/forks/M9638318/Musicfree)
![GitHub License](https://img.shields.io/github/license/M9638318/Musicfree)
![GitHub Downloads (all assets, all releases)](https://img.shields.io/github/downloads/M9638318/Musicfree/total)
![GitHub Issues](https://img.shields.io/github/issues/M9638318/Musicfree)

</div>

> [!IMPORTANT]
> **This repository is an unofficial personal fork of [maotoumao/MusicFree](https://github.com/maotoumao/MusicFree), shipping both Android (arm64-v8a) and Windows desktop (x64) installers.** The fork focuses on a complete TXT playlist import flow, plus automatic translation of foreign lyrics, automatic switching away from trial clips and automatic cross-plugin lyric search. Everything else follows upstream. The Windows desktop source lives in [`windows-desktop/`](./windows-desktop) and matches the Android enhancements. For the original app (Android / HarmonyOS) and upstream desktop builds (macOS / Linux etc.), go to upstream. This fork follows upstream's license and usage terms; copyright belongs to the original author.

## Introduction

This repository is based on upstream MusicFree, a free, plugin-based, customizable, ad-free music player that supports Android and HarmonyOS with dedicated layouts for phones, tablets, foldables and in-car landscape screens. This fork builds an Android release APK and maintains a Windows desktop app (based on upstream MusicFreeDesktop) under [`windows-desktop/`](./windows-desktop) with the same enhancements.

- Upstream repository: <https://github.com/maotoumao/MusicFree>
- Upstream desktop repository: <https://github.com/maotoumao/MusicFreeDesktop> (this fork's Windows desktop source: [`windows-desktop/`](./windows-desktop))
- Upstream docs / plugin guides: <https://musicfree.catcat.work> (this fork does not publish updates through the upstream WeChat account)

> [!NOTE]
> - Any paid, "ad-free" or "cracked" version you find elsewhere is fake — this is an open-source project. **Please report paid versions.**
> - This fork is shared after personal use; updates are irregular. **It is not an official build and is not affiliated with the original author or the upstream WeChat account.**
> - Third-party plugins and the data they produce have nothing to do with this app. Use them legally and delete any copyrighted data in time.
> - **Do not promote this app as a "VIP" or "cracked" player.** Like upstream, this fork **ships no music sources and no cracking features**; example plugins wrap public web APIs and filter out VIP, preview and paid songs.
> - If you write about this project, please **describe it truthfully**, do not invent features, and mention that it is a personal fork of upstream MusicFree. When in doubt, the code and this repository prevail.

## What this fork changes

- **TXT playlist import**: **Home → playlist area top-right `⋮` → Import playlist from TXT**. Supports background matching, resumable progress, playback checks and trial-clip filtering. The import screen links to [GoMusic · Playlist Export](https://music.unmeta.cn/) and can switch between `Title - Artist` and `Artist - Title` line order.
- **Auto-translate foreign lyrics**: when a plugin provides no translation, lyrics are translated into Simplified Chinese and cached locally; existing translations are shown by default and can be switched in the lyrics view.
- **Auto-switch from trial clips**: if measured playback duration is much shorter than the nominal duration, the player looks for a full version from another enabled plugin and notifies you; happens once per song and does not affect local music.
- **Sound effect fallback (system equalizer)**: upstream's in-house audio effect engine (equalizer / effects / effect packs) is a closed-source component enabled only in officially signed builds. On non-official builds, opening sound effects automatically switches to the **Android system equalizer** (on/off, device presets, manual bands; depends on device support); if the device has none, the unavailable notice is shown and music plays without effects.
- **LAN multi-device sync playback**: multiple Android devices running this fork on the same Wi-Fi can follow one master that controls playback, position and media volume; any follower can be promoted to master from the master's panel. Entry: the **master / follower quick switch at the bottom of Now Playing** (works even with no song), **Now Playing → top-right `⋮` → LAN sync playback**, or **Settings → Playback → LAN sync playback**. Followers calibrate their clock offset against the master and align to the master clock; state frames carry the full track so every device plays the same song. Each device still decodes with its own plugins (roughly 100-300 ms drift depending on network and Bluetooth latency).
- **Incremental updates (no APK reinstall)**: **Backup & Restore → Incremental update** checks online for JS patches (`.mfpatch`) or imports a local patch file, verifies SHA256 and host compatibility, and applies on restart without rebuilding/reinstalling the full APK. Changes that touch native modules still require a full APK.
- **Self-contained builds**: TagLib and utfcpp sources are vendored, so no submodule init is needed. GitHub Actions signs release builds with the bundled `android/app/debug.keystore`, so they can be installed over older builds with the same signature.
- **Windows desktop app**: under [`windows-desktop/`](./windows-desktop), based on upstream MusicFreeDesktop, with the same enhancements as the Android fork: TXT playlist import (drag & drop, encoding detection, multi-plugin background matching, resumable progress, candidate selection, local playlist creation), auto-switch from trial clips, auto-translation of foreign lyrics (Youdao / Tencent first, optional Baidu Translate AppID/key and DeepL key as fallbacks) and automatic cross-plugin lyric search when lyrics are missing. Matching switches and descriptions are added in Settings; the existing audio effects system is untouched.
- Everything else (playback, lyrics, themes, local music, backup & restore, etc.) matches upstream. See [changelog.md](./changelog.md) and [Releases](https://github.com/M9638318/Musicfree/releases) for this fork's additions.

## Features

- **Plugin-based**: the app is only a player and **ships no music sources**. Online search, playback and playlist import all come from **plugins**; local music plays directly. This fork bundles no plugins either.
- **What plugins can provide**: search (songs, albums, artists, playlists), playback, album and artist pages, charts, recommended playlists, comments, importing songs and playlists, lyrics, and more.
- **TXT playlist import** *(this fork)*: see [TXT playlist import](#txt-playlist-import) below.
- **Local music**: scan audio on the device and SD cards (including m4b audiobooks), browse by folder / album / artist, or open files from the system file manager with MusicFree.
- **Lyrics**: cached lyrics, display of lyric translations, time offset, manual search and linking, and custom editing. This fork adds **auto-translation of foreign lyrics** (**Settings → Lyrics**). Android supports a floating lyric card or a status-bar lyric line.
- **Playback**: an in-house playback engine with sleep timer, playback speed, a mobile-data switch, automatic source fallback, and playing alongside other apps. This fork adds **auto-switch from trial clips** (**Settings → Playback**) and a **system equalizer** fallback on non-official builds.
- **Themes**: light / dark / follow system, plus multiple custom themes, each with its own colors and background image; the accent color can be picked from the theme's background image.
- **Adaptive layouts**: phones in portrait and landscape, tablets, foldables and wide in-car screens each get tailored layouts (split collection pages, side-by-side cover and lyrics, and more).
- **Backup & restore**: export to the device or WebDAV and choose what to include. Preview a backup before restoring. When restoring playlists or starred playlists, choose whether to append or replace.
- **Privacy**: app data is stored on your device by default. If you choose to upload to WebDAV, the selected backup contents are uploaded. The app collects no personal information.

## Incremental updates (no APK reinstall)

Starting with v1.0.8, **Backup & Restore → Incremental update** offers:

1. **Online update**: **Check for updates** → **Download & install** → **Restart now**;
2. **Local import**: copy a `.mfpatch` file to your phone, choose **Import local patch file** → **Restart now**;
3. **Restore built-in**: **Restore built-in version** returns to the bundle shipped with the APK.

A patch is a zip containing `manifest.json` (version, minimum host capability, bundle SHA256) and a Hermes-compiled `bundle.jsbundle`. Both the archive and bundle checksums plus the host version are verified before install, and again at startup, so a damaged patch falls back to the built-in bundle.

**Scope**: pure-JS UI, entry points, translations, parsers and sync logic can be patched. New Android native modules, permission changes, React Native upgrades or new image resources still require a full APK.

Build a patch: `node scripts/build-js-patch.mjs --version js-1.0.8.1 --notes "what changed"`.

## LAN sync playback

With multiple Android phones running this fork on the same Wi-Fi:

1. On the master, tap the **LAN sync** bar at the bottom of Now Playing and choose **Set as master** (or use **Now Playing → top-right `⋮` → LAN sync playback** / **Settings → Playback → LAN sync playback**); you can pick a role with no song playing.
2. On the other phones, use the same entry and choose **Set as follower**; they are discovered automatically.
3. Song changes, play/pause, seeking and media volume changes on the master are mirrored by all followers, which play the same song.
4. To switch master, tap **Make master** next to a follower in the master's panel, or choose **Set as master** on the target device.

Followers periodically probe the master with ping/pong timestamp exchanges to estimate the difference between the two system clocks; the panel shows whether clocks are aligned and the measured drift. Each device decodes with its own plugins while state frames carry the full track (including embedded sources and plugin fields), so playback is aligned to a common clock rather than sample-identical; expect roughly 100-300 ms drift. Use the same enabled plugins on every device and disable battery restrictions if you want reliable background following.

## TXT playlist import

Match a TXT song list from another platform into a MusicFree playlist in bulk.

> [!TIP]
> **Need a TXT file?** Use **[GoMusic · Playlist Export](https://music.unmeta.cn/)**: paste a public playlist link or Kugou code → check the song count → choose the `Title - Artist` or `Artist - Title` format (tick "original titles" if you want to keep Live / Remix / instrumental tags) → copy the result or download the TXT → import it here. No music account login is required; only the public playlist text is read. For playlists over 500 songs, enable "500 per batch"; private playlists must be made public first.

### How to use

1. Install and enable at least one music source plugin (see **Plugins** below).
2. Open **Home → playlist area top-right `⋮` → Import playlist from TXT**; the in-app **Export a TXT playlist from GoMusic** button opens <https://music.unmeta.cn/> directly.
3. Choose the line order (`Title - Artist` or `Artist - Title`) matching your TXT, then pick the file. Switching order while a file is loaded clears it and asks you to pick the file again.
4. Tap **Match songs**: matching runs in the **background**, so you can leave the page; a toast notifies you when it finishes, and interrupted runs can be resumed.
5. Each candidate is checked for a working audio URL and audio size, filtering out "found but unplayable" and ~30-second trial clips. Tap any row to pick another version or clear the match.
6. Tap **Add N songs to a playlist** and choose an existing playlist or create a new one.

### Supported TXT formats

- One song per line: `Title - Artist`, `Artist - Title` (switchable), or titles only
- Column-based: `Tab`, `|`, `/` or `,` separators with an optional third album column; header rows are skipped
- Key-value lines: `Title: ... Artist: ... Album: ...`
- Optional numbering / bullet prefixes; UTF-8 and UTF-16 encodings (GBK/GB18030 is not supported — convert to UTF-8 first); up to 2 MB and 1000 songs per file

### Matching and playback notes

- **Matching**: resolves playback URLs through plugins and sends a 1-byte Range request to probe audio size, filtering out missing URLs, errors, empty URLs and trial clips.
- **Playback**: if the measured duration is much shorter than the nominal duration (e.g. only ~30 seconds), the player automatically looks for a full version from another enabled plugin and notifies you. Disable it in **Settings → Playback → Auto-switch from trial clips**.
- **Limits**: auto-switching needs at least two working source plugins. If every installed plugin only offers a trial clip, no full version can be found — switch plugins or sources manually. Playability depends on plugins; this project provides no sources.

### Auto-translation of foreign lyrics

- When a plugin provides no translation, foreign lyrics are translated into Simplified Chinese and cached on the device for next time; if translation fails or line counts differ, the original lyrics are kept.
- Disable it in **Settings → Lyrics → Auto-translate foreign lyrics**.

## Plugins

A plugin is a CommonJS module that implements the plugin protocol: search, playback sources, album and artist details, playlist import, lyrics and so on. Plugin authors only handle inputs and outputs; MusicFree takes care of paging, caching and the rest. See the [plugin development docs](https://musicfree.catcat.work/plugin/introduction.html).

- If you use third-party plugins, judge their safety yourself (*do not install things from unknown sources*). Losses caused by malicious plugins are not this app's responsibility.
- Plugins may produce copyrighted data unrelated to this app. Use them at your own discretion and delete such data in time. This app does not endorse or provide any cracking; you can host your own offline music library instead.

To install a plugin, go to **Side drawer → Plugins → Add plugin (top right) → Install from URL / Install from File**. Both `.js` files and `.json` manifests are supported. Example plugins are available in [MusicFreePlugins](https://github.com/maotoumao/MusicFreePlugins) and can be installed from <https://raw.gitcode.com/maotoumao/MusicFreePlugins/raw/master/plugins.json>. Upstream filters out VIP, preview and paid songs; this fork does not provide cracking or VIP-bypass plugins either.

Subscriptions are managed in **Side drawer → Plugins → top-right menu → Subscription sources → Add subscription**. Besides the upstream example library above, there are community-maintained subscriptions; they are third-party, not bundled or endorsed by this project, so check their safety and legality yourself.

See the [illustrated installation guide](https://musicfree.catcat.work/usage/mobile/install-plugin.html).

## Download

Installers built from this fork are published on **[this repository's Releases page](https://github.com/M9638318/Musicfree/releases)**.

### Windows desktop (x64)

- Direct download: [MusicFree-1.0.2-win32-x64-setup.exe](https://github.com/M9638318/Musicfree/releases/download/windows-v1.0.2/MusicFree-1.0.2-win32-x64-setup.exe)
- Release page: [windows-v1.0.2](https://github.com/M9638318/Musicfree/releases/tag/windows-v1.0.2)
- SHA256: `ce6db0540b679433dd310f4202d8c4c95c39f9e8eb58a115088ab9e793bb8d8b`
- Requires Windows 10 / 11 x64. Standard setup wizard: installs to `C:\Program Files\MusicFree` by default, creates Start Menu shortcuts and an Apps & Features uninstall entry, optionally creates a desktop shortcut (unchecked by default), registers "Open with" entries for audio files, `.mfeffect` effect packs and the `musicfree://` protocol, and keeps user data in `%APPDATA%` on uninstall.
- Note: the installer was cross-built on Linux and has not been installed on a real Windows machine yet. See [`windows-desktop/README.md`](./windows-desktop/README.md) for features, source and local build instructions.

### Android (arm64-v8a)

The latest is `v1.0.9-txt-import`:

- Direct download: [MusicFree-v1.0.9-txt-import-arm64-v8a.apk](https://github.com/M9638318/Musicfree/releases/download/v1.0.9-txt-import/MusicFree-v1.0.9-txt-import-arm64-v8a.apk)
- Checksum: [SHA256SUMS.txt](https://github.com/M9638318/Musicfree/releases/download/v1.0.9-txt-import/SHA256SUMS.txt)
- SHA256: `f9af885263dfc87fdc47e647fbdd7f9b6f09dbe2655712445f972fae443c1ebf`

Notes: arm64-v8a release build only, signed with the bundled debug.keystore so it can be installed over earlier builds with the same signature; if Android reports a signature conflict, uninstall the old version first. For the upstream app (including HarmonyOS), use the [upstream releases page](https://github.com/maotoumao/MusicFree/releases).

## FAQ and feedback

- **Problems, ideas or help for this fork**: [open an issue in this repository](https://github.com/M9638318/Musicfree/issues) and include the app version, phone model and steps to reproduce. If available, copy the error report from **About → Error log** (you may remove personal details such as the device identifier before posting).
- **Upstream issues**: report them to the [upstream repository](https://github.com/maotoumao/MusicFree/issues); please do not ping upstream maintainers about this fork's changes.
- **Please submit external contributions through GitHub issues. Only repository collaborators can open pull requests** (upstream convention). This repository follows upstream's [CONTRIBUTING.md](./CONTRIBUTING.md); its local build steps still mention submodule init, but this fork vendors native dependencies — use the build steps below.
- Plugin problems (missing search results, a source that will not play, blocked accounts or IPs) belong to the plugin author. The app ships no built-in sources.
- Upstream general docs and community (for reference): [upstream Q&A](https://musicfree.catcat.work/qa/mobile.html), [upstream Discussions](https://github.com/maotoumao/MusicFree/discussions).

## Screenshots

**The screenshots below come from upstream and show UI samples using a demo plugin with fictional data. The app itself ships no music sources; this fork's UI is essentially the same, plus the TXT import screen.**

<div align="center">
<table>
<tr>
<td><img src="./.imgs/v1/01-home.jpg" width="240" alt="Home"></td>
<td><img src="./.imgs/v1/02-drawer.jpg" width="240" alt="Drawer"></td>
<td><img src="./.imgs/v1/03-toplist.jpg" width="240" alt="Charts"></td>
</tr>
<tr>
<td align="center">Home</td><td align="center">Drawer</td><td align="center">Charts</td>
</tr>
<tr>
<td><img src="./.imgs/v1/04-collection.jpg" width="240" alt="Chart detail"></td>
<td><img src="./.imgs/v1/05-player.jpg" width="240" alt="Now playing"></td>
<td><img src="./.imgs/v1/06-lyrics.jpg" width="240" alt="Lyrics"></td>
</tr>
<tr>
<td align="center">Chart detail</td><td align="center">Now playing</td><td align="center">Lyrics</td>
</tr>
<tr>
<td><img src="./.imgs/v1/07-search.jpg" width="240" alt="Search"></td>
<td><img src="./.imgs/v1/10-local.jpg" width="240" alt="Local music"></td>
<td><img src="./.imgs/v1/09-theme.jpg" width="240" alt="Appearance and themes"></td>
</tr>
<tr>
<td align="center">Search</td><td align="center">Local music</td><td align="center">Appearance and themes</td>
</tr>
</table>
</div>

The chart and recommended playlist grids add columns as the available width increases. In landscape or wide, short windows with around 600 dp or more of available width, playlist / album / chart details use a two-pane layout, as shown below.

<p align="center"><img src="./.imgs/v1/11-collection-landscape.jpg" width="720" alt="Chart detail in phone landscape"></p>

## Building from source

Requires Node.js 22 (≥ 22.22.1), JDK 17 and the Android SDK (see `android/build.gradle` for versions).

TagLib, utfcpp and other native sources are vendored in this repository, so `git submodule update --init --recursive` is **no longer needed**.

```bash
npm ci
npm start          # dev server (expo), keep it running
npm run android    # in another terminal
```

Checks: `npx tsc --noEmit`, `npm run lint`, `npm run depcruise`, `npx jest`.

### Building a release APK (GitHub Actions)

Run **Build Android** manually from the Actions tab with `build_type = release` and `abi = arm64-v8a` (only the repository owner can trigger it). The workflow signs the release build with the bundled `android/app/debug.keystore`, so no extra secrets are needed; the output is uploaded as an artifact — publish it to Releases for long-term hosting.

### Windows desktop

The source is in `windows-desktop/` (based on upstream MusicFreeDesktop, Electron + React + TypeScript). Requires Node.js 22, pnpm 9 and Windows 10/11 x64:

```powershell
cd windows-desktop
pnpm install --frozen-lockfile
npx tsc --noEmit -p tsconfig.json
pnpm test
pnpm run lint
$env:NODE_ENV = "production"; pnpm run package
# Installer (choose one):
makensis /INPUTCHARSET UTF8 release\build-windows.nsi          # standard NSIS wizard
# or with Inno Setup 7 installed:
& "C:\Program Files (x86)\Inno Setup 7\ISCC.exe" "/DMyAppVersion=1.0.2" "/DMyAppId=E7F1A6D2-5B3C-4F80-9A7E-2C6D4B8F1A90" .\release\build-windows.iss
```

You can also run **Build Windows Desktop** manually in the Actions tab, or push a `windows-v*` tag to build and publish a Release automatically. The Linux cross-build steps (used for the current installer) are documented in [`windows-desktop/README.md`](./windows-desktop/README.md).

## Support the project

This repository is a personal fork. If you like MusicFree itself, please support **the original author** through upstream channels (not affiliated with this fork's maintainer):

1. Star the upstream repository [maotoumao/MusicFree](https://github.com/maotoumao/MusicFree) and share it with friends;
2. Follow the upstream WeChat official account 「一只猫头猫」 or the author on Bilibili: [不想睡觉猫头猫](https://space.bilibili.com/12866223);
3. Follow the author on [Xiaohongshu](https://www.xiaohongshu.com/user/profile/5ce6085200000000050213a6).

If this fork's TXT playlist import and other additions are useful to you, a Star or an issue on [this repository](https://github.com/M9638318/Musicfree) is welcome.

## Usage terms (inherited from upstream — please comply)

This project is licensed under AGPL 3.0. In addition:

1. When packaging or redistributing, **keep a link to the source**: <https://github.com/maotoumao/MusicFree> (this fork's changes are also released under AGPL 3.0 — please keep this repository's link as well);
2. Do not use it for commercial purposes; use the code legally;
3. License changes will be announced in the upstream GitHub repository without separate notice.

> [!CAUTION]
> "MusicFree" apps on <ins>Xiaomi / Huawei / vivo app stores</ins> are not this app — **they are adware reusing its name and logo**. Paid or cracked builds on other stores or platforms are unrelated to this repository as well.

## Changelog

See [changelog.md](./changelog.md) for upstream and fork changes, and [Releases](https://github.com/M9638318/Musicfree/releases) for APKs and notes.

---

This project is for learning and reference only and is licensed under AGPL 3.0. Use it in compliance with applicable laws; commercial use is prohibited. Based on [maotoumao/MusicFree](https://github.com/maotoumao/MusicFree); original copyright belongs to the original author.

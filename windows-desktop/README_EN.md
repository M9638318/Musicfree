# MusicFree Windows Desktop (Enhanced Fork)

This directory contains the **Windows desktop source** of this fork, based on [maotoumao/MusicFreeDesktop](https://github.com/maotoumao/MusicFreeDesktop) (AGPL-3.0). It ports the features added in the Android enhanced fork to Windows.

> Unofficial personal fork, not affiliated with the original author. It bundles no music sources and no cracking features.

## Features ported from the Android fork

- **TXT playlist import with background matching**: entry buttons next to the created-playlists header in the sidebar and in the local playlist toolbar.
  - Drag & drop or choose a TXT file; detects UTF-8 / UTF-8 BOM / UTF-16 LE/BE / GBK / GB2312 / GB18030 / Big5.
  - Accepts `Title - Artist`, `Title - Artist - Album`, `Title, Artist, Album…`, pipe / slash / comma / tab / multi-space delimiters, title-only lines, numbering / bullets / headers / blank lines / duplicates and key-value blocks; line order can be switched between `Title - Artist` and `Artist - Title`.
  - Matches across plugins in the background (concurrency 2, 8s per-plugin search timeout), scores by title / artist / album / version tags, keeps up to 5 candidates; missing artist, multiple close versions or low scores go to "needs review", where a candidate can be picked manually, skipped or rematched.
  - Verifies playability via `getMediaSource` and filters preview clips; probe failures never block matching. Progress is persisted to `userData/playlist-text-import.json` and can resume after restarting the app; supports pause / resume / rematch all / save progress; finally creates a local playlist in the original TXT order.
- **Auto-switch away from preview clips**: detects preview clips from measured duration (90s / 120s / 0.6 ratio) and a 96 kbps × 60 s byte estimate, then looks for a full version in other plugins and resumes near the same position. Runs at most once per song per playback, skips local files, never overrides a manually chosen quality, and falls back to the original error path. Settings → Playback → Auto-switch preview clips (on by default).
- **Auto-translate foreign lyrics**: when a plugin provides no translation, lines are translated into Simplified Chinese and filled back line by line without touching the timeline; Chinese lyrics and instrumental tracks are skipped; existing translations are kept. Youdao / Tencent are used first, with optional Baidu Translate AppID/key and DeepL API key as fallbacks, plus a disk cache and graceful degradation. Settings → Lyrics → Lyric enhancement (on by default; the description states that original lyrics are sent to third-party translation services).
- **Auto-search lyrics across plugins when missing**: when the current plugin has no usable lyrics and no lyrics are manually linked, searches other lyric plugins in plugin order (5s per plugin, 15s total), cancels on song change and never overwrites manually linked lyrics. Settings → Lyrics → Lyric enhancement (off by default).
- **Existing audio effects are untouched**.

## Download

Installers are published in **[this repository's Releases](https://github.com/M9638318/Musicfree/releases)** (Windows release tag `windows-v1.0.2`).

- Requires Windows 10 / 11 x64.
- NSIS setup wizard: installs to `C:\Program Files\MusicFree` by default, creates Start Menu shortcuts, registers an uninstall entry in Apps & Features, optionally creates a desktop shortcut (unchecked by default), registers "Open with" entries for audio files, `.mfeffect` effect-pack association and the `musicfree://` protocol, and keeps user data (`%APPDATA%`) on uninstall.

## Build

### Option 1: GitHub Actions (recommended)

Run the **Build Windows Desktop** workflow manually in the Actions tab. It uses Windows runner, Node.js 22 and pnpm 9, runs `pnpm run package`, builds the installer with Inno Setup, and uploads it as an artifact. Pushing a `windows-v*` tag also creates a Release with the installer asset.

### Option 2: Build on Windows

Requires Node.js 22, pnpm 9 and Windows 10/11 x64. Optionally install [Inno Setup 7](https://jrsoftware.org/isdl.php) or NSIS 3.x.

```powershell
cd windows-desktop
pnpm install --frozen-lockfile
npx tsc --noEmit -p tsconfig.json
pnpm test
pnpm run lint
$env:NODE_ENV = "production"
pnpm run package
```

Then build one of the installers:

```powershell
# A. Standard NSIS wizard (requires NSIS 3.x)
makensis /INPUTCHARSET UTF8 release\build-windows.nsi
# -> out\MusicFreeSetup.exe

# B. Upstream Inno Setup custom UI (requires Inno Setup 7)
& "C:\Program Files (x86)\Inno Setup 7\ISCC.exe" `
  "/DMyAppVersion=1.0.2" `
  "/DMyAppId=E7F1A6D2-5B3C-4F80-9A7E-2C6D4B8F1A90" `
  .\release\build-windows.iss
# -> out\MusicFreeSetup.exe
```

Make sure `out\MusicFree-win32-x64\portable\` does not exist when packaging the installer; otherwise the app runs in portable mode and stores data next to the executable.

### Option 3: Cross-build on Linux (how the delivered installer was built)

```bash
cd windows-desktop
pnpm install --frozen-lockfile
NODE_ENV=production npx electron-forge package --platform=win32 --arch=x64
# requires Linux makensis (NSIS >= 3.08), with NSISDIR pointing to the NSIS shared data dir
makensis /INPUTCHARSET UTF8 release/build-windows.nsi
# -> out/MusicFreeSetup.exe
```

Inno Setup's `ISCC.exe` cannot run on Linux without Wine, so cross builds use the NSIS script; both installer scripts work on Windows.

## Known limitations

- The installer was cross-built on Linux and has not been installed/run on a real Windows machine yet.
- Tencent translation returned 503 from the build container's egress and could not be verified; Youdao EN→ZH was verified. Baidu / DeepL require your own API keys.
- Translation API keys are stored in plain text in the local app config.

## Credits & license

Based on [maotoumao/MusicFreeDesktop](https://github.com/maotoumao/MusicFreeDesktop), licensed under AGPL-3.0. Original copyright belongs to the upstream author. Keep upstream and fork attribution when redistributing; do not use commercially or promote as a cracked/paid version.
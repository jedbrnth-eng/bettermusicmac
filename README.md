<p align="center"><img src="app/lib/assets/icon.png" width="128" height="128" alt=""></p>

<h1 align="center">BetterMusicMac</h1>

<p align="center">A desktop SoundCloud player for macOS, with themes, a mini-player, a visualizer, EQ, lyrics and an ad blocker.</p>

<p align="center">
  <a href="https://github.com/jedbrnth-eng/bettermusicmac/releases/latest"><img src="https://img.shields.io/github/v/release/jedbrnth-eng/bettermusicmac?label=release" alt="Latest release"></a>
  <a href="https://github.com/jedbrnth-eng/bettermusicmac/actions/workflows/ci.yml"><img src="https://github.com/jedbrnth-eng/bettermusicmac/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/macOS-13%2B%20%C2%B7%20Apple%20silicon-000000?logo=apple&logoColor=white" alt="macOS 13 or later, Apple silicon">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue" alt="Licence: PolyForm Noncommercial 1.0.0"></a>
</p>

<p align="center">
  <a href="https://github.com/jedbrnth-eng/bettermusicmac/releases/latest">Download</a> ·
  <a href="#install">Install</a> ·
  <a href="docs/GUIDE.md">User guide</a> ·
  <a href="#build-from-source">Build</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

![BetterMusicMac with the Glass Dark theme](docs/screenshots/main-liquid-glass.png)

BetterMusicMac opens soundcloud.com in its own Mac window and builds a player around it. You sign in with your
normal SoundCloud account; there is no account with us and no analytics. It started as a fork of
[BetterSoundCloud](https://github.com/AlirezaKJ/BetterSoundCloud) and is free for noncommercial use.

> **Not affiliated with SoundCloud.** This is an independent, unofficial app. SoundCloud is a trademark of its owner.

## Features

- **Themes.** Glass Dark and Glass Light tint themselves from the cover art. Cover follows the artwork entirely;
  Graphite, TTY, Walnut, Aluminium and others are flat. Every theme has a sidebar, and switching doesn't reload
  the page.
- **Mini-player** that floats over other windows, plus menu-bar and Dock controls and the media keys.
- **Rave mode**, a full-window visualizer: **40 MilkDrop presets** and **4 looks ported from**
  [RAVE LIVE](https://github.com/jedbrnth-eng/rave-live), limited to 3 flashes a second. A separate window for OBS.
- **Audio.** 10-band EQ, loudness levelling, speed and pitch, A–B loops, resume for long mixes, chapter marks from a
  mix's tracklist, and an optional BPM and key readout.
- **Lyrics** from LRCLIB, synced when available.
- **Cleaner and ad blocker.** Hides upsells and promoted tracks, dims or skips Go+ previews, and has a mute list for
  artists and keywords.
- **Downloader** for tracks you have the right to keep, with tags and cover art. It refuses Go+ previews and never
  touches DRM.
- **Listening stats** kept on your Mac, plus optional Last.fm scrobbling and Discord status.

| Themes | Listening stats (sample data) |
|---|---|
| ![Themes in Settings](docs/screenshots/themes.png) | ![Listening stats](docs/screenshots/stats.png) |
| **Glass Light** | **Mini-player** |
| ![Glass Light theme](docs/screenshots/main-liquid-glass-light.png) | ![Mini-player](docs/screenshots/mini-player.png) |

The [user guide](docs/GUIDE.md) covers every feature and setting in detail.

## Install

You need a Mac with Apple silicon (M1 or newer) and macOS 13 or later. Intel Macs, Windows and Linux are not
supported: no build is made or tested for them.

1. **Download** `BetterMusicMac-<version>-arm64.dmg` (about 150 MB) from the
   [Releases page](https://github.com/jedbrnth-eng/bettermusicmac/releases/latest)
   (check it against the SHA-256 in the release notes), or [build it yourself](#build-from-source): three commands.
2. **Drag** BetterMusicMac onto the Applications shortcut in the window that opens.
3. **Open it, then allow it once.** BetterMusicMac is not signed with an Apple Developer ID and not notarised, so macOS
   blocks the first launch:
   - **macOS 15 and later:** macOS says it can't verify the app. Click **Done**, open **System Settings → Privacy &
     Security**, scroll down and click **Open Anyway** next to BetterMusicMac, then confirm.
   - **macOS 13 and 14:** right-click `BetterMusicMac.app` → **Open** → **Open**.
   - **Or in Terminal** (any version), which removes the download flag so there is no prompt:
     ```sh
     xattr -dr com.apple.quarantine /Applications/BetterMusicMac.app
     ```

You only do step 3 once per download. Then sign in with SoundCloud's own **Sign in** button
([details](docs/GUIDE.md#signing-in)).

The first launch needs an internet connection: BetterMusicMac downloads Google's Widevine playback component and the ad
blocker's filter lists (see [Privacy](#privacy)). If either fails, the app still opens.

## Keyboard shortcuts

Media keys work while the app is in the background. In-app shortcuts are also listed in **Settings → Shortcuts**.

<details>
<summary>All keyboard shortcuts</summary>

| Action | Shortcut |
|---|---|
| Play / Pause · Next · Previous | `Cmd+Alt+P` · `Cmd+Alt+→` · `Cmd+Alt+←` |
| Mini-player | `Cmd+Shift+M` |
| Download what's playing · Downloads panel · Download this page | `Cmd+Shift+D` · `Cmd+Alt+D` · `Cmd+Alt+↓` |
| Command palette | `Cmd+K` |
| Song showcase · Lyrics | `Cmd+Shift+S` · `Cmd+Shift+L` |
| Song showcase, while open: play / pause · previous / next · volume down / up · mute | `Space` · `←` / `→` · `-` / `+` · `M` |
| Go to a SoundCloud URL | `Cmd+L` |
| Back · Forward · Reload | `Cmd+[` · `Cmd+]` · `Cmd+R` |
| Theme 1–9 · Next theme | `Cmd+Alt+1..9` · `Cmd+Alt+T` |
| Settings · Listening stats | `Cmd+,` · `Cmd+Alt+S` |
| Developer tools for the SoundCloud view | `Cmd+Alt+I` |
| Player+ panel (speed, pitch, A–B loop) | `Cmd+Alt+O` |
| Seek back · forward 10 s | `Cmd+Alt+J` · `Cmd+Alt+L` |
| Slower · Faster · Normal speed | `Cmd+Alt+,` · `Cmd+Alt+.` · `Cmd+Alt+0` |
| Loop: set A · set B · clear | `Cmd+Alt+A` · `Cmd+Alt+B` · `Cmd+Alt+⌫` |
| Like current track · Copy track link | `Cmd+Alt+F` · `Cmd+Shift+C` |
| Rave mode (visualizer) | `Cmd+Shift+V`; inside: `]` / `[` preset, `A` auto-advance, `K` like this preset, `Esc` exit |

</details>

## Build from source

You need a Mac, [Node.js](https://nodejs.org) 22.12 or newer (it includes `npm`; the Electron package refuses
older versions), git and an internet connection.

```sh
git clone https://github.com/jedbrnth-eng/bettermusicmac.git
cd bettermusicmac
npm ci          # installs everything, including the Electron runtime (~100 MB download)
npm test        # optional: runs the unit tests (about 5 seconds, no window opens)
npm start       # opens BetterMusicMac
```

To make an app you can put in **Applications**:

```sh
npm run package   # creates dist/BetterMusicMac-darwin-arm64/BetterMusicMac.app
npm run dmg       # the same, plus dist/BetterMusicMac-<version>-arm64.dmg
```

What to expect:

- `npm ci` prints npm warnings about `electron_mirror` in `.npmrc`, deprecated packages and audit findings in
  build tools. They don't stop the install. See [Known limits](#known-limits) for the audit numbers.
- The app is built for the Mac you build on (Apple silicon → `arm64`). It is ad-hoc signed by the build
  (`scripts/adhoc-sign.js`), which is not an Apple Developer ID signature: an app you built yourself opens without a
  prompt, a copy someone else downloads gets the first-launch prompt described under [Install](#install).
- Every build is a different program to the macOS Keychain. If a BetterMusicMac you used before saved its cookie key there
  ("Tunely Safe Storage"), a new build waits at launch, with no window, until you answer the keychain prompt.
  Choose **Always Allow**.
- `npm start` and the built app use your real profile folder (`~/Library/Application Support/Tunely`; the folder
  keeps the app's pre-release name so existing installs stay signed in). To try a
  build without touching it or the keychain:
  `npm start -- -- --user-data-dir=/tmp/bmm-test --use-mock-keychain`.

Notes for developers:

- BetterMusicMac uses the [castlabs](https://github.com/castlabs/electron-releases) build of Electron, which can install
  Google's Widevine module for SoundCloud's protected streams. `.npmrc` points npm at it. If the Electron download
  was skipped, run `node node_modules/electron/install.js`.
- `npm run test:e2e` launches the real app with a throwaway profile (a window opens for a few seconds per test).
- `npm run icons` regenerates the icons (needs Python + Pillow). `node scripts/vendor-rave.js` rebuilds the bundled
  visualizer file.
- Development only: a git-ignored `cookies.json` next to `main.js` is loaded into the session when you run
  `npm start`. A packaged app never reads it, and the build leaves it out.
- More in [CONTRIBUTING.md](CONTRIBUTING.md).

## Privacy

BetterMusicMac has no server, no account and no analytics, and it never checks for updates. This list comes from reading
every network call in the code (file named for each); it is not a packet capture.

| Goes to | What | When | Code |
|---|---|---|---|
| **SoundCloud** (soundcloud.com, sndcdn.com, its streaming host) | Everything the website itself sends, as in a browser. The downloader also asks SoundCloud's API for the track you chose. | Always: it is the app's content | `main.js`, `src/main/downloader.js` |
| **LRCLIB** (lrclib.net) | The **artist and title** of the playing track (up to four spellings of them, so at most four requests per track) and its **length** in seconds, when known | Only while the lyrics view is open (default). Never with lyrics off. On every track change only if you turn off *Look up lyrics only while the lyrics view is open* | `core/lyrics.js`, `app/lib/js/lyrics.js`, `src/main/lyrics.js` |
| **GitHub** (raw.githubusercontent.com) | A plain download of the ad blocker's filter lists and helper scripts. They are fixed versions (one commit of Ghostery's repository), and each file is used only if it matches the hash stored in the app | Every launch | `src/main/blocker.js`, `core/blocker-pins.json` |
| **Google** (Chrome component servers) | A download of the Widevine playback component, then update checks for it | First launch, then at launch | `main.js` (`components.whenReady()`), castlabs Electron |
| **Last.fm** (ws.audioscrobbler.com) | Your scrobbles: artist, title, time, signed with your own API key | Only after you set up Last.fm | `src/main/lastfm.js` |
| **Discord** (the Discord app on this Mac) | Track title, artist, cover image address, track link and position | Only while **Discord RPC** is on (off by default) | `src/main/discord.js`, `core/discord-activity.js` |
| **Your browser** | Links you click that leave SoundCloud (Last.fm approval, the RAVE LIVE download page, GitHub) | When you click them | `main.js`, `core/urls.js` |

Things that stay on this Mac: listening stats, resume positions, download history, the BPM cache, EQ and theme
settings, your mute list, and your SoundCloud cookies (encrypted with a key in the macOS Keychain). Crowd Pulse,
Mix chapters, the Cleaner and the BPM and key display only read what the SoundCloud page already loaded or the
audio already playing; they make no requests of their own.

To send nothing to LRCLIB at all, turn lyrics off in **Preferences → Lyrics**.

How the app is sandboxed, and the tests behind each claim: [docs/GUIDE.md](docs/GUIDE.md#how-the-app-is-locked-down).
Found a security problem? See [SECURITY.md](SECURITY.md).

## Known limits

- **Not signed by Apple, not notarised.** Every downloaded copy needs the one-time step under [Install](#install).
- **Updating asks for your Mac password once.** Without a Developer ID, macOS treats each new version as a
  different app, so after an update it asks whether BetterMusicMac may read "Tunely Safe Storage" in your keychain (the key
  that encrypts your SoundCloud cookies). Choose **Always Allow**. BetterMusicMac shows no window until you answer.
- **Apple silicon only.** No Intel, Windows or Linux build is made or tested. `forge.config.js` still carries
  Windows installer settings inherited from BetterSoundCloud; nobody has run them for BetterMusicMac.
- **Protected (DRM) tracks may not play.** SoundCloud serves some tracks through Widevine. Widevine checks a
  signature on the app ("VMP") that only castlabs' signing service can issue for production, and this build doesn't
  have one, so those tracks can fail where they play in Chrome. Everything else plays normally.
  [castlabs: VMP](https://github.com/castlabs/electron-releases/wiki/VMP).
- **Electron 45 (castlabs build)** was on castlabs' supported list (43 to 45) in November 2026. BetterMusicMac does not
  update itself, so Chromium security fixes reach you only with a new BetterMusicMac release.
- **Discord** shows the app as "BetterMusicMac" and uses the Discord application ID inherited from BetterSoundCloud.
  To use your own, create an application at discord.com/developers and change `CLIENT_ID` in `src/main/discord.js`.
- **Last.fm** needs your own API key and secret. The full live flow hasn't been tested against a real Last.fm
  account. The track name scrobbled is read from the SoundCloud page, so a malicious page could scrobble fake
  tracks, but it can't read your credentials.
- **Layout-dependent features** (mini-player, stats, Cleaner, Crowd Pulse, chapters, download buttons) read
  SoundCloud's page, and most were measured signed out. If SoundCloud changes its pages they do less, not harm.
- **The Darkcloud community theme** predates SoundCloud's 2025 redesign and may look off.
- **Build tools have open advisories.** `npm audit --omit=dev` (everything that ships in the app) reports 0 and CI
  checks it on every pull request. The remaining advisories are in Electron Forge 7 and its installers, which only
  run on the machine that builds the app; the fix is the Forge 8 upgrade.
- The SoundCloud view uses Electron's default on-disk session, shared with the ad blocker, so logins persist; it
  is not a separate partition. The shell's CSP still allows inline *styles* (the code editor needs them).

## Credits

BetterMusicMac exists because of other people's work. Thank you to all of them.

**Where it comes from**

- **[BetterSoundCloud](https://github.com/AlirezaKJ/BetterSoundCloud)** by **Alireza Karimi Jafari**
  ([AlirezaKJ](https://github.com/AlirezaKJ)). BetterMusicMac is a fork of BetterSoundCloud 0.7.1 (MIT licence). The app
  shell, the plugin and theme system and the idea itself are his. His copyright and licence notice are kept in full
  in [NOTICE](NOTICE).
- **BetterSoundCloud's contributors** up to the fork point, as named in its git history: ULTRAVAGUE, demenik,
  Hadi Chokr, zwroee, wasd, Mustafa, Mateus Rosolem, Ludo and Alex.

**What it is built with**

| Part of BetterMusicMac | Built with | Licence |
|---|---|---|
| The app window and playback | [Electron for Content Security](https://github.com/castlabs/electron-releases), the castlabs build of [Electron](https://www.electronjs.org) (which contains Chromium and Node.js) | MIT; Chromium and its parts: BSD-3-Clause and others |
| Ad and tracker blocker | [Ghostery adblocker](https://github.com/ghostery/adblocker) (`@ghostery/adblocker-electron` and its helper packages) and Ghostery's filter lists | MPL-2.0 |
| Rave mode | [Butterchurn](https://github.com/jberg/butterchurn) and [butterchurn-presets](https://github.com/jberg/butterchurn-presets) by Jordan Berg; the presets are MilkDrop presets by the authors named in each preset's title | MIT |
| Rave mode looks | four looks ported from [RAVE LIVE](https://github.com/jedbrnth-eng/rave-live) by its author | PolyForm-Noncommercial-1.0.0 |
| Liquid Glass themes | glass recipe adapted from [Glisse](https://github.com/0kzh/glisse) by Kelvin Zhang | MIT |
| Darkcloud theme | [MateusRosolem](https://github.com/MateusRosolem) | MIT |
| Custom CSS / JS editor | [Ace](https://ace.c9.io) (`ace-builds`) | BSD-3-Clause |
| Discord "now playing" | [@xhayper/discord-rpc](https://github.com/xhayper/discord-rpc) and the discord.js packages it uses | ISC; Apache-2.0 |
| Network requests | [cross-fetch](https://github.com/lquixada/cross-fetch), node-fetch | MIT |
| Icons in the settings window | Google's [Material Symbols](https://github.com/google/material-design-icons) | Apache-2.0 |

Every package that ships, with its version, licence and source address:
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

**Services it uses** (not part of BetterMusicMac; each has its own terms)

- [LRCLIB](https://lrclib.net) for lyrics, a free community lyrics database.
- [Last.fm](https://www.last.fm/api) for scrobbling, with your own API key.
- [Discord](https://discord.com) Rich Presence, for the optional "now playing" status.
- SoundCloud itself, whose website BetterMusicMac displays. BetterMusicMac contains no SoundCloud code.

**Contributors**

BetterMusicMac is written by Jed Brown. Contributors are listed here as pull requests are merged; see
[CONTRIBUTING.md](CONTRIBUTING.md) to become one.

BetterMusicMac is not affiliated with, endorsed by, or sponsored by SoundCloud or by the BetterSoundCloud author.

---

## Licence

BetterMusicMac is licensed under the **PolyForm Noncommercial License 1.0.0** (`PolyForm-Noncommercial-1.0.0`). Full text
in [LICENSE](LICENSE).

Required Notice: Copyright (c) 2026 Jed Brown (https://github.com/jedbrnth-eng)

In plain words:

- You are free to use, modify and share BetterMusicMac for any noncommercial purpose, at no cost. Personal use, hobby
  projects, study, research, and use by charities, schools and public bodies all count.
- Selling BetterMusicMac, or using it or its code commercially, is not allowed without the author's permission. To ask,
  open an issue.
- If you share it, pass on the licence (or its link) and the "Required Notice" line above.
- Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
- There is no warranty.

This makes BetterMusicMac source-available, not open source in the strict sense of the word: the code is public and you
may change it, but the licence limits commercial use. The list above is a summary; [LICENSE](LICENSE) is what
counts.

The parts that come from BetterSoundCloud are Copyright (c) 2023 Alireza Karimi Jafari and were released under the
MIT licence; that notice is kept in [NOTICE](NOTICE). Other people's work that ships with BetterMusicMac stays under its
own licence: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The Widevine playback component that the app
downloads from Google is Google's own proprietary software and is not part of BetterMusicMac or covered by this licence.

The name "BetterMusicMac" and its icon are not covered by the code licence: see [TRADEMARKS.md](TRADEMARKS.md).

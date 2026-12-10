# Third-party notices

BetterMusicMac as a whole is licensed under the PolyForm Noncommercial License 1.0.0 (`PolyForm-Noncommercial-1.0.0`, text
in [LICENSE](LICENSE), copyright and upstream notices in [NOTICE](NOTICE)). It is built on, and ships with, other
people's work. This file lists what a BetterMusicMac build contains, who made it, under which licence, and where its
source is. Each of these works stays under its own licence: BetterMusicMac's noncommercial terms cover BetterMusicMac's own code
and do not add limits to other people's work.

How this list was made (14 Nov 2026): versions come from `package-lock.json`; each licence was read from the
installed package's own `package.json` and licence file, not from memory. `npm test` re-checks the npm table
against the installed packages. Where something could not be confirmed, this file says so instead of guessing.

## The project BetterMusicMac is forked from

| Work | Author | Licence |
|---|---|---|
| [BetterSoundCloud](https://github.com/AlirezaKJ/BetterSoundCloud) 0.7.1 | Alireza Karimi Jafari and contributors | MIT, Copyright (c) 2023 Alireza Karimi Jafari. The full notice is kept in [NOTICE](NOTICE). The MIT licence allows its code to be included in a work offered under other terms, as long as that notice stays with it. |

People with commits in BetterSoundCloud up to the fork point (names as they appear in its git history): AlirezaKJ
(Alireza Karimi Jafari), ULTRAVAGUE, demenik, Hadi Chokr, zwroee, wasd, Mustafa, Mateus Rosolem, Ludo, Alex.

Ideas and code ported from later BetterSoundCloud releases (same MIT notice, read at upstream commit
`cc4f0296ca137faf4e7f0822c9f85587008c3a59`, 7 Dec 2026):

| What | Upstream file | Here |
|---|---|---|
| LRC reading: `[offset:]`, control characters out, leading stamps only, empty stamps as instrumental breaks | `src/shared/lyrics.ts` (`parseLrc`) | `core/lrc.js` |
| Several candidate names per lookup, LRCLIB record checking, choosing a record by the track's length (timed within 5 s, untimed within 30 s), timing for another edit shown as plain text | `src/shared/lyrics.ts` (`lyricsQueries`, `bestMatch`, `lyricsFromRecord` and the function that checks each LRCLIB record), `src/main/lyrics.ts` (`lookUpLyrics`) | `core/lyrics.js`, `src/main/lyrics.js` |
| A timer aimed at the next lyric line's start | `src/shared/lyric-clock.ts` | `app/lib/js/lyrics.js` |
| The track's length while SoundCloud's clock shows the time left (#132) | commit `cc4f029`, `src/shared/now-playing.ts` (`trackLength`) | `core/bus.js`, `core/time.js`, `plugins/player-plus.js` |

Ported later from BetterSoundCloud 0.9.x (MIT, same notice), with credit in each file:
- The sign-out loop fix (`core/sign-out-loop.js`, `src/main/sign-out-loop.js`): from its `src/shared/sign-out-loop.ts`
  and `src/main/sign-out-loop.ts`, commits `3f3d6f2` and `e01d65a` (PR #129 by Jeter361, follow-up by AlirezaKJ).
- The song showcase controls (`core/showcase-controls.js`, `app/lib/js/showcase-controls.js`): the idea and key map of
  its `src/renderer/showcase/Showcase.svelte`, commit `0d0bc32` (PR #131 by Jeter361); the code is new. Their icons
  are Google's Material Icons paths (Apache-2.0, listed below).
- Liked Rave presets (`plugins/rave.js`, the `K` key and Settings → Rave plays): the idea of its liked MilkDrop presets,
  commit `74c144b` (PR #131 by Jeter361); the code is new.

## Themes

| Theme | Author | Source | Licence |
|---|---|---|---|
| Night, BetterMusicMac OLED, Dusk, Liquid Glass, Liquid Glass Light, Walnut, Aluminium | BetterMusicMac | this repository | PolyForm-Noncommercial-1.0.0 |
| The glass recipe used by the Liquid Glass themes, the shell and the mini-player (tint, blur and saturation values, the lit rim, the soft shadow) | adapted from [Glisse](https://github.com/0kzh/glisse) by Kelvin Zhang, ported to plain CSS | https://github.com/0kzh/glisse | MIT, Copyright (c) 2026 Kelvin Zhang. Full notice below. |
| Darkcloud | MateusRosolem | https://github.com/MateusRosolem | MIT. Contributed to BetterSoundCloud (MIT) by its author; the theme file itself carries no notice. Its 31 icons are bundled inside `themes/darkCloud.css` as `data:` URIs, so the theme loads nothing from the network: they are the PNG files from `lib/assets/` and `lib/assets/darkcloud/` of https://github.com/AlirezaKJ/BetterSoundCloud at commit `a2f1126c7cc58a84e089e977507fdbac32c6404b` (the last commit of its `before0.6` branch, which the theme used to load them from), unchanged, MIT. |
| SCI (the base style sheet) | BetterSoundCloud | https://github.com/AlirezaKJ/BetterSoundCloud | MIT |

Vanilla is SoundCloud's own look: BetterMusicMac adds no style sheet for it.

Glisse's notice, as its licence requires:

```
MIT License

Copyright (c) 2026 Kelvin Zhang

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Earlier versions carried four more themes inherited from BetterSoundCloud (Glassmorphism, Nocturnal, Postmorphic,
Hover). They were removed because their authors had not stated any licence, so there was no permission to ship them.

## Visualizer (Rave mode)

| Work | Author | Licence | Where |
|---|---|---|---|
| [Butterchurn](https://github.com/jberg/butterchurn) 2.6.7 | Jordan Berg | MIT, Copyright (c) 2013-2018 Jordan Berg | bundled in `plugins/rave-vendor.js`, notice at the top of the file |
| [butterchurn-presets](https://github.com/jberg/butterchurn-presets) 2.4.7 | Jordan Berg; the presets are MilkDrop presets by the authors named in each preset's title | MIT, Copyright (c) 2013-2018 Jordan Berg, for the package. The individual preset authors' own terms are not documented in the package. | bundled in `plugins/rave-vendor.js`; the list is `core/rave-presets.js` |
| Code inside the Butterchurn bundle: [@babel/runtime](https://github.com/babel/babel), [ecma-proposal-math-extensions](https://github.com/tc39/proposal-math-extensions) | their authors | MIT (as declared by the packages) | inside `plugins/rave-vendor.js` |
| Four looks from [RAVE LIVE](https://github.com/jedbrnth-eng/rave-live) (Northern Lights, Silk, Ink Nebula, Galaxy) | Jed Brown | PolyForm-Noncommercial-1.0.0 for this port. RAVE LIVE itself is published under GPL-3.0; its sole author is also BetterMusicMac's author and offers the port under BetterMusicMac's licence. | `plugins/rave-looks.js` |

## Runtime

| Work | Author | Licence | Notes |
|---|---|---|---|
| [Electron for Content Security](https://github.com/castlabs/electron-releases) 45.5.0+wvcus | castLabs GmbH; Electron contributors; GitHub Inc. | MIT (the package's `LICENSE`: Copyright (c) 2017-2025 castLabs GmbH; the binary's `LICENSE`: Copyright (c) Electron contributors, Copyright (c) 2013-2020 GitHub Inc.) | The castlabs build of Electron, shipped as a prebuilt binary. Both licence files and Chromium's `LICENSES.chromium.html` are placed next to the app by the build. castlabs' public repository holds the releases and documentation; the source of their changes to Electron was not found there. |
| Chromium, Node.js, FFmpeg and their components | The Chromium Authors and others | BSD-3-Clause, MIT, LGPL-2.1-or-later and others | Listed in full in `LICENSES.chromium.html`, inside the Electron binary. |
| Widevine Content Decryption Module | Google | Proprietary | **Not included in BetterMusicMac** (no Widevine file is in the package or in the built app). The app asks Electron to download it from Google's servers at first launch. castlabs explains why it should not be bundled in its [FAQ](https://github.com/castlabs/electron-releases/wiki/FAQ). It is Google's proprietary software and is not covered by BetterMusicMac's licence. |

BetterMusicMac's own code runs on this Electron binary. Electron and the castlabs package are MIT-licensed, which allows
shipping the binary with an app under other terms. The Widevine module is Google's proprietary software: it is
downloaded from Google at runtime and is not bundled. The source of whatever castlabs changed in its build was
not found; an earlier worry about that applied only to a copyleft licence for the app and no longer applies.
BetterMusicMac works without Widevine for everything except DRM-protected tracks.

FFmpeg inside the Electron binary is under LGPL-2.1-or-later. It ships as its own library file inside Electron,
unchanged, as it does in every Electron app, including ones under closed terms. Whether this app's terms meet
every condition that FFmpeg's licence (section 6) puts on the app that uses the library was read only in
outline; see "Redistribution, in short" below.

## npm packages installed for the app

These are all the non-development packages in `package-lock.json`. The first five named in `package.json`
(`@ghostery/adblocker-electron`, `@xhayper/discord-rpc`, `ace-builds`, `cross-fetch`,
`electron-squirrel-startup`) are the direct dependencies; the rest are what those bring in. `electron` and the
packages only it needs (`@electron/get`, `@electron-internal/extract-zip`, `env-paths`, `graceful-fs`, `progress`,
`semver`, `sumchecker`, `debug` 4, `ms` 2.1, `@types/node`, `undici` 7, `undici-types`) are the installer for the
runtime above; they are listed because npm counts them as non-development packages.

| Package | Version | Licence | May be redistributed with this app | Source |
|---|---|---|---|---|
| @discordjs/collection | 2.1.1 | Apache-2.0 | yes (keep its licence file) | https://github.com/discordjs/discord.js |
| @discordjs/rest | 2.6.3 | Apache-2.0 | yes (keep its licence file) | https://github.com/discordjs/discord.js |
| @discordjs/util | 1.2.0 | Apache-2.0 | yes (keep its licence file) | https://github.com/discordjs/discord.js |
| @electron-internal/extract-zip | 1.0.7 | MIT | yes | https://github.com/electron/extract-zip |
| @electron/get | 5.0.0 | MIT | yes | https://github.com/electron/get |
| @ghostery/adblocker | 2.20.3 | MPL-2.0 | yes (stays MPL-2.0; keep its notice and source link) | https://github.com/ghostery/adblocker |
| @ghostery/adblocker-content | 2.20.3 | MPL-2.0 | yes (stays MPL-2.0; keep its notice and source link) | https://github.com/ghostery/adblocker |
| @ghostery/adblocker-electron | 2.20.3 | MPL-2.0 | yes (stays MPL-2.0; keep its notice and source link) | https://github.com/ghostery/adblocker |
| @ghostery/adblocker-electron-preload | 2.20.3 | MPL-2.0 | yes (stays MPL-2.0; keep its notice and source link) | https://github.com/ghostery/adblocker |
| @ghostery/adblocker-extended-selectors | 2.20.3 | MPL-2.0 | yes (stays MPL-2.0; keep its notice and source link) | https://github.com/ghostery/adblocker |
| @ghostery/url-parser | 1.3.1 | MPL-2.0 | yes (stays MPL-2.0; keep its notice and source link) | https://github.com/ghostery/url-parser |
| @remusao/guess-url-type | 2.1.0 | MPL-2.0 | yes (stays MPL-2.0; keep its notice and source link) | https://github.com/remusao/mono |
| @remusao/small | 2.1.0 | MPL-2.0 | yes (stays MPL-2.0; keep its notice and source link) | https://github.com/remusao/mono |
| @remusao/smaz | 2.2.0 | MPL-2.0 | yes (stays MPL-2.0; keep its notice and source link) | https://github.com/remusao/mono |
| @remusao/smaz-compress | 2.2.0 | MPL-2.0 | yes (stays MPL-2.0; keep its notice and source link) | https://github.com/remusao/mono |
| @remusao/smaz-decompress | 2.2.0 | MPL-2.0 | yes (stays MPL-2.0; keep its notice and source link) | https://github.com/remusao/mono |
| @remusao/trie | 2.1.0 | MPL-2.0 | yes (stays MPL-2.0; keep its notice and source link) | https://github.com/remusao/mono |
| @sapphire/async-queue | 1.5.5 | MIT | yes | https://github.com/sapphiredev/utilities |
| @sapphire/snowflake | 3.5.5 | MIT | yes | https://github.com/sapphiredev/utilities |
| @types/node | 24.12.2 | MIT | yes | https://github.com/DefinitelyTyped/DefinitelyTyped |
| @vladfrangu/async_event_emitter | 2.4.7 | MIT | yes | https://github.com/vladfrangu/async_event_emitter |
| @xhayper/discord-rpc | 1.5.1 | ISC | yes | https://github.com/xhayper/discord-rpc |
| ace-builds | 1.45.2 | BSD-3-Clause | yes | https://github.com/ajaxorg/ace-builds |
| cross-fetch | 4.1.0 | MIT | yes | https://github.com/lquixada/cross-fetch |
| debug | 4.3.4, 2.6.9 | MIT | yes | https://github.com/debug-js/debug |
| discord-api-types | 0.38.57 | MIT | yes | https://github.com/discordjs/discord-api-types |
| electron | 45.5.0+wvcus | MIT | yes (MIT package; see "Runtime" above for what is inside the binary) | https://github.com/castlabs/electron-releases |
| electron-squirrel-startup | 1.0.1 | Apache-2.0 | yes (keep its licence file) | https://github.com/mongodb-js/electron-squirrel-startup |
| encoding | 0.1.13 | MIT | yes | https://github.com/andris9/encoding |
| env-paths | 3.0.0 | MIT | yes | https://github.com/sindresorhus/env-paths |
| graceful-fs | 4.2.11 | ISC | yes | https://github.com/isaacs/node-graceful-fs |
| iconv-lite | 0.6.3 | MIT | yes | https://github.com/ashtuchkin/iconv-lite |
| magic-bytes.js | 1.13.1 | MIT | yes | https://github.com/LarsKoelpin/magic-bytes |
| ms | 2.0.0, 2.1.2 | MIT | yes | https://github.com/zeit/ms |
| node-fetch | 2.7.0 | MIT | yes | https://github.com/bitinn/node-fetch |
| progress | 2.0.3 | MIT | yes | https://github.com/visionmedia/node-progress |
| safer-buffer | 2.1.2 | MIT | yes | https://github.com/ChALkeR/safer-buffer |
| semver | 7.7.4 | ISC | yes | https://github.com/npm/node-semver |
| sumchecker | 3.0.1 | Apache-2.0 | yes (keep its licence file) | https://github.com/malept/sumchecker |
| tldts-core | 7.4.20 | MIT | yes | https://github.com/remusao/tldts |
| tldts-experimental | 7.4.19 | MIT | yes | https://github.com/remusao/tldts |
| tr46 | 0.0.3 | MIT | yes | https://github.com/Sebmaster/tr46.js |
| tslib | 2.8.1 | 0BSD | yes | https://github.com/Microsoft/tslib |
| undici | 7.30.1, 6.29.1 | MIT | yes | https://github.com/nodejs/undici |
| undici-types | 7.16.0 | MIT | yes | https://github.com/nodejs/undici |
| webidl-conversions | 3.0.1 | BSD-2-Clause | yes | https://github.com/jsdom/webidl-conversions |
| whatwg-url | 5.0.0 | MIT | yes | https://github.com/jsdom/whatwg-url |

Notes:

- How the column was filled in (a plain reading of each licence, not legal advice): **MIT, ISC, BSD-2-Clause,
  BSD-3-Clause and 0BSD** allow redistribution inside a work under other terms as long as their copyright and
  permission notices stay; they do. **Apache-2.0** allows the same and asks that its licence text, and a `NOTICE`
  file if the package has one, travel with it; the five Apache-2.0 packages here have a `LICENSE` file and no
  `NOTICE` file.
- **MPL-2.0** (the Ghostery ad blocker and its helpers) is a file-level copyleft licence. Those files stay under
  MPL-2.0 inside BetterMusicMac: BetterMusicMac's noncommercial limit does not apply to them, and anyone may use, change and share
  those files under the MPL. The packages are used unmodified and their source is at the links above, which is
  what MPL 2.0 sections 3.1 and 3.2 ask for.
- No package in this table, and no row anywhere in this file, has a licence that forbids being shipped next to
  noncommercially licensed code. Checked on 14 Nov 2026 by reading the `license` field of every installed
  non-development package named in `package-lock.json` (54 package folders: 31 MIT, 12 MPL-2.0, 5 Apache-2.0,
  3 ISC, and one each of BSD-3-Clause, BSD-2-Clause and 0BSD). None of them is GPL, LGPL or AGPL.
- Each package's own licence file ships inside the app under `node_modules/<package>/`. Three packages declare
  MIT in `package.json` but include no licence file in their npm tarball: `@sapphire/async-queue` and
  `@sapphire/snowflake` (Copyright (c) 2020 The Sapphire Community and its contributors) and `tr46` (Copyright (c)
  Sebastian Mayr). Their copyright lines are from their repositories.
- Build tools (Electron Forge and what it installs, about 530 packages) are used only to build the app and are
  not shipped. Their declared licences are MIT, ISC, Apache-2.0, BSD-2-Clause, BSD-3-Clause, MIT OR CC0-1.0,
  BlueOak-1.0.0, CC0-1.0, CC-BY-4.0 (`caniuse-lite`, data) and CC-BY-3.0 (`spdx-exceptions`, data).
  None of them is GPL, LGPL or AGPL.

## Icons

| Work | Author | Licence | Where |
|---|---|---|---|
| Material Symbols / Material Icons (the `*_24dp_*.svg` files) | Google | Apache-2.0 ([source](https://github.com/google/material-design-icons)). Identified by their file names; the files carry no notice of their own. Inherited from BetterSoundCloud. | `app/lib/assets/inapp/` |
| BetterMusicMac app icon and tray icons | BetterMusicMac (drawn by `scripts/make-icon.py`) | The drawing code is PolyForm-Noncommercial-1.0.0. The name and icon as a brand are not licensed: see [TRADEMARKS.md](TRADEMARKS.md). | `app/lib/assets/` |

BetterMusicMac ships no fonts and no audio files.

## Redistribution, in short

May each thing be passed on together with this app? A plain reading by the maintainer, not legal advice.

| What | May be redistributed with this app | Why |
|---|---|---|
| BetterSoundCloud code | yes | MIT; its notice is kept in [NOTICE](NOTICE) |
| Glisse recipe, Darkcloud theme, SCI style sheet | yes | MIT; Glisse's notice is above. Darkcloud carries no notice of its own and is taken as part of BetterSoundCloud. |
| Butterchurn, butterchurn-presets (the packages) | yes | MIT; notice at the top of `plugins/rave-vendor.js` |
| The individual MilkDrop presets inside butterchurn-presets | unclear | Their authors' own terms are not documented in the package. Unchanged from before this licence. |
| RAVE LIVE looks | yes | Same author as BetterMusicMac |
| castlabs Electron, Chromium, Node.js | yes | MIT, BSD-3-Clause and similar; licence files ship next to the app |
| FFmpeg inside Electron | unclear | LGPL-2.1-or-later. Shipped unchanged as a separate library, the usual way for Electron apps. Not checked clause by clause against this app's terms. |
| Widevine module | no, and it is not | Google proprietary; downloaded from Google at runtime, never bundled |
| npm packages | yes | See the table above |
| Material icons | yes | Apache-2.0 |

## Services BetterMusicMac talks to

Not bundled code, listed for credit: [LRCLIB](https://lrclib.net) (lyrics), [Last.fm](https://www.last.fm/api)
(scrobbling, with your own API key), [Discord](https://discord.com) Rich Presence, and Ghostery's filter lists.
Each has its own terms of use.

## SoundCloud

BetterMusicMac is not affiliated with, endorsed by, or sponsored by SoundCloud. SoundCloud is a trademark of its owner.
BetterMusicMac contains no SoundCloud code: it displays the soundcloud.com website.

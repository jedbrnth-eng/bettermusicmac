<p align="center"><img src="app/lib/assets/icon.png" width="128" height="128" alt="BetterMusicMac icon"></p>

<h1 align="center">BetterMusicMac</h1>

<p align="center">
  <b>An enhanced SoundCloud player for Mac: SoundCloud in its own window, with the things the website doesn't have.</b><br>
  Dark themes, a floating mini-player, a visualizer, EQ, speed and A–B loops, a cleaner feed, private listening stats, lyrics and an ad blocker. Free for noncommercial use, source available, no account with us, no analytics.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/macOS-13%2B%20%C2%B7%20Apple%20silicon-000000?logo=apple&logoColor=white" alt="macOS 13 or later, Apple silicon">
  <img src="https://img.shields.io/badge/Electron-45%20(castlabs)-47848F?logo=electron&logoColor=white" alt="Electron 45, castlabs build">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue" alt="Licence: PolyForm Noncommercial 1.0.0"></a>
</p>

<p align="center">
  <a href="https://github.com/jedbrnth-eng/enhanced-soundcloud-mac/releases/latest"><b>⬇ Download for Mac (Apple silicon)</b></a>
</p>

<p align="center">
  <a href="#highlights">Highlights</a> ·
  <a href="#install">Install</a> ·
  <a href="#what-you-get">Features</a> ·
  <a href="#signing-in">Signing in</a> ·
  <a href="#privacy-what-leaves-your-mac">Privacy</a> ·
  <a href="#known-limits">Known limits</a> ·
  <a href="#build-from-source">Build</a> ·
  <a href="#credits">Credits</a> ·
  <a href="#licence">Licence</a>
</p>

![The main window with the Glass Dark theme](docs/screenshots/main-liquid-glass.png)

> **Not affiliated with SoundCloud.** BetterMusicMac is an independent, unofficial app. It shows the normal soundcloud.com
> website in its own window and adds features around it. SoundCloud is a trademark of its owner. BetterMusicMac is also not
> affiliated with or endorsed by the BetterSoundCloud author. See [Credits](#credits).

> **Status: early release.** One person builds and uses this on one Mac. It reads SoundCloud's page layout, which
> SoundCloud can change at any time, so features can break without warning. Issues and pull requests are welcome:
> see [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Highlights

| Glass Light, playing | Listening stats (sample data) |
|---|---|
| ![Glass Light theme](docs/screenshots/main-liquid-glass-light.png) | ![Listening stats with sample data](docs/screenshots/stats.png) |
| **Themes** that switch instantly, like Liquid Glass, which tints itself from the cover art | **Listening stats** that never leave your Mac |

- 🎨 **Themes and a sidebar**: Glass, Graphite, TTY, Walnut, Cover and more, picked with `Cmd+Alt+1..9`.
- 🪟 **Mini-player** that floats over other windows, plus tray, Dock menu and media keys.
- 🌀 **Rave mode**: a full-window MilkDrop visualizer, flash-limited, with an OBS window.
- 🎛️ **Audio FX and Player+**: 10-band EQ, speed and pitch, A–B loops, resume for long mixes, mix chapters.
- 🎤 **Lyrics** (synced when available) and a big "now playing" showcase.
- 🧹 **Cleaner and ad blocker**: no upsells, no promoted tracks, your own mute list.
- ⬇️ **Downloader** for tracks you have the right to keep, with proper tags.
- 🔒 **Locked down**: sandboxed pages, strict CSP, no analytics, no update pings. See [Privacy](#privacy-what-leaves-your-mac).

---

## Install

You need a Mac with Apple silicon (M1 or newer) and macOS 13 or later. Intel Macs, Windows and Linux are not
supported: no build is made or tested for them.

1. **Download** `BetterMusicMac-<version>-arm64.dmg` (about 150 MB) from the
   [Releases page](https://github.com/jedbrnth-eng/enhanced-soundcloud-mac/releases/latest)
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
([details](#signing-in)).

The first launch needs an internet connection: BetterMusicMac downloads Google's Widevine playback component and the ad
blocker's filter lists (see [Privacy](#privacy-what-leaves-your-mac)). If either fails, the app still opens.

---

## What you get

### Themes

Themes switch without reloading the page:

| Theme | By |
|---|---|
| Vanilla (SoundCloud's own look) | SoundCloud |
| **Cover** (adaptive, light and dark): the whole room follows the playing cover, not just the accent; follows macOS appearance | BetterMusicMac |
| **Glass Dark**, **Glass Light** (Liquid Glass, the default: translucent chrome over the playing track's cover art; a new install follows your system's light / dark setting) | BetterMusicMac; the glass recipe is adapted from [Glisse](https://github.com/0kzh/glisse) |
| **Graphite**, **Graphite OLED** (pure black): flat and quiet, no glass, hairlines, one accent | BetterMusicMac |
| **TTY** (phosphor green), **TTY Amber**: a text-mode look in one monospace face, square corners, `[lyrics]` chips, an optional scanline texture | BetterMusicMac |
| **Night**, **Dusk** | BetterMusicMac |
| **Walnut** (dark), **Aluminium** (light) | BetterMusicMac |
| Darkcloud | community theme by MateusRosolem, inherited from BetterSoundCloud (see [Credits](#credits)) |

**Cover** derives the page, surface steps, text, lines, accent, hero and waveform from the playing artwork.
It reuses the same local cover reader as glass, caches up to 50 cover analyses, and cross-fades over 600 ms
after a 250 ms skip debounce. Reduce Motion switches without a fade. Missing, unreadable or transparent artwork
uses a neutral fallback; greyscale artwork stays neutral without being treated as a failure. The accent never becomes
violet or saturated orange; backgrounds may carry a faint cast. The shell, page and mini-player share each palette update.
The header stays dark even in the light scheme so SoundCloud's white waveform remains legible. Cover always follows
the artwork (the glass-only "Accent from cover art" switch does not disable it).

The glass themes take their **accent colour** from the cover of the track that is playing (the app loads a small copy of
the cover from SoundCloud's image servers and reads its colours on your computer; you can turn it off), and fall back to Sea Glass. Graphite, Graphite OLED, Night and Dusk use
the accent you pick: Sea Glass (default), Cyan, Rose, Amber, Lime, Phosphor or Dial Lamp. Walnut, Aluminium, TTY and
TTY Amber bring their own. The TTY scanline texture is a still overlay that never takes a click; Preferences > Themes
turns it off, and it is never shown with Reduce Motion or Increase Contrast. With Reduce Transparency on in your system settings the glass themes turn solid.

Every BetterMusicMac theme puts a **sidebar** on the left (a floating pane on glass, a flush column elsewhere): Home, Feed, Library, Likes, Playlists, Downloads and Stats.
SoundCloud's own top bar stays next to it with search, Sign in, Upload and its menu. Clicking a place does not reload
the page, so the music keeps playing. In a narrow window the sidebar shrinks to a strip of icons, and
Preferences > Themes > Sidebar turns it off. The played part of the waveform takes the theme's colour too.
Darkcloud was made before SoundCloud's 2025 redesign and may look a little off.

How to switch: **Settings → Themes**, the **Appearance** menu, or the keyboard:
`Cmd+Alt+1` … `Cmd+Alt+9` picks a theme, `Cmd+Alt+T` cycles to the next one.

![Themes panel](docs/screenshots/themes.png)

| Graphite | TTY |
|---|---|
| ![Graphite](docs/screenshots/main-graphite.png) | ![TTY](docs/screenshots/main-tty.png) |

You can also add your own **Custom CSS** and **Custom JS** for the SoundCloud page in Settings (built-in code
editor). Custom JS runs inside the SoundCloud page only.

### Mini-player

A small floating card that stays on top of other windows: cover art, title, artist, progress, and
previous / play-pause / next / "back to BetterMusicMac" buttons. Open it with `Cmd+Shift+M`, from the menu-bar (tray) icon,
or have it open at launch (**Settings → Preferences → Mini-player On Launch**). It remembers where you put it.

![Mini-player](docs/screenshots/mini-player.png)

### Listening stats

Time listened today / last 7 days / all time, day streak, plays (a play counts after 30 seconds), your peak hour,
and your top artists and tracks. **Stored only on this computer**; nothing is sent anywhere. Turn it off in
**Preferences → Listening Stats**, wipe it with **Clear stats**. Open with `Cmd+Alt+S`.

![Listening stats (sample data)](docs/screenshots/stats.png)

<sub>Screenshot uses made-up sample data.</sub>

### Keyboard and media keys

- The keyboard **play/pause, next and previous** media keys work even when BetterMusicMac is in the background.
- In-app shortcuts (also listed in **Settings → Shortcuts**):

<details>
<summary>All keyboard shortcuts</summary>

| Action | Shortcut |
|---|---|
| Play / Pause · Next · Previous | `Cmd+Alt+P` · `Cmd+Alt+→` · `Cmd+Alt+←` |
| Mini-player | `Cmd+Shift+M` |
| Download what's playing · Downloads panel · Download this page | `Cmd+Shift+D` · `Cmd+Alt+D` · `Cmd+Alt+↓` |
| Command palette | `Cmd+K` |
| Song showcase · Lyrics | `Cmd+Shift+S` · `Cmd+Shift+L` |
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
| Rave mode (visualizer) | `Cmd+Shift+V`; inside: `]` / `[` preset, `A` auto-advance, `Esc` exit |

</details>

### Player+ (long mixes, speed, loops)

- **Resume long tracks** — DJ mixes and podcasts over 20 minutes pick up where you left off, even after a restart
  ("Resumed at 41:12 · Start over"). Positions stay on this computer (last 500 tracks); turn it off under
  **Settings → Preferences → Resume Long Tracks**.
- **Player+ panel** — the `1×` chip in the play bar (or `Cmd+Alt+O`): playback speed 0.5–3×, *Keep pitch* on/off
  (off = turntable-style pitch shift), ±10 s, and an **A–B loop** for practising a blend or previewing a section.
- **Now Playing / Control Center** — SoundCloud already shows the track, artwork and play/pause there; BetterMusicMac adds
  next / previous, scrubbing (seek-to) and the position bar.
- **Dock menu** — right-click the Dock icon for Play/Pause, Next, Previous and the current track.
- **Track change notification** — optional, off by default.

Closing the window keeps the music playing (the app hides); quit with `Cmd+Q` or the tray menu.
The window remembers its size, position and maximised state, and won't shrink below 720×480.

### Audio FX, mixes and DJ tools

All of these work on the audio and data the SoundCloud page already has. None of them makes its own requests.

- **Audio FX** (the **♪ FX** chip in the play bar): a 10-band EQ with Flat, Bass boost, Vocal and Night presets,
  optional loudness levelling and a limiter, applied to SoundCloud's own player.
- **Smooth Mix** (off by default): skips near-silent intros and fades between queue tracks. One player only, so
  play counts are not doubled.
- **Mix chapters** (on by default): when a mix's description has a timestamped tracklist, BetterMusicMac draws chapter
  ticks on the progress bar and shows the current sub-track in the mini-player, tray and Discord. `.` and `,` jump
  to the next and previous chapter.
- **Crowd Pulse for creators** (on by default): on your own uploads only, a card that shows where listeners'
  timed comments peak and where they ask for a track ID. It does not show listener drop-off; that needs
  SoundCloud's stats API.
- **BPM and key** (off by default): a "BPM 124 · 8A" readout in the play bar, measured locally from the audio.
  It shows a dash until the reading is stable, and it is an estimate.
- **Afterparty mode** (off by default): from a start time you pick (default 01:00, for 60 minutes) Rave mode calms
  down and the EQ gets a gentle warm tilt.
- **Rave window** (**Playback → Rave Window (for OBS)**): the visuals alone in their own window, titled "BetterMusicMac
  Rave", for OBS Window Capture.
- **Command palette** (`Cmd+K`): type to find any action, including a **sleep timer** (15, 30 or 60 minutes; it
  pauses playback when it runs out).

### Rave mode (visualizer)

The **◉ Rave** chip in the play bar (next to **♪ FX**), **Playback → Rave Mode**, `Cmd+Shift+V` or the command
palette opens a full-window visualizer for what's playing.

- **40 MilkDrop presets** (via [Butterchurn](https://github.com/jberg/butterchurn)), picked from the
  butterchurn-presets base pack by measurement: no strobe-heavy, near-black or near-white ones, cheap on the GPU.
- **4 looks ported from [RAVE LIVE](https://github.com/jedbrnth-eng/rave-live)**: Northern Lights, Silk, Ink Nebula,
  Galaxy.
- Track title, artist and cover in the corner. `]` / `[` next / previous preset, `A` auto-advance on/off, `Esc` or
  the × exits. Auto-advance changes preset only on a phrase boundary (every 32 beats, at least 40 s apart) with a
  two-bar blend; without a clear beat, every 75 s. The last preset and the auto setting are remembered.
- **No fast flashing:** every frame's brightness is measured and full-frame luminance swings are held to at most
  3 flashes per second (WCAG 2.3.1). With *Reduce motion* on (macOS Accessibility), auto-advance is off and changes
  are slower.
- It listens to SoundCloud's own audio graph (after Audio FX), so it reacts to the EQ and to nothing else on your
  Mac. If it hears silence while a track plays (for example a protected stream), it shows a calm idle look and says
  so instead of freezing.
- Costs nothing while closed: no animation loop, no audio analysis. It also stops while paused or minimised.
- **Open in RAVE LIVE** (shown only if the RAVE LIVE app is installed) hands over to the native app, which listens to
  your whole Mac's audio.
- **Comment bubbles** (Settings → *Comment bubbles in Rave mode*, **off by default**): listeners' timed comments float
  in at their second as soft bubbles. At most 6 on screen and at most 2 new ones a second (busy moments are sampled),
  slow fades, never a flash (the flash limiter measures them with the visuals). Links, @names, e-mail addresses and
  hidden/direction-control characters are removed; emoji stay; no usernames or pictures. It reads
  the comments the page already loaded (nothing extra is fetched) and starts with the next track you open.
  With the setting off, no comment text is kept at all, and Rave mode says "Comment bubbles: off — turn on in Settings"
  when the track has comments. Off with *Reduce motion*. In the pop-out Rave window they show only while its track
  text (`T`) is on: with it off, the text never reaches that window (streaming privacy).

### Lyrics and song showcase

The **Lyrics** button in the play bar or `Cmd+Shift+L` shows lyrics for the current track from
[LRCLIB](https://lrclib.net), a free community lyrics database. Click a synced line to jump there, copy the lyrics,
or use "search again" to fix the artist and title of a badly named upload. **Preferences → Lyrics** has: lyrics
on/off, synced or plain text, text size, alignment, auto-scroll, a timing nudge per track, and the current line in
the mini-player. By default BetterMusicMac asks LRCLIB only while the lyrics view is open (see
[Privacy](#privacy-what-leaves-your-mac)). `Cmd+Shift+S` shows a large "now playing" view.

With **Rave mode** open, the lyrics do not cover the visuals: the line being sung stands large near the bottom of
the screen with the next line under it, and the words light up as they come (word timing is estimated from the line
times). The text size setting still applies. Close Rave mode to get the full view with its toolbar back. Plain-text
lyrics have no timing, so they are only shown in the full view.

### Downloader

**Only download what you have the right to**: your own uploads, tracks the artist offers for free, Creative Commons
music (the search page has licence filter chips), or anything you have permission for. BetterMusicMac saves only the audio
SoundCloud already streams to you; it never unlocks Go+ tracks and never strips DRM.

- **Where**: a download button on track rows and track pages, **Download set** on sets/albums, **Downloads → Download
  What's Playing** (`Cmd+Shift+D`, also in the tray menu), the Downloads panel (`Cmd+Alt+D`), or **Settings →
  Downloader** (paste a link).
- **Sets** become one download per track, tagged with the set name as album and the track number (`3/11`), in a folder
  named after the set (turn that off in the panel). Re-queue a set later and only new tracks are fetched.
- **Tags**: title, artist, album/set, album artist, track number, year, genre, cover art (500×500) and the SoundCloud
  link (comment) are written into MP3 (ID3v2.3) and M4A (iTunes tags) by BetterMusicMac itself, no ffmpeg needed.
- **Folder and names**: by default files go to `~/Library/Application Support/Tunely/Downloads`. In the Downloads panel
  pick **Change…** (any folder, via the system picker), **Music/Tunely** (`~/Music/Tunely`) or **Default**. File names
  follow a template, default `{artist} - {title}`; fields `{artist} {title} {album} {track} {year} {id} {uploader}`, and
  `/` makes a folder (`{artist}/{title}`). Names are cleaned so a title can never create folders or escape the folder.
- **No duplicates**: BetterMusicMac remembers what it saved; asking again says "Already downloaded" with **Show in Finder**.
  Delete the file and it can be downloaded again.
- **Queue**: progress, quality (e.g. "AAC 160 kbps"), **Play**, **Show in Finder**, **Retry**, **Cancel/Remove**.
  Offline errors retry; permanent ones (deleted link, Go+ preview) say why and don't.
- **Watch a page**: the palette's **Watch this page for new uploads** re-checks an artist or playlist page once a
  minute while BetterMusicMac is open and downloads what is new (nothing from before you started watching). **Export
  library CSV** in the Downloads panel writes a spreadsheet of what you saved.
- **Go+ tracks**: when SoundCloud only plays you a 30-second preview, BetterMusicMac refuses with "…is a Go+ track: SoundCloud
  only plays a 30-second preview here, so BetterMusicMac won't download it." It never saves the preview as the song.

**Quality**: BetterMusicMac takes the highest bitrate SoundCloud serves to this app: today (Nov 2026, logged out) that is AAC
160 kbps (HLS, saved as `.m4a`); AAC 96 kbps and an adaptive playlist are also offered and skipped. Some tracks still
have progressive MP3 128 kbps (saved as `.mp3`; AAC 160 wins over it, MP3 wins a tie). A 256 kbps AAC "hq" stream is
used if SoundCloud ever serves one to this client. Opus 64 kbps is never chosen. The artist's original file ("Download
file" on SoundCloud) needs a signed-in session and is not fetched.

**yt-dlp (optional, power users)**: set `TUNELY_YTDLP=/path/to/yt-dlp` to route downloads through yt-dlp instead.
If ffmpeg is found (`/opt/homebrew/bin`, `/usr/local/bin` or `TUNELY_FFMPEG`) yt-dlp embeds
tags itself; otherwise BetterMusicMac tags the file. Go+ previews are excluded there too.

The built-in downloader only talks to soundcloud.com / sndcdn.com and SoundCloud's streaming host
(media-streaming.soundcloud.cloud). Offline it says so in plain words ("Could not reach SoundCloud (are you offline?)").

### Last.fm scrobbling (optional)

Enter your own Last.fm **API key** and **shared secret** in **Settings → Last.fm** (create them at
[last.fm/api/account/create](https://www.last.fm/api/account/create)), then approve BetterMusicMac in your browser.

Where your secret goes: it is kept only by the app's background (main) process, in `lastfm.json` inside BetterMusicMac's
app-data folder, **encrypted with the OS keychain** (macOS Keychain) when available, with owner-only file
permissions (0600). It is never written into the SoundCloud page. If the keychain isn't available, the secret is
stored unencrypted in that file and the Last.fm panel shows a warning.

![Last.fm panel](docs/screenshots/lastfm.png)

### Discord "now playing" (optional, off by default)

**Preferences → Discord RPC** shows your current track on your Discord profile, with a **Play on SoundCloud**
button and a **Listen along** button that opens the track at roughly your position. It is **off by default**;
while off, nothing is loaded and no connection is made. Nothing is shown while you are paused. Discord displays
the app name as "BetterMusicMac" (see [Known limits](#known-limits)).

<!-- BetterMusicMac Cleaner -->
### Cleaner (no upsells, no promoted junk, your own filters)

Settings → **Cleaner** (also in the Cmd/Ctrl+K palette):

- **Hide upsells** (on): Go+, Artist Pro and Next Pro banners, upgrade buttons, upsell pop-ups, "get the app" prompts, ad slots.
- **Hide promoted tracks** (on): promoted and sponsored tracks in feeds, search and sidebars.
- **Go+ previews**: tracks SoundCloud only plays as a 30-second preview without Go+ are dimmed (or hidden, or left alone), and
  **auto-skip previews** (on) skips one that starts from the queue. A preview you start yourself still plays. BetterMusicMac never unlocks
  or fetches the full track.
- **Stream filters**: hide reposts in your Stream, hide tracks shorter/longer than a limit (off by default).
- **Mute list**: one artist, keyword or `@username` per line; matching tracks are hidden everywhere and skipped if they play.
  Right-click an artist or track link and choose **Mute @name**.
- **Hide clutter panels** (off): "Who to follow", artist tools, sidebar promos.

A counter shows how much was hidden this session. BetterMusicMac learns which tracks are previews from the data SoundCloud already sends
the page (read-only); if SoundCloud changes its pages, the cleaner simply does less.
<!-- /BetterMusicMac Cleaner -->

### Ad and tracker blocker

Built in (Ghostery's blocker). It downloads its filter lists from GitHub at each launch; if that fails, there's simply no
blocking for that run. It never filters SoundCloud itself, SoundCloud's sign-in bot check, or the Google / Apple /
Facebook sign-in pages, so it can't break logging in.

### Other preferences

Start in full screen, reopen the last page, a background from the current song's artwork, an auto-scroll button
for long playlists, zoom level, startup page, and **Reset Settings** (asks before wiping settings and stats).
If SoundCloud can't be reached you get a clear offline screen with **Try again** (and an automatic retry)
instead of a blank window.

![Preferences](docs/screenshots/preferences.png)

---

## Build from source

You need a Mac, [Node.js](https://nodejs.org) 22.12 or newer (it includes `npm`; the Electron package refuses
older versions), git and an internet connection.

```sh
git clone https://github.com/jedbrnth-eng/enhanced-soundcloud-mac.git
cd tunely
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
- `npm start` and the built app use your real profile folder (`~/Library/Application Support/Tunely`). To try a
  build without touching it or the keychain:
  `npm start -- -- --user-data-dir=/tmp/tunely-test --use-mock-keychain`.

Notes for developers:

- BetterMusicMac uses the [castlabs](https://github.com/castlabs/electron-releases) build of Electron, which can install
  Google's Widevine module for SoundCloud's protected streams. `.npmrc` points npm at it. If the Electron download
  was skipped, run `node node_modules/electron/install.js`.
- `npm run test:e2e` launches the real app with a throwaway profile (a window opens for a few seconds per test).
- `npm run icons` regenerates the icons (needs Python + Pillow). `node scripts/vendor-rave.js` rebuilds the bundled
  visualizer file.
- Optional: a git-ignored `cookies.json` next to `main.js` is loaded into the session at start-up (a developer
  convenience inherited from BetterSoundCloud).
- More in [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Signing in

Sign in the normal way with SoundCloud's own **Sign in** button.

- **Google / Apple / Facebook** sign-in opens in a small popup window, as in a browser. The popup shares BetterMusicMac's
  cookies, which are saved on disk, so you stay signed in after quitting and reopening the app (checked by
  `npm run test:e2e`).
- The SoundCloud view identifies itself as a normal Chrome browser. The sign-in popups keep Electron's honest user
  agent on purpose: Google refuses a popup that claims to be Chrome but isn't ("Couldn't sign you in: This browser
  or app may not be secure") and accepts the honest one.
- Popups may only show SoundCloud and those providers' sign-in pages; any other link opens in your normal browser.
- **Already signed in to BetterSoundCloud?** Pick **BetterMusicMac → Import Login from BetterSoundCloud…**. BetterMusicMac copies
  only SoundCloud's cookies from BetterSoundCloud on this Mac (macOS asks you once to allow access to the
  "BetterSoundCloud Safe Storage" keychain item). Cookie values are never logged or shown. Quit BetterSoundCloud first.
- If Google still refuses, sign in with email, Apple or Facebook, or use the import above.

BetterMusicMac never sees your password: you type it into SoundCloud's or the provider's own page.

---

## Privacy: what leaves your Mac

BetterMusicMac has no server, no account and no analytics, and it never checks for updates. This list comes from reading
every network call in the code (file named for each); it is not a packet capture.

| Goes to | What | When | Code |
|---|---|---|---|
| **SoundCloud** (soundcloud.com, sndcdn.com, its streaming host) | Everything the website itself sends, as in a browser. The downloader also asks SoundCloud's API for the track you chose. | Always: it is the app's content | `main.js`, `src/main/downloader.js` |
| **LRCLIB** (lrclib.net) | The **artist and title** of the playing track | Only while the lyrics view is open (default). Never with lyrics off. On every track change only if you turn off *Look up lyrics only while the lyrics view is open* | `core/lyrics.js`, `app/lib/js/lyrics.js`, `src/main/lyrics.js` |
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

### How the app is locked down

Compared with BetterSoundCloud (each item is in the code; tests named where they exist):

- **No update checks and no remote code.** The upstream update-check script was removed; the code editor (Ace)
  is bundled instead of loaded from a CDN. Patch notes are local.
- **The SoundCloud page has no access to your computer.** It runs sandboxed and isolated with no Node.js; its only
  helper forwards a fixed set of now-playing messages, and BetterMusicMac validates every value (`test/bus.test.js`,
  `test/guest-preload-bus.test.js`).
- **The settings window ("shell") is locked down too:** sandboxed, context-isolated, no Node.js. It only gets a
  small allow-listed API (`window.tunely`), and the main process checks that every request really comes from the
  shell's own page before acting.
- **Strict Content-Security-Policy** in the shell and mini-player: scripts only from the app itself (no inline
  scripts, no `eval`), no network access of their own (`test/shell-csp.test.js`).
- **The shell can't be navigated away.** Each BetterMusicMac window announces its role before it is created, so the main
  window can only ever show its own packaged page.
- **No HTML injection sinks:** the shell builds its UI from text and DOM nodes, never by writing HTML from data
  (`test/shell-csp.test.js`).
- **Links:** only `http(s)` and `mailto` links are ever handed to macOS (`test/urls.test.js`).
- **Downloads** only reach soundcloud.com / sndcdn.com / media-streaming.soundcloud.cloud, refuse redirects
  elsewhere, never follow symlinks and never overwrite existing files (`test/downloader.test.js`).
- **Last.fm secret** lives only in the main process (keychain-encrypted, 0600 file), never in the web page
  (`test/lastfm-main.test.js`).
- **Sign-in pages are never filtered** by the ad blocker (`test/login.test.js`).
- **What ships:** the packaged app leaves out tests, docs and build scripts (`test/packaging.test.js`,
  `test/release-readiness.test.js`).

Found a security problem? See [SECURITY.md](SECURITY.md).

---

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
- **Build tools have open advisories.** `npm audit --omit=dev` (what ships in the app) reports 0. `npm audit`
  including build tools reports 32 (1 critical, 26 high, 2 moderate, 3 low; 14 Nov 2026), all inside Electron Forge
  7 and its installers, which run only on the machine that builds the app. The fix is Forge 8, a breaking upgrade.
- The SoundCloud view uses Electron's default on-disk session, shared with the ad blocker, so logins persist; it
  is not a separate partition. The shell's CSP still allows inline *styles* (the code editor needs them).

---

## Changelog

See [CHANGELOG.md](CHANGELOG.md). Older history is in the
[BetterSoundCloud releases](https://github.com/AlirezaKJ/BetterSoundCloud/releases).

---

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

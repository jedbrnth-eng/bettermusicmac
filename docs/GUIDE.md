# BetterMusicMac user guide

Everything the app does, feature by feature. For install steps and the privacy summary see the
[README](../README.md).


## Themes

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
| Darkcloud | community theme by MateusRosolem, inherited from BetterSoundCloud (see [Credits](../README.md#credits)) |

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

![Themes panel](screenshots/themes.png)

| Graphite | TTY |
|---|---|
| ![Graphite](screenshots/main-graphite.png) | ![TTY](screenshots/main-tty.png) |

You can also add your own **Custom CSS** and **Custom JS** for the SoundCloud page in Settings (built-in code
editor). Custom JS runs inside the SoundCloud page only.

## Mini-player

A small floating card that stays on top of other windows: cover art, title, artist, progress, and
previous / play-pause / next / "back to BetterMusicMac" buttons. Open it with `Cmd+Shift+M`, from the menu-bar (tray) icon,
or have it open at launch (**Settings → Preferences → Mini-player On Launch**). It remembers where you put it.

![Mini-player](screenshots/mini-player.png)

## Listening stats

Time listened today / last 7 days / all time, day streak, plays (a play counts after 30 seconds), your peak hour,
and your top artists and tracks. **Stored only on this computer**; nothing is sent anywhere. Turn it off in
**Preferences → Listening Stats**, wipe it with **Clear stats**. Open with `Cmd+Alt+S`.

![Listening stats (sample data)](screenshots/stats.png)

<sub>Screenshot uses made-up sample data.</sub>

## Keyboard and media keys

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

## Player+ (long mixes, speed, loops)

- **Resume long tracks**: DJ mixes and podcasts over 20 minutes pick up where you left off, even after a restart
  ("Resumed at 41:12 · Start over"). Positions stay on this computer (last 500 tracks); turn it off under
  **Settings → Preferences → Resume Long Tracks**.
- **Player+ panel**: the `1×` chip in the play bar (or `Cmd+Alt+O`): playback speed 0.5–3×, *Keep pitch* on/off
  (off = turntable-style pitch shift), ±10 s, and an **A–B loop** for practising a blend or previewing a section.
- **Now Playing / Control Center**: SoundCloud already shows the track, artwork and play/pause there; BetterMusicMac adds
  next / previous, scrubbing (seek-to) and the position bar.
- **Dock menu**: right-click the Dock icon for Play/Pause, Next, Previous and the current track.
- **Track change notification**: optional, off by default.

Closing the window keeps the music playing (the app hides); quit with `Cmd+Q` or the tray menu.
The window remembers its size, position and maximised state, and won't shrink below 720×480.

## Audio FX, mixes and DJ tools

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

## Rave mode (visualizer)

The **◉ Rave** chip in the play bar (next to **♪ FX**), **Playback → Rave Mode**, `Cmd+Shift+V` or the command
palette opens a full-window visualizer for what's playing.

- **40 MilkDrop presets** (via [Butterchurn](https://github.com/jberg/butterchurn)), picked from the
  butterchurn-presets base pack by measurement: no strobe-heavy, near-black or near-white ones, cheap on the GPU.
- **4 looks ported from [RAVE LIVE](https://github.com/jedbrnth-eng/rave-live)**: Northern Lights, Silk, Ink Nebula,
  Galaxy.
- Track title, artist and cover in the corner. `]` / `[` next / previous preset, `A` auto-advance on/off, `Esc` or
  the × exits. Auto-advance changes preset only on a phrase boundary (every 32 beats, at least 40 s apart) with a
  two-bar blend; without a clear beat, every 75 s. The last preset and the auto setting are remembered.
- **Liked presets:** `K` likes the preset on screen (`K` again unlikes it), and its name shows for a moment; liked
  ones get a ♥ next to their name in the corner. **Settings → Rave plays → Liked only** keeps `]` / `[`,
  auto-advance and the dark-preset skip to the ones you liked (with nothing liked yet, everything plays). Likes are
  kept on this Mac. The pop-out Rave window follows the main window's choice.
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

## Lyrics and song showcase

The **Lyrics** button in the play bar or `Cmd+Shift+L` shows lyrics for the current track from
[LRCLIB](https://lrclib.net), a free community lyrics database. Click a synced line to jump there, copy the lyrics,
or use "search again" to fix the artist and title of a badly named upload. **Preferences → Lyrics** has: lyrics
on/off, synced or plain text, text size, alignment, auto-scroll, a timing nudge per track, and the current line in
the mini-player. By default BetterMusicMac asks LRCLIB only while the lyrics view is open (see
[Privacy](../README.md#privacy)). `Cmd+Shift+S` shows a large "now playing" view.

How a track is matched: LRCLIB gets the artist, the title and the track's length. SoundCloud titles are messy, so up to
four spellings are tried in order (for "Artist - Title (feat. X)": with and without the "feat." part, then the uploader
with the whole title), and one lookup never sends more than four requests. Synced lyrics are only used when LRCLIB's
version is within 5 seconds of the track's length; a radio edit or an extended mix of the same song gets its words as
plain text instead of lines that light up at the wrong time, and the state line says so. Plain lyrics are used up to 30
seconds off. A search you type yourself is looser: if nothing matches the length, you still get the closest words. The
state line names the LRCLIB record that was used, so a wrong match is easy to spot and search again. An empty timed
line shows as ♪ (an instrumental break), and a line lights up when it starts rather than up to a quarter of a second
later.

With **Rave mode** open, the lyrics do not cover the visuals: the line being sung stands large near the bottom of
the screen with the next line under it, and the words light up as they come (word timing is estimated from the line
times). The text size setting still applies. Close Rave mode to get the full view with its toolbar back. Plain-text
lyrics have no timing, so they are only shown in the full view.

**Song showcase controls.** Move the pointer over the song showcase and a bar appears at the bottom: previous, play or
pause, next, volume down, mute and volume up. It fades again once the pointer rests. The keys work while the showcase
is open: `Space` plays or pauses, `←` / `→` skip, `-` / `+` change the volume and `M` mutes. The volume is
SoundCloud's own (the same as its volume slider), and the level shows for a moment. Keys typed into a text field are
left alone. With *Reduce motion* on, the bar appears and goes without fading.

## Downloader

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
- **Folder and names**: by default files go to `~/Library/Application Support/Tunely/Downloads` (folders keep the
  app's pre-release name, Tunely, so existing installs keep their files and login). In the Downloads panel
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

## Last.fm scrobbling (optional)

Enter your own Last.fm **API key** and **shared secret** in **Settings → Last.fm** (create them at
[last.fm/api/account/create](https://www.last.fm/api/account/create)), then approve BetterMusicMac in your browser.

Where your secret goes: it is kept only by the app's background (main) process, in `lastfm.json` inside BetterMusicMac's
app-data folder, **encrypted with the OS keychain** (macOS Keychain) when available, with owner-only file
permissions (0600). It is never written into the SoundCloud page. If the keychain isn't available, the secret is
stored unencrypted in that file and the Last.fm panel shows a warning.

![Last.fm panel](screenshots/lastfm.png)

## Discord "now playing" (optional, off by default)

**Preferences → Discord RPC** shows your current track on your Discord profile, with a **Play on SoundCloud**
button and a **Listen along** button that opens the track at roughly your position. It is **off by default**;
while off, nothing is loaded and no connection is made. Nothing is shown while you are paused. Discord displays
the app name as "BetterMusicMac" (see [Known limits](../README.md#known-limits)).

## Cleaner (no upsells, no promoted junk, your own filters)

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

## Ad and tracker blocker

Built in (Ghostery's blocker). It downloads its filter lists from GitHub at each launch; if that fails, there's simply no
blocking for that run. It never filters SoundCloud itself, SoundCloud's sign-in bot check, or the Google / Apple /
Facebook sign-in pages, so it can't break logging in.

## Other preferences

Start in full screen, reopen the last page, a background from the current song's artwork, an auto-scroll button
for long playlists, zoom level, startup page, and **Reset Settings** (asks before wiping settings and stats).
If SoundCloud can't be reached you get a clear offline screen with **Try again** (and an automatic retry)
instead of a blank window.

![Preferences](screenshots/preferences.png)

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

## How the app is locked down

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

Found a security problem? See [SECURITY.md](../SECURITY.md).

# Changelog

Everything BetterMusicMac changed since it was forked from
[BetterSoundCloud](https://github.com/AlirezaKJ/BetterSoundCloud) 0.7.1 (fork point `62d55e9`, 7 Oct 2026).
Written from the development history before the first public release.

## 0.9.2 (10 Dec 2026)

Lyrics matching and timing, using what BetterSoundCloud 0.9 does better (MIT; ported files are listed in
THIRD-PARTY-NOTICES.md).

- Fixed: the track's length when SoundCloud's play bar shows the time left. Clicking the time at the right of the
  seek bar turns it into "-3:21", and SoundCloud remembers that. The app dropped that text, so the length stayed empty
  or kept the previous track's: Last.fm got a wrong length, the song showcase and Discord lost their progress, and
  Player+ read a negative length. The length is now the time passed plus the time left, or the audio's own length when
  the two agree. (Same bug as BetterSoundCloud #132.)
- Fixed: Last.fm scrobbled every skipped track when the length was unknown, because "half the length" was 0. A track
  of unknown length now counts after 4 minutes, a length read a moment after the title is used, and tracks of 30
  seconds or less never count (Last.fm's rule).
- Lyrics are matched by length: LRCLIB gets the track's length, and synced lyrics are only used when its version is
  within 5 seconds. A different edit of the song shows its words as plain text instead of mistimed lines, and the
  state line says why. Plain lyrics are accepted up to 30 seconds off.
- Lyrics lookups try up to four spellings of the artist and title (with and without "feat.", and the uploader with the
  whole title), never more than four requests per track. A search you type yourself is looser about the length.
- The lyrics state line names the LRCLIB record that was used.
- LRC files: `[offset:]` is applied, control characters are removed, stray timestamps inside a line are not shown, and
  an empty timed line shows as ♪ (an instrumental break).
- Synced lines light up when they start instead of up to about a third of a second late: the clock runs on from when
  Player+ last reported the position, and a timer aims at the next line (measured in a 3-minute simulation: mean
  201 ms late before, 5 ms after).

Other ideas from BetterSoundCloud 0.9:

- Fixed: SoundCloud reloading over and over with no way to sign in. When SoundCloud stops accepting a saved sign-in
  and its own sign-out can't remove it, the page signed itself out every few seconds. The app now notices (three
  sign-outs within 30 seconds), leaves the page, removes only SoundCloud's three sign-in cookies, and opens SoundCloud
  signed out, ready to sign in again. One sign-out of your own is left alone. Ported from BetterSoundCloud 0.9.x
  (PR #129 by Jeter361).
- Song showcase controls: move the pointer over the song showcase (`Cmd+Shift+S`) and a bar shows previous, play or
  pause, next, volume down, mute and volume up; it fades once the pointer rests. While the showcase is open, `Space`,
  `←` / `→`, `-` / `+` and `M` do the same. Play and skip take the same path as the media keys and the tray; the
  volume is SoundCloud's own, and its level shows for a moment. Text fields keep their keys, and Cmd shortcuts pass
  through. With Reduce Motion on, nothing fades. Idea from BetterSoundCloud 0.9.x (PR #131 by Jeter361).
- Rave mode: liked presets. `K` likes the preset on screen (`K` again unlikes it) and shows its name for a moment;
  liked ones carry a ♥ in the corner. Settings → **Rave plays → Liked only** keeps `]` / `[` and auto-advance to the
  ones you liked; with nothing liked yet everything plays, and Rave mode says how to like one. Likes are kept on
  this Mac. The 40 presets stay the ones measured for flash safety. Idea from BetterSoundCloud 0.9.x (PR #131 by
  Jeter361).

## 0.9.1 (10 Dec 2026)

- New app icon: five glass waveform bars in the Sea Glass colour of the default theme, on Apple's macOS icon grid.
  The menu-bar icon uses the same five bars. The old icon still had the violet that the themes dropped in 0.9.0.
- The icon set is now built from one source image, `docs/brand/icon-artwork.png`, by `npm run icons`.
- Docs: the README is shorter; the full feature reference moved to `docs/GUIDE.md`.

## 0.9.0 (10 Dec 2026): first public release

The first public build, under a new name: **BetterMusicMac** (it was called Tunely while it was private). Existing
installs keep their settings and stay signed in: the app-data folder and the keychain item keep the old name.

### Security, from the pre-publication audit
- Electron 45.2.1 → 45.5.0 (castlabs, 3 Dec 2026): the latest Chromium security fixes on the supported 45 line.
- A packaged app never loads a developer `cookies.json`, and the build ships an allowlist of root files only, so
  no stray file (cookies, notes, agent files) can end up inside the app.
- A blank popup may only be opened by SoundCloud's own pages and the sign-in providers, so an ad frame can't open
  an address-bar-less window to draw a fake sign-in form in.

### Cover: the whole theme follows the artwork
- New adaptive Cover preset, following macOS light/dark appearance: page, raised surfaces, text, lines, accent,
  hero and waveform are derived locally from the playing cover through one shared reader.
- A bounded 50-cover analysis cache, 250 ms skip debounce, 1500 ms missing-cover fallback and 600 ms palette fade
  using the palette module's contrast-preserving mix. Reduce Motion switches immediately; no idle animation loop.
- Shell, SoundCloud and mini-player receive the same palette frames. Switching away removes the adaptive overrides.
- Adaptive three-colour picker preview, sidebar artwork thumbnail and lyrics-header artwork. Pressed-surface accent
  text and status colours are held at 4.5:1 by the wiring layer without changing the palette module's public API.

### Graphite and TTY themes, one foundation for every theme
- **Graphite** and **Graphite OLED** (clean dark: flat, no glass, no gradients, hairlines, one quiet accent) and **TTY**
  and **TTY Amber** (text mode: one monospace face, square corners, bracketed chips, inverse video for selection, an
  optional still scanline texture that is off with Reduce Motion or Increase Contrast and never takes a click).
  A saved "BetterMusicMac OLED" becomes Graphite OLED.
- **Violet is gone:** the Violet accent and every violet colour were removed; a saved Violet accent becomes the
  theme's default accent. A test scans the app's stylesheets and scripts for violet hues.
- **Foundation for all themes:** three surface steps (rim and shadow only on floating layers), a five-step type scale
  in the system font, weight 500 chips, tabular numerals, a 68-character measure for descriptions, warn / ok status
  colours instead of orange text, and one control set (switch, checkbox, select, fields, buttons, focus ring).
- **Sidebar on every BetterMusicMac theme**, styled per theme. Vanilla and Darkcloud keep SoundCloud's own bar.
- **Preferences:** grouped rows, one summary line per setting with the rest behind "Details", a Close button.
  The theme picker draws each card from the theme's own colours.
- **Fixes:** switching the cover-art accent off (or a cover without a usable colour) now also resets the SoundCloud
  page and waveform to the picked accent; a network return during a failing cover read grants a fresh round of
  retries; the lyrics view re-measures the player bar when the sidebar or theme changes.

### Liquid Glass is the look of the app
- **Default theme:** a new install starts in Liquid Glass and follows the system's light / dark setting (Glass Dark /
  Glass Light, "Match the system" in Preferences > Themes). An install with a saved theme keeps it.
- **Accent:** Sea Glass (`#86C5E0`; `#175872` on the light preset) replaces violet as the default. The glass presets
  take their accent from the playing track's cover art (a small copy of the cover is loaded from SoundCloud's image CDN and its
  pixels are read locally; a switch turns it off). Violet hues and saturated orange are never shown on glass: they fall back to
  Sea Glass.
- **Colour field:** the blurred cover behind the page cross-fades over 800 ms when the track changes (no fade with
  Reduce Motion).
- **SoundCloud page (injected CSS):** the top bar is a floating toolbar capsule, the player bar a full capsule with
  the tempo / key and chapter readout above the progress line; the page keeps clear of both (bottom padding and scroll
  padding). The track header is a clear pane over the cover's colour field on the glass presets (dark text on Glass
  Light), a dark scrim on the other dark presets and a light one on Aluminium; its text keeps 4.5:1 on every backdrop.
- **Sidebar (glass presets):** a sidebar in the app's own window with Home, Feed, Library, Likes, Playlists, Downloads
  and Stats. SoundCloud's top bar stays as the toolbar to its right with search, Sign in, Upload and its menu; only its
  logo and its Home, Feed and Library icons are hidden, because the sidebar has them. The five places open through
  SoundCloud's own router, so the music keeps playing; Downloads and Stats open the app's panels beside the sidebar.
  Below 900 px it becomes a 44 px strip of icons. Preferences > Themes > Sidebar turns it off, which gives the
  previous layout back. Signed out, Feed, Library, Likes and Playlists lead to SoundCloud's sign-in page.
- **Waveform:** the played part of SoundCloud's waveform follows the preset's colour instead of SoundCloud's orange
  (a colour filter on its two bar / label canvases; the commenters' avatars are not touched). On the light presets the
  white bars and black time labels become dark bars and light labels. Vanilla and Darkcloud keep SoundCloud's colours.
- The Vanilla card in the theme picker is neutral grey instead of SoundCloud's orange.
- Fixed: a cover that finished loading while a theme was being applied could leave the page on the old accent; a
  cover image that failed to load once was never tried again (now twice more, 4 s and 20 s later, and once more when
  the connection comes back); with Reduce Transparency on Glass Light the Rave controls were white on white.
- **The app's own surfaces** (preferences, theme picker, stats, downloads panel, command palette, toasts, lyrics view,
  song showcase, Rave overlay controls, mini-player) share one glass language: concentric radii (26 / 22 / 14 / 8), one
  spacing scale, one 240 ms motion curve, nothing animating continuously, colours from the theme tokens only.
- With Reduce Transparency on, every glass surface turns solid, as before.

### Licence and credits
- BetterMusicMac is now licensed under the **PolyForm Noncommercial License 1.0.0** (was MIT): free to use, modify and
  share for any noncommercial purpose; selling it or using it commercially needs the author's permission.
  BetterSoundCloud's MIT copyright and permission notice are kept in full in `NOTICE`; every bundled component is
  listed with its licence in `THIRD-PARTY-NOTICES.md`; the README has a Credits section. Source files carry an
  SPDX line, checked by `npm test`.
- New `TRADEMARKS.md` (the name and icon are not covered by the code licence) and a sign-off step for
  contributions in `CONTRIBUTING.md`.
- Removed leftover BetterSoundCloud image files that nothing used: a SoundCloud logo, an old screenshot and two
  theme snapshots.

### New name and look
- Renamed to BetterMusicMac, with its own icon, bundle ID (`com.jedbrn.tunely`) and attribution to BetterSoundCloud.
- Night, BetterMusicMac OLED, Dusk, Liquid Glass, Liquid Glass Light, Walnut and Aluminium themes, seven
  accent colours, theme switching without a reload, `Cmd+Alt+1…9` and `Cmd+Alt+T`.
- The inherited Glassmorphism, Nocturnal, Postmorphic and Hover themes were removed: their authors had not stated
  a licence that allows shipping them.
- Settings redesign, a Shortcuts reference, an app menu with playback, navigation and theme shortcuts.

### Player
- Floating mini-player (`Cmd+Shift+M`), tray controls and now-playing tooltip.
- Player+: resume long mixes, playback speed and pitch, A–B loop, seek / like / copy-link shortcuts, Dock menu,
  next / previous / scrubbing in macOS Now Playing.
- Audio FX: 10-band EQ, presets, loudness levelling and a limiter on SoundCloud's own player; FX chip in the play
  bar.
- Smooth Mix: skip silent intros and fade between queue tracks, off by default.
- Mix chapters: tracklist ticks on the progress bar, current sub-track in Now Playing, mini-player, tray and
  Discord; chapter list and `.` / `,` keys.
- BPM and key readout in the play bar, measured locally, off by default.
- Sleep timer and a command palette (`Cmd+K`).
- Window size, position and maximised state are remembered; a usable minimum size.
- Player state is pushed by the page instead of polled: one page watcher and media events replace the plugin
  timers.

### Rave mode (visualizer)
- In-app visualizer: curated MilkDrop presets through Butterchurn plus four looks ported from RAVE LIVE, with a
  flash limiter (at most 3 flashes per second) and an Open in RAVE LIVE hand-off.
- Rave window: a visuals-only pop-out for OBS.
- Comment bubbles: cleaned timed comments float in at their second, off by default.
- Afterparty mode: calmer looks and a warm EQ tilt late at night, off by default.
- Fixes: visuals fill the frame on Retina; no more black screen from dark presets (the preset list
  went from 47 to 41); page scrollbars hidden while the overlay is open.
- Rave presets: "martin - fruit machine" was dropped after a review on a TV, where it reads as a still image
  (41 to 40 presets).

### Crowd Pulse for creators
- Creator view on your own uploads: ID-request clusters and a reaction summary.
- The listener-facing heat ribbon, DROP / HYPE badges, the "Drop in" countdown, the `D` key and Rave mode's Drop
  Sync were removed before this release.

### Lyrics
- A Lyrics button in the play bar and a Lyrics section in Preferences: on/off, synced or plain, text size,
  alignment, auto-scroll, a timing nudge per track, the current line in the mini-player.
- In the view: click a line to jump there, copy, "search again", and clear not-found, instrumental and offline
  states.
- Privacy: the artist and title go to LRCLIB only while the lyrics view is open (default), not on every track.
- Lyrics over Rave mode: with the visualizer open, the lyrics are one large line near the bottom of the screen with
  the next line under it, the words lighting up as they come, instead of a sheet with a toolbar covering the visuals.
  Closing Rave mode brings the full lyrics view back.

### Downloader
- BetterMusicMac's own host-pinned downloader replaces `soundcloud-downloader` (and its axios advisories).
- Works with SoundCloud's current streams: skips the adaptive playlist, allows SoundCloud's streaming host.
- Go+ previews are refused, sets download without yt-dlp, real tags (ID3v2.3 and M4A) with cover art, folder and
  file-name templates, Download What's Playing.
- Show in Finder, progress for long tracks, file name instead of a raw path; engine hang and panel fixes.
- Watch a page for new uploads; export the library as CSV.
- Download buttons and licence chips no longer cover SoundCloud's UI.
- Plain-language message when offline.

### Cleaner
- Hide upsells and promoted tracks, dim or skip Go+ previews, stream filters, a mute list.

### Listening stats
- Local-only stats: time listened, streak, plays, peak hour, top artists and tracks; can be switched off and cleared.

### Discord and Last.fm
- Discord presence is off by default and loads nothing until turned on. It shows "Listening to BetterMusicMac" with
  the track, comes back after a restart, has a Listen along button, and stays under Discord's
  rate limit while buffering.
- Last.fm credentials and request signing moved to the main process; the secret is keychain-encrypted in a 0600
  file and no longer written into the SoundCloud page.

### Signing in
- Sign-in popups work again. The SoundCloud view presents a Chrome user agent; sign-in popups keep Electron's
  honest one, which Google accepts.
- Sign-in pages are never filtered by the ad blocker. Cookies persist across restarts (end-to-end test).
- Import Login from BetterSoundCloud.

### Security and privacy
- Removed the remote update check; the code editor (Ace) is bundled instead of loaded from a CDN.
- The SoundCloud view and the settings shell are both sandboxed and context-isolated with no Node.js; allow-listed
  preload API, sender-validated IPC, strict Content-Security-Policy, navigation pinned to the packaged page.
- Downloads: no-follow, exclusive file creation; symlinked destination folders refused; file names sanitised.
- Electron 42.0.0 → 42.11.18 (castlabs). Ad blocker moved from the deprecated Cliqz package to Ghostery's.
- Electron 42.11.18 → 45.2.1 (castlabs), a supported line again; macOS 13 or later is now required.
- Nothing of BetterMusicMac's (plugins, theme, Custom JS / CSS) runs or is styled on the Google, Apple or Facebook sign-in
  pages, and a sign-in address is never remembered as the last page.
- The ad blocker only uses filter lists and scripts whose SHA-256 is pinned in the app; a changed file is dropped.
- The ad blocker's hiding rules and page scripts reach only SoundCloud's own pages in the view, never a sign-in page,
  a sign-in popup or BetterMusicMac's own window; Google's per-country sign-in hop (accounts.google.co.th) is no longer
  filtered.
- Google's sign-in opens inside BetterMusicMac only on Google's own domains (Google's published list of its domains, pinned
  in the app). A look-alike name such as accounts.google.co.ca opens in the browser and the ad blocker filters it like
  any other site; 34 such names answer from servers that are not Google's.
- Web permissions are denied by default: no page in BetterMusicMac gets the camera, microphone, location, screen capture,
  devices or clipboard reading. SoundCloud keeps DRM, fullscreen and clipboard writing; BetterMusicMac keeps notifications.
- A redirect can no longer take the SoundCloud view to another site (it opens in the browser instead), and BetterMusicMac's
  scripts are checked against the page the view is really on at the moment they run.
- The cover-colour reader loads covers only from SoundCloud's image host; a saved Cover theme starts in the Mac's
  light or dark appearance.
- Packaged app contains only runtime files.

### Fixes
- The app opens even when the Widevine component can't install (offline first launch), and no longer holds the
  first window for 15 seconds.
- A clear offline screen with Try again and automatic retry instead of a blank window.
- `npm install` / `npm ci` fetch the Electron binary (the castlabs package doesn't by itself).
- Theme switching no longer leaves the previous theme's CSS behind.
- Header buttons come back when SoundCloud re-renders its header.
- Each plugin is injected once per page; per-page setup runs once per document.
- Reset Settings asks before wiping settings and stats.
- Cover-art background sits behind the page instead of washing it out.

### Build and project
- `dist/` output, a DMG script, unit tests on every pull request with a runtime dependency audit.
- Dropped upstream-only installers, CI auto-merge, funding and nix files.
- Release preparation: the packaged macOS app is ad-hoc signed so its signature is valid; the unused Ace builds no
  longer ship (app is about 48 MB smaller); README rewritten for a public audience; this changelog,
  THIRD-PARTY-NOTICES, CONTRIBUTING and SECURITY added.

## Before the fork

See the [BetterSoundCloud releases](https://github.com/AlirezaKJ/BetterSoundCloud/releases).

# Release notes draft

Body for the first public GitHub release (0.9.0).

---

**Title:** BetterMusicMac 0.9.0: first public release

BetterMusicMac is SoundCloud in its own Mac window, with the things the website doesn't have. This is the first public
build. It is a fork of [BetterSoundCloud](https://github.com/AlirezaKJ/BetterSoundCloud) 0.7.1 by Alireza Karimi
Jafari (MIT). BetterMusicMac is source-available under the PolyForm Noncommercial License 1.0.0: free to use, modify and
share for any noncommercial purpose; selling it or using it commercially needs the author's permission. Credits
are in the README.

**Not affiliated with SoundCloud.**

## Download

`BetterMusicMac-0.9.0-arm64.dmg` below. Apple silicon Macs (M1 or newer), macOS 13 or later. No Intel, Windows or
Linux build.

BetterMusicMac is **not signed with an Apple Developer ID and not notarised**, so macOS blocks the first launch:

- macOS 15 and later: click **Done**, open **System Settings → Privacy & Security**, click **Open Anyway** next to
  BetterMusicMac.
- macOS 13 and 14: right-click `BetterMusicMac.app` → **Open** → **Open**.
- Or in Terminal: `xattr -dr com.apple.quarantine /Applications/BetterMusicMac.app`

SHA-256 of the DMG: `<fill in from: shasum -a 256 dist/BetterMusicMac-0.9.0-arm64.dmg>`

## What you get

- **Themes:** Night, OLED and Dusk, Liquid Glass (dark and light), Walnut and Aluminium, with seven accent
  colours, plus the Darkcloud community theme. Switch instantly.
- **Mini-player** that floats over other windows, tray and Dock controls, media keys.
- **Rave mode:** a full-window visualizer with 40 MilkDrop presets and four looks from RAVE LIVE, held to at most
  3 flashes per second. A visuals-only window for OBS.
- **Audio FX:** 10-band EQ, loudness levelling, playback speed and pitch, A–B loop.
- **For long mixes:** resume where you left off, chapter ticks from the tracklist, optional BPM and key readout, Smooth Mix fades.
- **Cleaner:** hide upsells and promoted tracks, dim or skip Go+ previews, mute artists and keywords.
- **Downloader** for music you have the right to download: tags and cover art written for you, sets as albums. It
  refuses Go+ previews and never strips DRM.
- **Listening stats** kept only on your Mac.
- **Lyrics** (LRCLIB) with synced or plain text, size, alignment and timing options, **Last.fm scrobbling** with your own API key, **Discord** now-playing (off by default).
- Built-in ad and tracker blocker (Ghostery).

## Privacy

No account with us, no analytics, no update checks. BetterMusicMac talks to SoundCloud, to LRCLIB (artist and title of
the playing track, only while the lyrics view is open), to GitHub (ad-blocker lists at launch) and to Google (the Widevine playback component).
Last.fm and Discord only if you turn them on. The full table is in the README.

## Known limits

- Unsigned: the one-time step above is needed on every downloaded copy.
- DRM-protected tracks may not play (the build has no production Widevine signature).
- Built on Electron 45 (castlabs build). BetterMusicMac does not update itself; security fixes come with new releases.
- Features that read SoundCloud's page layout can break when SoundCloud changes it.

Full list of changes: [CHANGELOG.md](../CHANGELOG.md).

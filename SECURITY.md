# Security

## Reporting a problem

Please report security problems privately, not in a public issue:

- use **Report a vulnerability** on the repository's
  [Security tab](https://github.com/jedbrnth-eng/enhanced-soundcloud-mac/security/advisories/new)

Say what you found, how to reproduce it and which version you used. BetterMusicMac is maintained by one person in spare
time; expect a first reply within about a week.

## What is supported

Only the latest release. There are no backported fixes.

## What to know before you rely on it

- BetterMusicMac is **not signed with an Apple Developer ID and not notarised**. Download it only from this repository's
  Releases page, or build it yourself from source.
- BetterMusicMac runs on Electron 45 (castlabs build), on castlabs' supported list in November 2026. Chromium security
  fixes reach you only with a new BetterMusicMac release. The SoundCloud page runs sandboxed, context-isolated and without Node.js.
- BetterMusicMac does not update itself. New versions are published on the Releases page.
- Custom JS (Settings) runs inside the SoundCloud page with your signed-in session. Only paste code you trust.

The security design is described in the README under
[How the app is locked down](README.md#how-the-app-is-locked-down).

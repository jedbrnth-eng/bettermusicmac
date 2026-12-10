# AGENTS.md

BetterMusicMac: an Electron (castlabs build) SoundCloud desktop client for macOS, forked from BetterSoundCloud.
A shell page hosts a `<webview>` of soundcloud.com; features are plugins injected into that page.

## Commands (Node >= 22.12)
- Install: `npm ci` (also fetches the Electron runtime; npm warnings are expected)
- Unit tests: `npm test` (plain Node, no window; this is what CI runs)
- End-to-end: `npm run test:e2e` (launches the real app with a throwaway profile; windows open briefly)
- Dependency audit: `npm audit --omit=dev` (from CI, not run locally)
- Run without touching the real profile: `npm start -- -- --user-data-dir=/tmp/tunely-test --use-mock-keychain` (from README, not run locally)
- Package: `npm run package` -> `dist/BetterMusicMac-darwin-arm64/BetterMusicMac.app` (from README, not run locally)

## Verify a change
1. `npm test` and `npm run test:e2e`, exit code 0 (read the exit code, not a piped tail).
2. Plugin changes: add a vm-loaded test of the REAL plugin file with a tiny fake DOM
   (pattern: `test/audiofx-plugin.test.js`). Guest preload: `test/guest-preload-bus.test.js`.
3. Visual/page changes: drive the real `main.js` with a throwaway `--user-data-dir`, find the `webview`
   webContents, probe with `executeJavaScript`, screenshot with `capturePage()` and look at it
   (pattern: `test/e2e/shell-harness.cjs`).
4. `session-persist` "popup navigation header UA" can fail once under load; rerun before blaming a change.

## Layout
- `main.js`, `src/main/`: Electron main process (windows, menu, downloads, Last.fm, Discord)
- `src/shell/`, `app/`: settings window ("shell") and its preload; `app/index.html` hosts the webview
- `src/guest/`: the small preload that runs in the SoundCloud view
- `plugins/`: scripts injected into the SoundCloud page
- `core/`: pure logic shared by the above, covered by `test/`
- `themes/`: theme CSS, inserted with `webview.insertCSS`
- `test/e2e/`: harness-driven Electron tests
- `scripts/`: build helpers (ad-hoc signing, DMG, Electron download check)

## Rules
- The SoundCloud page and the shell never get Node.js access. Why: the page runs untrusted remote code.
- Text from SoundCloud pages goes in with `textContent`, never as HTML. Why: page data is untrusted.
- No new network requests unless the README privacy table lists them. Why: that table is the privacy promise.
- Never unlock Go+ tracks, strip DRM or save a preview as the full song. Why: CONTRIBUTING rule (licences, terms).
- Pure logic goes in `core/` with a test that fails without the change. Why: it is testable in plain Node.
- New source files start with `// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0`. Why: `npm test` checks it.
- Commit with `git commit -s`. Why: CONTRIBUTING requires a DCO sign-off.
- Never edit or read the live profile `~/Library/Application Support/Tunely`; test with `--user-data-dir`.
  Why: it holds the signed-in session, and a second instance fights it for the profile lock.
- Keep the signing identity and bundle id unchanged when packaging. Why: cookies are keychain-encrypted;
  a changed identity signs the user out.
- Signed-in SoundCloud pages render in a full-page iframe, unlike signed-out probes. Why: a fix verified only
  signed out can be wrong; overlays must be `position:fixed` on `<html>` at a top z-index.

Learned something durable about this repo? Add one line here in your PR.

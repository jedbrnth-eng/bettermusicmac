# Contributing to BetterMusicMac

Thanks for wanting to help. BetterMusicMac is a small project run by one person, so replies can take a few days.

## Reporting a bug

Open an issue with:

- what you did, what you expected and what happened instead
- your macOS version and Mac model (Apple silicon or Intel)
- the BetterMusicMac version (**BetterMusicMac → About**, or `package.json` if you built it)
- whether you were signed in to SoundCloud (the page layout differs)
- the theme you were using

Most bugs come from SoundCloud changing its pages. A screenshot helps a lot. Please check there is no track name,
account name or private message in it that you don't want public.

Security problems: do not open a public issue. See [SECURITY.md](SECURITY.md).

## Building and testing

You need a Mac and Node.js 22.12 or newer.

```sh
npm ci
npm test            # unit tests, about 5 seconds, no window opens
npm run test:e2e    # launches the real app with a throwaway profile
npm start
```

To run the app without touching your real profile:

```sh
npm start -- -- --user-data-dir=/tmp/tunely-test --use-mock-keychain
```

`--use-mock-keychain` stops a test build from asking for your keychain. Without it, a packaged build that finds an
existing "Tunely Safe Storage" keychain item waits at launch, with no window, until you answer the macOS prompt.

## Pull requests

- One change per pull request, with a short description of the problem it solves.
- Add a test that fails without your change. Pure logic lives in `core/` so it can be tested in plain Node.
- `npm test` must pass with 0 failures.
- Say what you did not test.
- No secrets, tokens or personal paths in code, commits or screenshots.

## Where things are

| Folder | What it holds |
|---|---|
| `main.js`, `src/main/` | Electron main process: windows, menu, downloads, Last.fm, Discord |
| `src/shell/`, `app/` | The settings window ("shell") and its preload |
| `src/guest/` | The small preload that runs in the SoundCloud view |
| `plugins/` | Scripts injected into the SoundCloud page |
| `core/` | Pure logic shared by the above, covered by `test/` |
| `themes/` | Theme CSS |
| `scripts/` | Build helpers |

## Rules the code keeps

- The SoundCloud page and the shell never get Node.js access.
- No feature makes network requests of its own unless the README's privacy table lists it.
- BetterMusicMac never unlocks Go+ tracks, strips DRM, or saves a preview as the full song.
- Text from SoundCloud pages is untrusted: it is set with `textContent`, never as HTML.

## Licence and sign-off

BetterMusicMac is licensed under the PolyForm Noncommercial License 1.0.0 (`PolyForm-Noncommercial-1.0.0`, full text in
[LICENSE](LICENSE)): free to use, modify and share for noncommercial purposes.

By submitting a contribution you agree to two things:

1. Your contribution is licensed under BetterMusicMac's licence, the same terms everyone gets.
2. The maintainer may also offer the project, including your contribution, under other terms.

You keep the copyright in what you wrote. Nothing is signed over.

Why the second point: without it, the maintainer could never grant anyone a commercial exception or move the
project to a different licence later, because every past contributor would have to be found and asked first.

How to agree: add a sign-off line to each commit with `git commit -s`. It adds

```
Signed-off-by: Your Name <you@example.com>
```

which says you wrote the change, or have the right to submit it, as described in the
[Developer Certificate of Origin](https://developercertificate.org), and that you agree to the two points above.

New source files start with the line `// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0` (`npm test` checks
this). Contributors are credited in the README. The project's name and icon are covered separately in
[TRADEMARKS.md](TRADEMARKS.md).

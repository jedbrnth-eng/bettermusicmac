# Screenshots

All pictures are captures of the real app, taken with a throwaway profile (signed out of SoundCloud, no account
data), window 1280x800, scaled to 1600 px wide. Commenter names and avatars on the waveform are hidden so other
people are not in the pictures. Nothing in the app UI is mocked.

| File | What | How |
|---|---|---|
| `main-liquid-glass.png`, `main-liquid-glass-light.png` | Main window with the sidebar, Glass Dark / Glass Light, a public track playing (muted) | `test/e2e/sidebar-harness.cjs` |
| `main-graphite.png`, `main-tty.png` | Main window, Graphite / TTY | `test/e2e/shots-harness.cjs` (`SHOT_THEMES=graphite,tty SHOT_VIEWS=main`) |
| `mini-player.png` | Mini-player, Glass Dark | `test/e2e/shots-harness.cjs` (`SHOT_VIEWS=mini`) |
| `themes.png`, `preferences.png`, `lastfm.png` | Settings sections, Glass Dark | Settings opened at that section |
| `stats.png` | Listening Stats with **made-up sample data** (fictional artists and tracks) | Settings opened at Listening Stats |

To retake the harness shots (opens a BetterMusicMac window for a few minutes):

```sh
E2E_PROFILE="$(mktemp -d)" E2E_OUT=/tmp/shots.json SHOT_DIR=/tmp/shots \
SHOT_THEMES=liquid-glass,graphite,tty SHOT_VIEWS=main,preferences,themes,mini \
  node_modules/.bin/electron test/e2e/shots-harness.cjs
```

SoundCloud sometimes shows signed-out visitors a sign-in sheet instead of playing; retake the main-window shots
later if that happens.

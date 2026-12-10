#!/usr/bin/env bash
# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Wrap the packaged .app in a compressed DMG (macOS only). Run `npm run package` first.
set -euo pipefail
cd "$(dirname "$0")/.."
APP="$(ls -d dist/*-darwin-*/"BetterMusicMac.app" | head -1)"
VER="$(node -p "require('./package.json').version")"
ARCH="$(basename "$(dirname "$APP")" | sed 's/.*darwin-//')"
OUT="dist/BetterMusicMac-${VER}-${ARCH}.dmg"
STAGE="$(mktemp -d)"
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
rm -f "$OUT"
hdiutil create -volname "BetterMusicMac" -srcfolder "$STAGE" -ov -format UDZO "$OUT" >/dev/null
rm -rf "$STAGE"
echo "$OUT"

#!/usr/bin/env bash
# Signs the stapled DMG with the updater key (TAURI_SIGNING_PRIVATE_KEY and its
# _PASSWORD) and verifies the detached signature. Stapling rewrites the DMG, so
# it runs after that and before publish-macos-release.sh, which refuses a DMG
# without one. release-macos.yml and `dev mac` both call this one copy
set -euo pipefail
cd "$(dirname "$0")/.."
VER=$(grep -oE "[0-9]+\.[0-9]+\.[0-9]+" ../web/src/version.ts | head -1)
DMG="src-tauri/target/universal-apple-darwin/release/bundle/dmg/PrivacyNotes_${VER}_universal.dmg"
[ -f "$DMG" ] || { echo "FATAL: missing $DMG. Build and staple it first." >&2; exit 1; }
pnpm tauri signer sign --app-version "$VER" "$DMG"
base64 --decode < "$DMG.sig" > "$DMG.minisig"
node scripts/verify-minisig.mjs "$DMG" "$DMG.minisig" --version "$VER"

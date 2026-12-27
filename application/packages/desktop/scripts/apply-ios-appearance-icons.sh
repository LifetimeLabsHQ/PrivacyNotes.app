#!/usr/bin/env bash
# Post-init iOS fixup, run AFTER `tauri ios init` (gen/apple is regenerated and
# gitignored, so this must re-run after every init): swaps the iOS app icon to a
# single 1024px icon with Light / Dark / Tinted appearance variants, because
# `tauri icon` only generates the light one.
#
# The iOS bundle registers NO app-owned sign-in scheme (`privacynotes://` is
# banned so OAuth returns stay bound to verified https Universal Links).
# The only scheme registered is `otpauth` (inbound-only 2FA QR handoff from
# the iOS Camera), routed exclusively to useTotpDeepLinks.
#
# Run from packages/desktop:
#   bash scripts/apply-ios-appearance-icons.sh
#
# Safe to re-run. Requires the iOS project to already exist (gen/apple).

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$HERE/src-tauri/icons/ios-appearances"
DEST="$HERE/src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset"

if [ ! -d "$HERE/src-tauri/gen/apple" ]; then
  echo "ERROR: src-tauri/gen/apple not found. Run 'pnpm tauri ios init' first." >&2
  exit 1
fi

mkdir -p "$DEST"
# Remove Tauri's multi-size icons + manifest so only our appearance set remains.
rm -f "$DEST"/*.png "$DEST"/Contents.json

cp "$SRC/AppIcon-light-1024.png"  "$DEST/"
cp "$SRC/AppIcon-dark-1024.png"   "$DEST/"
cp "$SRC/AppIcon-tinted-1024.png" "$DEST/"
cp "$SRC/Contents.json"           "$DEST/"

echo "Applied Light/Dark/Tinted app icons to:"
echo "  $DEST"

# Alternate iOS app icons (#1154), built by `scripts/make-alt-icons.py`.
# Copied beside AppIcon.appiconset and declared in project.yml via
# ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES so Xcode emits CFBundleAlternateIcons
# in Info.plist automatically.
ALT_IOS_SRC="$HERE/src-tauri/icons/alt/ios"
XCASSETS="$HERE/src-tauri/gen/apple/Assets.xcassets"
ALT_ICON_NAMES=""
if [ -d "$ALT_IOS_SRC" ]; then
  rm -rf "$XCASSETS"/AppIcon-*.appiconset
  for iconset in "$ALT_IOS_SRC"/AppIcon-*.appiconset; do
    [ -d "$iconset" ] || continue
    name="$(basename "$iconset" .appiconset)"
    cp -R "$iconset" "$XCASSETS/"
    ALT_ICON_NAMES="${ALT_ICON_NAMES:+$ALT_ICON_NAMES }$name"
  done
  echo "Applied alternate iOS app icons to $XCASSETS."
fi

# Apple's privacy manifest. It MUST sit at the bundle root: dropping the file in
# the target's source directory does nothing (xcodegen ignores unknown types
# there), and gen/apple/assets is a folder reference, so anything inside it lands
# in PrivacyNotes.app/assets/ where Apple never looks. The only placement that
# works is an explicit resource entry in project.yml - which Tauri regenerates
# whenever gen/apple is deleted, hence this block.
GEN="$HERE/src-tauri/gen/apple"
cp "$HERE/src-tauri/PrivacyInfo.xcprivacy" "$GEN/PrivacyInfo.xcprivacy"
SPEC_CHANGED=0

# Backup exclusion for Library/WebKit and the app group's ShareInbox. A fresh
# `tauri ios init` wipes privacynotes_iOS/, so keep the canonical source beside
# this script and copy it back before xcodegen scans the target folder.
mkdir -p "$GEN/privacynotes_iOS"
if [ ! -f "$GEN/privacynotes_iOS/BackupExclusion.m" ] || \
   { [ -f "$GEN/privacynotes.xcodeproj/project.pbxproj" ] && ! grep -q "BackupExclusion.m" "$GEN/privacynotes.xcodeproj/project.pbxproj"; }; then
  SPEC_CHANGED=1
fi
cp "$HERE/scripts/ios-BackupExclusion.m" "$GEN/privacynotes_iOS/BackupExclusion.m"
echo "Restored BackupExclusion.m in $GEN/privacynotes_iOS."
if ! grep -q "PrivacyInfo.xcprivacy" "$GEN/project.yml"; then
  python3 - "$GEN/project.yml" <<'PYEOF'
import sys
p = sys.argv[1]
s = open(p).read()
anchor = "      - path: LaunchScreen.storyboard\n"
add = "      - path: PrivacyInfo.xcprivacy\n        buildPhase: resources\n"
if anchor not in s:
    sys.exit("apply-ios-appearance-icons: project.yml anchor not found; "
             "Tauri changed its template, re-derive the resource entry by hand")
open(p, "w").write(s.replace(anchor, anchor + add, 1))
PYEOF
  SPEC_CHANGED=1
  echo "Registered PrivacyInfo.xcprivacy as a bundle resource."
else
  echo "PrivacyInfo.xcprivacy already registered in project.yml, skipping."
fi

# The Externals folder holds the Rust library per configuration. Tauri's
# template lists it as a plain source folder, so xcodegen copies every
# libapp.a it finds there into the bundle as a resource, and Xcode refuses
# the build as soon as a debug and a release artifact both exist. A fresh
# init never sees that, because the wipe empties the folder; every later
# xcodegen run does. `buildPhase: none` keeps the folder in the navigator
# and out of every build phase; the library is linked through
# LIBRARY_SEARCH_PATHS.
if ! grep -q "buildPhase: none" "$GEN/project.yml"; then
  python3 - "$GEN/project.yml" <<'PYEOF'
import sys
p = sys.argv[1]
s = open(p).read()
anchor = "      - path: Externals\n"
add = "        buildPhase: none\n"
if anchor not in s:
    sys.exit("apply-ios-appearance-icons: project.yml Externals entry not found; "
             "Tauri changed its template, re-derive the entry by hand")
open(p, "w").write(s.replace(anchor, anchor + add, 1))
PYEOF
  SPEC_CHANGED=1
  echo "Took the Externals folder out of every build phase."
else
  echo "Externals already carries buildPhase: none, skipping."
fi

# The share extension target, and the app's dependency on it, which is what
# embeds the extension in the app. Tauri's template knows neither, so a fresh
# init drops both; the sources stay in src-tauri/ios-share, outside gen/.
if ! grep -q "privacynotes_Share:" "$GEN/project.yml"; then
  python3 - "$GEN/project.yml" "$HERE/src-tauri/ios-share/target.yml" <<'PYEOF'
import sys
p, frag = sys.argv[1], sys.argv[2]
s = open(p).read()
anchor = "    dependencies:\n      - framework: libapp.a\n"
# The fragment is appended, so `targets:` must be the last top-level key.
top = [l for l in s.splitlines() if l and not l[0].isspace()]
if anchor not in s or not top or top[-1] != "targets:":
    sys.exit("apply-ios-appearance-icons: project.yml dependencies anchor not found; "
             "Tauri changed its template, re-derive the share target by hand")
s = s.replace(anchor, "    dependencies:\n      - target: privacynotes_Share\n      - framework: libapp.a\n", 1)
open(p, "w").write(s.rstrip("\n") + "\n" + open(frag).read())
PYEOF
  SPEC_CHANGED=1
  echo "Added the share extension target."
else
  echo "Share extension target already in project.yml, skipping."
fi

# AppIntent metadata is extracted from the app and extension targets, not libapp.a.
WIDGETS="$HERE/src-tauri/ios-widgets"
if ! grep -q "privacynotes_Widgets:" "$GEN/project.yml"; then
  python3 - "$GEN/project.yml" "$WIDGETS/target.yml" <<'PYEOF'
import sys
p, fragment = sys.argv[1:]
spec = open(p).read()
top = [line for line in spec.splitlines() if line and not line[0].isspace()]
if top[-1] != 'targets:' or '  privacynotes_iOS:\n' not in spec:
    sys.exit("apply-ios-appearance-icons: unexpected iOS targets")
before, host = spec.split('  privacynotes_iOS:\n', 1)
for anchor, insertion in [
    ('      - path: LaunchScreen.storyboard\n', """      - path: ../../ios-widgets/Host
      - path: ../../ios-widgets/Shared
        excludes: [Package.swift, Tests, .build]
      - path: ../../ios-widgets
        includes: ["*.lproj/**"]
"""),
    ('        ENABLE_BITCODE: false\n', '        SWIFT_VERSION: "5.0"\n'),
    ('      - framework: libapp.a\n', """      - target: privacynotes_Widgets
      - sdk: AppIntents.framework
      - sdk: WidgetKit.framework
      - sdk: SwiftUI.framework
"""),
]:
    if anchor not in host:
        sys.exit("apply-ios-appearance-icons: missing widget anchor " + anchor)
    host = host.replace(anchor, insertion + anchor, 1)
open(p, "w").write(before + '  privacynotes_iOS:\n' + host.rstrip('\n') + '\n' + open(fragment).read())
PYEOF
  SPEC_CHANGED=1
fi
PBX="$GEN/privacynotes.xcodeproj/project.pbxproj"
for f in "$WIDGETS"/{Shared,Host,Extension}/*.swift "$WIDGETS"/*.lproj/Localizable.strings; do
  [ -f "$f" ] || continue
  name="$(basename "$f")"
  [ "$name" = Package.swift ] && continue
  if [ ! -f "$PBX" ] || ! grep -Fq "$name" "$PBX" || \
     { [ "$name" = Localizable.strings ] && [ "$f" -nt "$PBX" ]; }; then
    SPEC_CHANGED=1
    break
  fi
done

# The AutoFill Credential Provider extension (iOS passwords, 2FA, passkeys).
# Enabled by default; set PN_ENABLE_PHONE_AUTOFILL=0 to strip the extension
# target and entitlements.
if [ "${PN_ENABLE_PHONE_AUTOFILL:-1}" = "1" ]; then
  if ! grep -q "privacynotes_AutoFill:" "$GEN/project.yml"; then
    python3 - "$GEN/project.yml" "$HERE/src-tauri/ios-autofill/target.yml" <<'PYEOF'
import sys
p, frag = sys.argv[1], sys.argv[2]
s = open(p).read()
anchor = "      - framework: libapp.a\n"
top = [l for l in s.splitlines() if l and not l[0].isspace()]
if anchor not in s or not top or top[-1] != "targets:":
    sys.exit("apply-ios-appearance-icons: project.yml libapp.a anchor not found; "
             "Tauri changed its template, re-derive the autofill target by hand")
s = s.replace(anchor, "      - target: privacynotes_AutoFill\n      - framework: libapp.a\n", 1)
open(p, "w").write(s.rstrip("\n") + "\n" + open(frag).read())
PYEOF
    SPEC_CHANGED=1
    echo "Added the AutoFill Credential Provider extension target."
  else
    echo "AutoFill extension target already in project.yml, skipping."
    if [ -f "$GEN/privacynotes.xcodeproj/project.pbxproj" ]; then
      for f in "$HERE/src-tauri/ios-autofill"/*.swift "$HERE/src-tauri/ios-autofill/Core/Sources/PhoneAutofillCore"/*.swift \
               "$HERE/src-tauri/ios-autofill/Core/Sources/PhoneAutofillCore/Resources/phone-suffixes.txt" \
               "$HERE/src-tauri/ios-autofill/Core/Sources/PhoneAutofillCore/Resources/bip39-en.txt"; do
        [ -f "$f" ] || continue
        if ! grep -q "$(basename "$f")" "$GEN/privacynotes.xcodeproj/project.pbxproj"; then
          SPEC_CHANGED=1
        fi
      done
    fi
  fi
else
  if grep -q "privacynotes_AutoFill\|AutoFill Credential Provider extension" "$GEN/project.yml"; then
    python3 - "$GEN/project.yml" <<'PYEOF'
import re, sys
p = sys.argv[1]
s = open(p).read()
s = s.replace("      - target: privacynotes_AutoFill\n", "")
# Strip only the privacynotes_AutoFill target block (up to the next 2-space target key or EOF),
# preserving any target defined after it.
pattern = re.compile(
    r"\n(?:  # The AutoFill Credential Provider extension[^\n]*\n(?:  #[^\n]*\n)*)?  privacynotes_AutoFill:\n(?:(?:    .*|[ \t]*)\n)*",
)
s = pattern.sub("\n", s)
open(p, "w").write(s)
PYEOF
    SPEC_CHANGED=1
    echo "Removed the AutoFill Credential Provider extension target (PN_ENABLE_PHONE_AUTOFILL != 1)."
  fi
fi

# Register every alternate AppIcon-*.appiconset with Xcode's asset catalog
# compiler (exact Signal-iOS pattern). Xcode then writes CFBundleAlternateIcons
# into the compiled Info.plist automatically.
if [ -n "$ALT_ICON_NAMES" ]; then
  if python3 - "$GEN/project.yml" "$ALT_ICON_NAMES" <<'PYEOF'
import re, sys
p, names = sys.argv[1], sys.argv[2]
s = open(p).read()
line = f'        ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES: "{names}"\n'
pat = re.compile(r'^        ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES:.*\n', re.M)
if pat.search(s):
    new_s = pat.sub(line, s, count=1)
    if new_s == s:
        sys.exit(0)
    open(p, "w").write(new_s)
    sys.exit(2)
anchor = "        ENABLE_BITCODE: false\n"
if anchor not in s:
    sys.exit("apply-ios-appearance-icons: project.yml ENABLE_BITCODE anchor not found")
open(p, "w").write(s.replace(anchor, anchor + line, 1))
sys.exit(2)
PYEOF
  then
    echo "Alternate iOS app icons already registered in project.yml, skipping."
  else
    rc=$?
    if [ "$rc" -eq 2 ]; then
      SPEC_CHANGED=1
      echo "Registered alternate iOS app icons in project.yml."
    else
      exit "$rc"
    fi
  fi
fi

# project.yml is only read by xcodegen, and Tauri already ran it during init -
# so an edit above is invisible until xcodegen runs again. Do it here rather
# than making the caller remember a second init. xcodegen blanks the main
# entitlements file and strips Tauri's merged Info.plist keys, so preserve both
# across it when they already exist.
if [ "$SPEC_CHANGED" = 1 ]; then
  ENT="$GEN/privacynotes_iOS/privacynotes_iOS.entitlements"
  ENT_BAK=""
  if [ -f "$ENT" ] && grep -q "<key>" "$ENT"; then
    ENT_BAK="$(mktemp)"
    cp "$ENT" "$ENT_BAK"
  fi
  INFO="$GEN/privacynotes_iOS/Info.plist"
  INFO_BAK=""
  if [ -f "$INFO" ] && grep -q "<key>CFBundleLocalizations</key>" "$INFO"; then
    INFO_BAK="$(mktemp)"
    cp "$INFO" "$INFO_BAK"
  fi
  (cd "$GEN" && xcodegen generate --spec project.yml >/dev/null)
  if [ -n "$ENT_BAK" ]; then
    cp "$ENT_BAK" "$ENT"
    rm -f "$ENT_BAK"
  fi
  if [ -n "$INFO_BAK" ]; then
    cp "$INFO_BAK" "$INFO"
    rm -f "$INFO_BAK"
  fi
  echo "Regenerated the Xcode project from the patched spec."
fi

ENT="$GEN/privacynotes_iOS/privacynotes_iOS.entitlements"
if [ -f "$ENT" ]; then
  if [ "${PN_ENABLE_PHONE_AUTOFILL:-1}" = "1" ]; then
    python3 - "$ENT" <<'PYEOF'
import plistlib, sys
p = sys.argv[1]
with open(p, "rb") as f:
    d = plistlib.load(f)
d["com.apple.developer.authentication-services.autofill-credential-provider"] = True
d["keychain-access-groups"] = [
    "$(AppIdentifierPrefix)app.privacynotes",
    "$(AppIdentifierPrefix)app.privacynotes.fill",
]
with open(p, "wb") as f:
    plistlib.dump(d, f, sort_keys=False)
PYEOF
  else
    python3 - "$ENT" <<'PYEOF'
import plistlib, sys
p = sys.argv[1]
with open(p, "rb") as f:
    d = plistlib.load(f)
changed = False
for k in ("com.apple.developer.authentication-services.autofill-credential-provider", "keychain-access-groups"):
    if k in d:
        del d[k]
        changed = True
if changed:
    with open(p, "wb") as f:
        plistlib.dump(d, f, sort_keys=False)
PYEOF
  fi

  # Phone Health Sync (HealthKit) entitlement: enabled by default; set
  # PN_ENABLE_HEALTH_SYNC=0 to strip.
  python3 - "$ENT" "${PN_ENABLE_HEALTH_SYNC:-1}" <<'PYEOF'
import plistlib, sys
p, flag = sys.argv[1], sys.argv[2]
with open(p, "rb") as f:
    d = plistlib.load(f)
changed = False
if flag == "1":
    if d.get("com.apple.developer.healthkit") is not True:
        d["com.apple.developer.healthkit"] = True
        changed = True
else:
    if "com.apple.developer.healthkit" in d:
        del d["com.apple.developer.healthkit"]
        changed = True
if changed:
    with open(p, "wb") as f:
        plistlib.dump(d, f, sort_keys=False)
PYEOF
fi

INFO="$GEN/privacynotes_iOS/Info.plist"
if [ -f "$INFO" ]; then
  python3 - "$INFO" "${PN_ENABLE_PHONE_AUTOFILL:-1}" <<'PYEOF'
import plistlib, sys
p, flag = sys.argv[1], sys.argv[2]
with open(p, "rb") as f:
    d = plistlib.load(f)
key = "PNKeychainFillGroup"
val = "$(AppIdentifierPrefix)app.privacynotes.fill"
# iOS 26 Credential Exchange import arrives as a user activity (build.rs mirror).
activity_key = "NSUserActivityTypes"
activity_val = ["ASCredentialExchangeActivity", "ASCredentialExchangeActivityType"]
changed = False
if flag == "1":
    if d.get(key) != val:
        d[key] = val
        changed = True
    if d.get(activity_key) != activity_val:
        d[activity_key] = activity_val
        changed = True
else:
    if key in d:
        del d[key]
        changed = True
    if activity_key in d:
        del d[activity_key]
        changed = True
if changed:
    with open(p, "wb") as f:
        plistlib.dump(d, f, sort_keys=False)
PYEOF
  python3 - "$INFO" "${PN_ENABLE_HEALTH_SYNC:-1}" <<'PYEOF'
import plistlib, sys
p, flag = sys.argv[1], sys.argv[2]
with open(p, "rb") as f:
    d = plistlib.load(f)
# Apple's App Store validator (ITMS-90683) requires both HealthKit purpose
# strings whenever requestAuthorization(toShare:read:) is linked, even when
# toShare is always nil (read-only).
entries = {
    "NSHealthShareUsageDescription": (
        "PrivacyNotes reads the health metrics you choose to fill your daily journal trackers. "
        "Your health data is encrypted on your device and is never shared."
    ),
    "NSHealthUpdateUsageDescription": (
        "PrivacyNotes only reads the health metrics you choose to fill your daily journal trackers "
        "and does not write data to Apple Health. Your health data is encrypted on your device and is never shared."
    ),
}
changed = False
if flag == "1":
    for key, desc in entries.items():
        if d.get(key) != desc:
            d[key] = desc
            changed = True
else:
    for key in entries:
        if key in d:
            del d[key]
            changed = True
if changed:
    with open(p, "wb") as f:
        plistlib.dump(d, f, sort_keys=False)
PYEOF
  # Inbound-only `otpauth` URL scheme for iOS Camera 2FA QR handoff.
  # Never add `privacynotes` here: OAuth returns stay on https Universal Links.
  python3 - "$INFO" <<'PYEOF'
import plistlib, sys
p = sys.argv[1]
with open(p, "rb") as f:
    d = plistlib.load(f)
want = [{
    "CFBundleTypeRole": "Editor",
    "CFBundleURLName": "app.privacynotes.otpauth",
    "CFBundleURLSchemes": ["otpauth"],
}]
if d.get("CFBundleURLTypes") != want:
    d["CFBundleURLTypes"] = want
    with open(p, "wb") as f:
        plistlib.dump(d, f, sort_keys=False)
PYEOF
fi

echo "Rebuild with 'pnpm ios:dev' or in Xcode to see the changes."

#!/bin/sh
# Builds "Jeff (neu).app" into ~/Applications from the Electron in app/node_modules: no download, no
# packager. The app loads the web app from the Jeff server (JEFF_URL, default http://127.0.0.1:4410).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="${JEFF_APP_NAME:-Jeff (neu)}"
DIR="${JEFF_APP_DIR:-$HOME/Applications}" # JEFF_APP_DIR: build elsewhere (a test build beside a running Jeff)
DEST="$DIR/$NAME.app"
SRC="$ROOT/app/node_modules/electron/dist/Electron.app"
[ -d "$SRC" ] || { echo "run: pnpm --dir app install --ignore-workspace" >&2; exit 1; }

rm -rf "$DEST"
mkdir -p "$DIR"
cp -R "$SRC" "$DEST"
R="$DEST/Contents/Resources"
rm -f "$R/default_app.asar"
mkdir -p "$R/app"
cp "$ROOT"/app/*.cjs "$ROOT/app/icon.png" "$R/app/"
printf '{ "name": "jeff-app", "productName": "Jeff", "main": "main.cjs" }\n' > "$R/app/package.json"
cp "$ROOT/app/icon.icns" "$R/electron.icns"

P="$DEST/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleName $NAME" "$P"
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName $NAME" "$P" 2>/dev/null || /usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string $NAME" "$P"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier com.mosesgdev.jeff" "$P"
# jeff:// links (the native Mac launcher in mac/ opens sessions and Bereiche in this window, app/main.cjs).
/usr/libexec/PlistBuddy -c "Delete :CFBundleURLTypes" "$P" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes array" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes:0 dict" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes:0:CFBundleURLName string Jeff" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes array" "$P"
/usr/libexec/PlistBuddy -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string jeff" "$P"

# Notices are banners: they go away by themselves (Alex, 19 Dec); one that is over is closed by the app.
/usr/libexec/PlistBuddy -c "Delete :NSUserNotificationAlertStyle" "$P" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :NSUserNotificationAlertStyle string banner" "$P"

# The bundle changed, so Electron's signature no longer matches: sign it again. With a real certificate when one
# is in the keychain: 1Password's autofill for Mac apps (⌘\, the way Jeff's browser gets 1Password, ARCHITECTURE.md
# "Browser") refuses an app without a Team ID ("app bundle has no team id"), and a stable signature keeps Keychain
# and privacy grants across rebuilds. The identity: JEFF_SIGN_IDENTITY, else one of the team in ios/Local.xcconfig
# (DEVELOPMENT_TEAM; Developer ID before Apple Development before Apple Distribution). None: ad hoc, no 1Password.
IDENTITY="${JEFF_SIGN_IDENTITY:-}"
if [ -z "$IDENTITY" ] && [ -f "$ROOT/ios/Local.xcconfig" ]; then
  TEAM="$(sed -n 's/^DEVELOPMENT_TEAM *= *\([A-Z0-9]*\).*/\1/p' "$ROOT/ios/Local.xcconfig" | head -1)"
  if [ -n "$TEAM" ]; then
    IDS="$(security find-identity -v -p codesigning 2>/dev/null | grep "($TEAM)\"" || true)"
    for KIND in "Developer ID Application" "Apple Development" "Apple Distribution"; do
      IDENTITY="$(printf '%s\n' "$IDS" | grep "\"$KIND:" | head -1 | awk '{print $2}')"
      [ -n "$IDENTITY" ] && break
    done
  fi
fi
if [ -n "$IDENTITY" ] && codesign --force --deep --timestamp=none --sign "$IDENTITY" "$DEST" >/dev/null 2>&1; then
  echo "signed: $(codesign -dv "$DEST" 2>&1 | sed -n 's/^TeamIdentifier=//p')" >&2
else
  echo "signed ad hoc (no certificate): 1Password cannot fill in Jeff's browser" >&2
  codesign --force --deep --sign - "$DEST" >/dev/null 2>&1
fi
touch "$DEST"
echo "$DEST"

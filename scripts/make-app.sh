#!/bin/sh
# Builds "Jeff (neu).app" into ~/Applications from the Electron in app/node_modules: no download, no
# packager. The app loads the web app from the Jeff server (JEFF_URL, default http://127.0.0.1:4410).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="${JEFF_APP_NAME:-Jeff (neu)}"
DEST="$HOME/Applications/$NAME.app"
SRC="$ROOT/app/node_modules/electron/dist/Electron.app"
[ -d "$SRC" ] || { echo "run: pnpm --dir app install --ignore-workspace" >&2; exit 1; }

rm -rf "$DEST"
mkdir -p "$HOME/Applications"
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

# The bundle changed, so Electron's signature no longer matches: sign it again, ad hoc, for this Mac.
codesign --force --deep --sign - "$DEST" >/dev/null 2>&1
touch "$DEST"
echo "$DEST"

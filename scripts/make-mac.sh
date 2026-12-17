#!/bin/sh
# Builds the native Mac launcher (mac/, Swift) in Release and puts it at ~/Applications/Jeff Launcher.app. Does not
# start it. Signed with the first "Apple Development" (or "Developer ID Application") identity in the keychain, so the
# Accessibility grant survives rebuilds; ad hoc if there is none. JEFF_MAC_SIGN=<identity> picks one.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$HOME/Applications/Jeff Launcher.app"
cd "$ROOT/mac"
xcodegen generate -q
xcodebuild -project JeffLauncher.xcodeproj -scheme JeffLauncher -configuration Release -derivedDataPath build -destination 'generic/platform=macOS' \
  CODE_SIGNING_ALLOWED=NO build -quiet
APP="$ROOT/mac/build/Build/Products/Release/Jeff Launcher.app"
[ -d "$APP" ] || { echo "build missing: $APP" >&2; exit 1; }

ID="${JEFF_MAC_SIGN:-}"
if [ -z "$ID" ]; then
  ID="$(security find-identity -v -p codesigning 2>/dev/null | grep -E '"(Developer ID Application|Apple Development):' | head -1 | awk '{print $2}')"
fi
rm -rf "$DEST"
mkdir -p "$HOME/Applications"
cp -R "$APP" "$DEST"
if [ -n "$ID" ]; then
  codesign --force --deep --sign "$ID" "$DEST" >/dev/null
  echo "signed: $(codesign -dvv "$DEST" 2>&1 | grep '^Authority=' | head -1 | sed 's/Authority=//')"
else
  codesign --force --deep --sign - "$DEST" >/dev/null
  echo "signed ad hoc (Accessibility must be granted again after each build)"
fi
touch "$DEST"
echo "$DEST"

#!/bin/zsh
# Builds "Jeff Bildschirm" (screen/), signs it and puts it at ~/Applications/Jeff Bildschirm.app. It never starts it: the first
# start belongs to Alex, since macOS then asks him for the permissions.
# Always signed with the same Developer ID: macOS ties his permissions and the keychain item to that signature, so both outlive an
# update. Without one it stops, an ad hoc signature would lose them with every build. JEFF_SCREEN_SIGN=<identity> picks another,
# JEFF_SCREEN_DEST=<folder> another place.
set -eu
R="${0:A:h:h}"; D="${JEFF_SCREEN_DEST:-$HOME/Applications}"; A="$D/Jeff Bildschirm.app"
O="$(mktemp -d)"; trap 'rm -rf "$O"' EXIT
C="$R/ios/Jeff/Remote/Core"; S="$R/ios/Jeff/Remote/Stream"; B="$O/Jeff Bildschirm.app/Contents"
mkdir -p "$B/MacOS" "$B/Resources"
xcrun swiftc -O -swift-version 6 -parse-as-library -target arm64-apple-macos15.0 "$S"/{Noise,StreamWire,SecureLine,StreamPace}.swift "$C"/{ByteCoding,Tailnet,RemoteKey}.swift \
  "$R"/screen/Core/*.swift "$R"/screen/App/*.swift -o "$B/MacOS/JeffBildschirm"
cp "$R/app/icon.icns" "$B/Resources/icon.icns"
N="$(git -C "$R" rev-list --count HEAD)"
cat > "$B/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>dev.mosesgdev.jeff.screen</string>
<key>CFBundleName</key><string>Jeff Bildschirm</string>
<key>CFBundleDisplayName</key><string>Jeff Bildschirm</string>
<key>CFBundleExecutable</key><string>JeffBildschirm</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleVersion</key><string>$N</string>
<key>CFBundleDevelopmentRegion</key><string>de</string>
<key>LSMinimumSystemVersion</key><string>15.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
P
ID="${JEFF_SCREEN_SIGN:-$(security find-identity -v -p codesigning | grep '"Developer ID Application:' | head -1 | awk '{print $2}')}"
[[ -n "$ID" ]] || { echo "Keine Developer-ID-Signatur im Schlüsselbund, nichts gebaut." >&2; exit 1 }
codesign --force --options runtime --timestamp=none --sign "$ID" "$O/Jeff Bildschirm.app"
codesign --verify --strict "$O/Jeff Bildschirm.app"
# The permissions hang on this line: it must stay the same from build to build.
NEW="$(codesign -d -r- "$O/Jeff Bildschirm.app" 2>/dev/null)"
if [[ -d "$A" ]]; then
  [[ "$(codesign -d -r- "$A" 2>/dev/null)" == "$NEW" ]] || { echo "Andere Signatur als die installierte: die Freigaben gingen verloren. Abgebrochen." >&2; exit 1 }
fi
mkdir -p "$D"; rm -rf "$A"; ditto "$O/Jeff Bildschirm.app" "$A"
echo "ok: $A (Build $N), nicht gestartet"

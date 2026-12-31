#!/bin/zsh
# The program's window as pictures into <folder>, drawn without a window on the screen, and a check of its key table.
set -eu
R="${0:A:h:h}"; O="$(mktemp -d)"; trap 'rm -rf "$O"' EXIT; mkdir -p "$1"
xcrun swiftc -swift-version 6 -parse-as-library "$R"/ios/Jeff/Remote/Stream/{Noise,StreamWire,SecureLine,StreamPace}.swift "$R"/ios/Jeff/Remote/Core/{ByteCoding,Tailnet,RemoteKey}.swift \
  "$R"/screen/Core/*.swift "$R"/screen/App/{Model,SetupView}.swift "$R/screen/Test/Pictures.swift" -o "$O/p"
"$O/p" "$1"

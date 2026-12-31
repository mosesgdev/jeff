#!/bin/zsh
# The stream end to end without the Mac's screen, permissions or windows (screen/Test). "tempo" measures slow ways instead.
set -eu
R="${0:A:h:h}"; O="${KEEP:-$(mktemp -d)}"; [[ -n "${KEEP:-}" ]] && mkdir -p "$O" || trap 'rm -rf "$O"' EXIT
C="$R/ios/Jeff/Remote/Core"
xcrun swiftc -O -D DEBUG -swift-version 6 -parse-as-library "$R"/ios/Jeff/Remote/Stream/{Noise,StreamWire,SecureLine,StreamPace,StreamDecoder,StreamClient}.swift \
  "$C"/{ByteCoding,Tailnet,RemoteScroll,TouchInterpreter,RemoteLink,RFBClient,RFBFrameBuffer,RFBPixelFormat,RFBZlibStream,ZRLEDecoder,AppleRSAAuthentication,MacLogin,LinkWatch,DisplaySplit,RemoteKey}.swift \
  "$R"/screen/Core/{Encoder,StreamServer,DeviceBook}.swift "$R/screen/Test/StreamTest.swift" -o "$O/t"
"$O/t" "$@"

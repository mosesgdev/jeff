#!/bin/sh
# Builds the app's Remote/Core with optimisation for this Mac and runs Bench/main.swift against the test server.
set -e
cd "$(dirname "$0")/.."
# BUILD = a folder to leave the program in. CORE and CLIENT name another state of Remote/Core (and of Bench/client.swift for it), to compare.
core=${CORE:-Jeff/Remote/Core}; client=${CLIENT:-Bench/client.swift}
if [ -n "$BUILD" ]; then out=$BUILD; mkdir -p "$out"; else out=$(mktemp -d); trap 'rm -rf "$out"' EXIT; fi
frameworks=$(xcrun --show-sdk-platform-path)/Developer/Library/Frameworks
libs=$(xcrun --show-sdk-platform-path)/Developer/usr/lib
xcrun swiftc -O -swift-version 6 -D DEBUG -enable-testing -parse-as-library -module-name Jeff -emit-module -emit-module-path "$out/Jeff.swiftmodule" -emit-library -o "$out/libJeff.dylib" "$core"/*.swift
xcrun swiftc -O -swift-version 5 -module-name Bench -I "$out" -L "$out" -lJeff -F "$frameworks" -I "$libs" -L "$libs" -Xlinker -rpath -Xlinker "$out" -Xlinker -rpath -Xlinker "$frameworks" -Xlinker -rpath -Xlinker "$libs" \
  Bench/main.swift "$client" JeffTests/Remote/FakeMac.swift JeffTests/Remote/SlowMac.swift JeffTests/Remote/ZRLEDecoderTests.swift -o "$out/bench"
[ -n "$BUILD" ] && exit 0 # only built, to run one way at a time
[ -n "$1" ] && ways="$*" || ways="50:10 50:5 50:2 150:10 150:5 150:2 300:10 300:5 300:2"
"$out/bench" parts
"$out/bench" head
# NOSCALE=1: a Mac that does not know the scaling message. Side by side: each has its own server, and they mostly wait.
for low in 0 1; do for w in $ways; do "$out/bench" "${w%:*}" "${w#*:}" $low > "$out/$low-$w" 2>&1 & done; done
wait
for low in 0 1; do for w in $ways; do cat "$out/$low-$w"; done; done

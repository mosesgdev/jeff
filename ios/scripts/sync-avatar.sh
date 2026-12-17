#!/bin/sh
# The iPhone shows the same 3D Jeff as the Mac app: web/src/ui/jeffAvatar.ts, rendered in a small web view.
# Run after changing jeffAvatar.ts: it copies the figure into the app's resources as plain JS.
set -e
cd "$(dirname "$0")/.."
sed -e '/^\/\/ @ts-nocheck/d' -e 's/^export const JAV=/window.JAV=/' ../web/src/ui/jeffAvatar.ts > Jeff/Resources/Avatar/jeffAvatar.js

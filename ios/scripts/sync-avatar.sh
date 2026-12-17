#!/bin/sh
# The iPhone shows the same 3D Jeff as the Mac app: web/src/ui/jeffAvatar.ts, rendered in a small web view
# (Jeff/Design/JeffAvatar.swift, page Jeff/Resources/Avatar/avatar.html). Run after changing jeffAvatar.ts:
# it copies the figure into the app's resources as plain JS. The stills (asset JeffStill) come from
# scripts/jeff-still.ts; run that too.
set -e
cd "$(dirname "$0")/.."
mkdir -p Jeff/Resources/Avatar
sed -e '/^\/\/ @ts-nocheck/d' -e 's/^export const JAV=/window.JAV=/' ../web/src/ui/jeffAvatar.ts > Jeff/Resources/Avatar/jeffAvatar.js

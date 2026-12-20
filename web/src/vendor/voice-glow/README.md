# voice-glow (vendored)

GPT Live's voice glow in the web app (`web/src/ui/ui.tsx`, `LiveGlow`). This is the published npm package
[`voice-glow`](https://www.npmjs.com/package/voice-glow) 0.5.0 by Jakub Antalik (MIT, see `LICENSE`), copied
unchanged from its `dist/` (`index.es.js` → `index.js`, `index.d.ts`) so the app gets the original look without a new
dependency. The iPhone app vendors the same library's SwiftUI port (`ios/Packages/VoiceGlowKit`).

To update: copy `dist/index.es.js` and `dist/index.d.ts` from a newer release over these files.

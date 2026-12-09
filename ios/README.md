# Jeff for iPhone

Native SwiftUI. The phone talks to Jeff's server on mini1 only (`/api/*` and the live stream `/api/live`),
never to Hermes, Buzz or Gmail directly, so every secret stays on mini1. Look and copy follow `../DESIGN.md`
and `../PRODUCT.md` (tokens in `Jeff/Design/Theme.swift`).

## Build and run (Simulator)

```bash
cd ios && xcodegen generate
xcodebuild -project Jeff.xcodeproj -scheme Jeff -sdk iphonesimulator -derivedDataPath build CODE_SIGNING_ALLOWED=NO build
```

In the Simulator the app reaches mini1 through the MacBook's tunnel (`http://127.0.0.1:4410`, `scripts/tunnel.sh`).

## On the iPhone

- **Connection:** Tailscale Serve on mini1 (tailnet only, never Funnel): `https://my-mini.my-tailnet.ts.net:4410`
  → `127.0.0.1:4410` (`tailscale serve --bg --https=4410 http://127.0.0.1:4410`). The server's guard
  (`server/core/devices.ts`, config `server.tailnet`) lets that door in only with the owner's Tailscale login
  plus a paired device token.
- **Pairing:** Mac app → user menu → "iPhone koppeln …" shows a 6-digit code (10 min, 5 tries). On the
  iPhone: Einstellungen → Code → Koppeln. The token lives in the Keychain and goes out as the `jeff_device`
  cookie. Paired devices: `GET /api/devices`, revoke with `DELETE /api/devices/:id` (Mac only).
- **Push:** APNs, sent from mini1 when a session turns "Braucht dich" or a person writes. Needs an APNs key
  and the bundle id `dev.mosesgdev.jeff` in Alex's Apple developer account: ask before touching it.

## What is in it

- Eingang: greeting with the exact count, "Braucht dich" (waiting and answered sessions), mail from people.
- Sessions (Hermes and T3): grouped by Braucht dich / Läuft / Fertig, live; reply, answer a question,
  Erlauben / Ablehnen a Hermes approval, Anhalten, Erledigt. Sessions are private: nothing posts to Buzz.
- Buzz: communities, channels, messages (read only for now).
- Mail: threads that need Alex, reading a thread (read only for now).
- GPT Live (waveform button in the Jeff composer): a spoken call with Jeff, like the web app on a phone.
  `Core/GPTLive.swift` sends a WebRTC offer to `/api/voice/live` (the OpenAI key stays on mini1), hands
  every delegation to Jeff's chat session and says his answer; `Views/LiveCall.swift` is the fullscreen
  view (five bars from WebRTC's audio levels, states, transcript, Stumm, Auflegen). WebRTC comes from the
  Swift package `stasel/WebRTC`. The call goes on with the screen locked or another app in front (background mode `audio`).

Next: session transcripts (T3 events stream, Hermes history), T3 approvals, Buzz composer and mail replies
(sent at once, no hold), pairing + Tailscale, push.

## TestFlight

Runs under the signing team's account **the signing team** (`ABCDE12345`). App Store Connect app id
`0000000000`, bundle id `dev.mosesgdev.jeff`. TestFlight only; nothing goes to App Store review without Alex.

- API key `ABC123DEFG` (1Password Hermes, "ASC API Key ABC123DEFG "): fetch at runtime
  with `agent-op`, delete afterwards. It has no cloud-signing right, so signing is manual.
- Distribution certificate `XYZ987ABCD` (until 2027-12-07), key + cert as PEM in 1Password Hermes item
  `<item>`. Profile "Jeff App Store" (`00000000-0000-0000-0000-000000000000`).
- Steps: bump `CURRENT_PROJECT_VERSION` → `xcodebuild archive` (Release, generic iOS, `-allowProvisioningUpdates`
  with the API key) → import the PEM into a temporary keychain (plus Apple WWDR G3) and put it in the search
  list → `xcodebuild -exportArchive` with manual signing (cert + profile above) →
  `xcrun altool --upload-app` (key temporarily in `~/.appstoreconnect/private_keys/`) → remove keychain and keys.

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

## On the iPhone (planned)

- **Connection:** Tailscale Serve on mini1 (tailnet only, never Funnel) in front of `127.0.0.1:4410`.
  The server guard accepts that door only with the owner's Tailscale identity plus a device token,
  paired once from the Mac app and kept in the iPhone's Keychain. The address goes in Einstellungen.
- **Push:** APNs, sent from mini1 when a session turns "Braucht dich" or a person writes. Needs an APNs key
  and the bundle id `dev.mosesgdev.jeff` in Alex's Apple developer account: ask before touching it.

## What is in it

- Eingang: greeting with the exact count, "Braucht dich" (waiting and answered sessions), mail from people.
- Sessions (Hermes and T3): grouped by Braucht dich / Läuft / Fertig, live; reply, answer a question,
  Erlauben / Ablehnen a Hermes approval, Anhalten, Erledigt. Sessions are private: nothing posts to Buzz.
- Buzz: communities, channels, messages (read only for now).
- Mail: threads that need Alex, reading a thread (read only for now).

Next: session transcripts (T3 events stream, Hermes history), T3 approvals, Buzz composer and mail replies
with the 8 s hold, pairing + Tailscale, push.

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

# Jeff for iPhone and iPad

Native SwiftUI. The phone talks to Jeff's server on mini1 only (`/api/*` and the live stream `/api/live`),
never to Hermes, Buzz or Gmail directly, so every secret stays on mini1. Look and copy follow `../DESIGN.md`
and `../PRODUCT.md` (tokens in `Jeff/Design/Theme.swift`).

## Build and run (Simulator)

```bash
cp ios/Local.example.xcconfig ios/Local.xcconfig   # once; fill in for device and TestFlight builds
cd ios && xcodegen generate
xcodebuild -project Jeff.xcodeproj -scheme Jeff -sdk iphonesimulator -derivedDataPath build CODE_SIGNING_ALLOWED=NO build
```

In the Simulator the app reaches mini1 through the MacBook's tunnel (`http://127.0.0.1:4410`, `scripts/tunnel.sh`).

## On the iPhone

- **Connection:** Tailscale Serve on mini1 (tailnet only, never Funnel): `JEFF_TAILNET_URL` from `ios/Local.xcconfig`
  (e.g. `https://my-mini.my-tailnet.ts.net:4410`) → `127.0.0.1:4410` (`tailscale serve --bg --https=4410 http://127.0.0.1:4410`). The server's guard
  (`server/core/devices.ts`, config `server.tailnet`) lets that door in only with the owner's Tailscale login
  plus a paired device token.
- **Pairing:** Mac app → user menu → "iPhone koppeln …" shows a 6-digit code (10 min, 5 tries). On the
  iPhone: Einstellungen → Code → Koppeln. The token lives in the Keychain and goes out as the `jeff_device`
  cookie. Paired devices: `GET /api/devices`, revoke with `DELETE /api/devices/:id` (Mac only).
- **Push:** APNs (`Core/Push.swift`, entitlement `aps-environment` in `Jeff/Jeff.entitlements`). The app registers
  and hands its token to `POST /api/push/register`; mini1 sends what `server/notify` decides (PRODUCT.md
  "Benachrichtigungen") with `sessionId`/`itemId`, sound and badge. A tap opens the shared session view or the
  Eingang item. Server config `push.apns` (keyId, teamId, topic) plus the .p8 key in 1Password (`secrets`).
  Simulator test: `xcrun simctl push <udid> dev.mosesgdev.jeff payload.apns`. Unit tests: `JeffTests`.

## What is in it

- Eingang: greeting with the exact count, "Braucht dich" (waiting and answered sessions), mail from people. Cards that
  wait for Alex's answer carry Jeff's reply draft ("Jeff entwirft eine Antwort …" while he writes, "Entwurf schreiben"
  after a failure) and Steuern; sending stays off.
- Sessions (Hermes and T3): grouped by Braucht dich / Läuft / Fertig, live; reply, answer a question,
  Erlauben / Ablehnen a Hermes approval, Anhalten, Erledigt. Sessions are private: nothing posts to Buzz.
- Bereich (pill → Bereich, `Views/Bereich.swift`): Braucht dich on top, then the projects (folded, a count, a blue
  dot only when something waits), their sessions as child rows (only sessions), Ohne Projekt, closed ones
  folded as Abgeschlossen (N), then Meetings (a series as one row; Alle anzeigen lists every meeting). A tap on a project narrows the same view to it (Sessions, Meetings, Dokumente);
  long press: Projekt abschließen / Wieder öffnen with Rückgängig. Five rows per section, then Alle anzeigen.
  Project chip on session rows, the project pick above the new-session composer and in a session's ••• sheet
  (Ohne Projekt, Neues Projekt, shown once the Bereich has a vault folder). Meetings open read only (summary,
  promises); documents open in Quick Look. Lists reload on reconnect, back in front and on `projects.changed`.
  Debug-only screenshot switches: `JeffOpenArea`, `JeffOpenProject`, `JeffOpenTab <1|2|3>` (Eingang, Buzz, Mail), `JeffPadTab <0…5>` (the wide iPad's tabs), `JeffOpenMenu side|new|heute|abend|wohin` (Seitenleiste, cursor in the field, the sheets), `JeffNoAsk YES` (no system question about notices), `JeffOpenClosed`, `JeffMockClosed <id>`, `JeffSteerDemo 1` (a draft on the first Eingang card, this device only), `JeffLiveDemo <listen-high|listen-low|speak|think|connect|mute|error|cam|cam-off|cam-denied|cam-error>` (the GPT Live fullscreen with a made-up level). `JeffMockGenUI 1` adds a made-up answer with an artifact card and a demo widget to every chat (its sends only log).
- Kalender (calendar button in the head, full screen; `Views/Kalender.swift`, `Core/KalenderModel.swift`): Tag, Woche
  (Monday to Friday, the weekend when something is on it) and Liste, Jeff's suggestions (Annehmen / Ablehnen). A tap on
  free time makes a new event there, a tap on an event opens it (Bearbeiten, Mit Jeff besprechen, Projekt, Beitreten,
  Löschen with 6 s Rückgängig), a long press lifts it to drag it (15-minute steps, another day in the week). Writes go
  through `server/calendar` like on the Mac: etag checked, read back, no invitations, an event with guests asks first.
  Planen (the split button): the open work as chips (a tap puts it into the next free stretch), the free stretches of
  the working day dashed (a tap picks what goes in), focus blocks as solid cards (long press moves them, a tap opens
  Block löschen / Zur Session). Debug switch `JeffOpenCalendar` opens it at start.
- Diktieren (the mic in every composer; `Core/Dictation.swift`, `Views/DictationBar.swift`): records 16 kHz mono AAC
  (ADTS, `.aac`: still readable when the app is killed in the middle; about 240 KB a minute), sends it to
  `POST /api/voice/transcribe` and puts the text at the cursor. Never sends. `Composer(place:)` names where the composer
  writes to; a take only goes into a visible composer of its place, later too. Takes lie in Application Support/Diktate
  (sound plus JSON) until their text is in the field or Alex discards them. A phone call, unplugged headphones, the
  background, a locked screen and leaving the chat end the recording and have it written down. `AudioUse` keeps
  dictation, GPT Live and the watch's call apart; afterwards the audio session is released (music goes on). Dictated
  messages carry `voice: true` (`Spoken`). Tests: `DictationTests`; pictures: `DictationShots` (`TEST_RUNNER_SHOTS=<dir>`).
- Buzz: communities, channels, messages (read only for now).
- Mail: threads that need Alex, reading a thread (read only for now).
- GPT Live (waveform button in the Jeff composer while the field is empty): a spoken call with Jeff, like the web app on a phone.
  `Core/GPTLive.swift` sends a WebRTC offer to `/api/voice/live` (the OpenAI key stays on mini1), hands
  every delegation to Jeff's chat session and says his answer; `Views/LiveCall.swift` is the fullscreen
  view (the voice glow: VoiceGlowKit by Jakub Antalik, MIT, vendored in `Packages/VoiceGlowKit` without its mic meter and fed from WebRTC's audio levels; see `THIRD_PARTY_NOTICES.md`; states, transcript, Stumm, Auflegen). WebRTC comes from the
  Swift package `stasel/WebRTC`. The App Intent "Jeff anrufen" (`CallJeffIntent`: Siri, Kurzbefehle, Action button) starts one
  at once in a conversation of its own without a Bereich; a running call goes on (tests: `CallJeffTests`). The camera button shares the camera (`Core/LiveCamera.swift`, off at every start and in the
  background; the Simulator has none). The call goes on with the screen locked or another app in front (background mode `audio`).
  Outside the app the call shows as a Live Activity (`Core/LiveActivityController.swift`, widget extension
  `JeffLiveActivity/`, shared types in `Shared/`): Dynamic Island compact/minimal/expanded and the lock screen, with the
  running time, the state, a still glow point in the voice glow's colours (three level steps, at most one update a second:
  Live Activities allow no Metal or frame loop) and Stumm/Auflegen as LiveActivityIntents that act on GPTLive.
  Screenshots: `docs/screenshots/ios-live-activity-*.png`.

- Apple Watch (`JeffWatch/`, embedded in the iPhone app, watchOS 26+; complication `JeffWatchWidget/`): Braucht
  dich, Entscheiden (Freigeben / Ablehnen with the approval's whole text, options, dictated answer) and Jeff fragen,
  a GPT Live call (see below). **The watch never talks to the server:** every request goes over WatchConnectivity to
  the iPhone (`Shared/Watch/WatchLink.swift`, `Core/WatchBridge.swift`), which takes only a fixed list of typed
  requests and makes the matching `/api/*` call, also in the background or launched by the watch (device cookie
  first). No Tailscale, no device token and no WebSocket/WebRTC on the watch (TN3135). Sending is once only: a request
  id per tap and state, the iPhone checks the session is still in the state the watch showed, a timeout is
  "unklar" and never retried. The full approval text is the session's `approval` field
  (`server/sessions/approval.ts`); without it the watch offers no Freigeben. The complication's bit (something
  waits?) goes to the watch only when it changes (`transferCurrentComplicationUserInfo`; pushes carry
  `content-available` so the iPhone can tell it while in the background); watch app and widget share it through the
  keychain group `$(AppIdentifierPrefix)dev.mosesgdev.jeff.watch` (no App Group). Notices: the watch registers the
  same categories (JEFF_REPLY, JEFF_APPROVAL), so mirrored notices keep their actions; an action taken there runs on
  the iPhone. The watch never registers for push itself (no double notices). Figure frames:
  `node scripts/jeff-watch-frames.ts`. Debug-only screenshot switch on the watch: `JeffWatchDemo <list0|list1|list3|away|approve|approve-bottom|approve-missing|question|waiting|call-connect|call-listen|call-think|call-speak|call-mute|call-half|call-error|call-ended|faces>`
  (made-up data, no iPhone needed). Unit tests: `JeffTests/WatchTests.swift`.
- **The watch call** (`JeffWatch/Call/`, `Core/WatchCall.swift`, `Shared/Watch/CallWire.swift`, server
  `server/voice/watch.ts`): no WebRTC on watchOS, so the sound goes watch ⇄ iPhone over WatchConnectivity and iPhone ⇄
  server over one WebSocket (`/api/voice/watch`, device token, native clients only); the server holds the GPT-Live
  session over OpenAI's WebSocket (16 kHz PCM, the key stays on mini1) with the iPhone's instructions, voice and model.
  Binary frames, 100 ms of 16 kHz mono as IMA ADPCM (806 bytes; a pause is a 12-byte silence marker), byte for byte
  the same in Swift and TypeScript (pinned test vectors on both sides). WatchConnectivity neither keeps order nor
  limits its queue: each direction goes through a `CallPipe` (a reply as receipt, at most two messages on the way,
  what comes meanwhile is bundled, sound older than ~1 s is dropped, control frames never wait) and the receivers put
  frames back in order (`Reorder`). Mic and speaker through one AVAudioEngine, **half duplex, no voice processing**:
  while Jeff's voice plays (and 0.3 s after) only silence markers go out, so he never hears himself. On the first
  real watch (22 Dec, build 74/75) the call stayed silent and the app was gone after about 4 s; voice processing
  stops and reconfigures the engine on real hardware and, without it, the voice-chat mode lowers the speaker, so
  both are off. Every engine and player call runs on one serial queue (never on the mic's tap thread, never
  `play()` into a stopped engine); a configuration change that stopped the engine starts it again (tap in the
  input's own format). To stop Jeff Alex taps him: playback stops, the watch sends `cut`, the server drops the rest
  of his turn and answers `cutAt` (the seq where he is new); frames in between wait for it. Delegations go to the iPhone, which asks Jeff's chat session
  (`WatchActions.delegate`, the same session as the Jeff chat and GPT Live) and sends the answer back. Ending: Auflegen,
  leaving the screen, the app in the background, an interruption (a phone call), the iPhone silent for 10 s or out of
  reach; the iPhone hangs up when the watch is silent for 8 s; the server when the iPhone is silent for 10 s, after
  15 minutes in any case, and when a new call starts. Each call's end line in mini1's server log
  (`[watch-call …] ended after … (by …)`) names who ended it (`Uhr: aufgelegt`, `Uhr: Fehler: …`, `iPhone: Uhr weg`,
  `iPhone: Uhr still`, `iPhone-Socket zu`, `Server: …`, `GPT Live: …`), the voice frames sent to the watch and the
  link's counts from watch and iPhone (frames, messages, dropped, round trip). Then the watch's own report
  (`[watch-call …] watch report {…}`, `JeffWatch/Call/CallDiag.swift`, through the iPhone, `/api/voice/watch/report`):
  route, sample rates, duplex, frames received / played / heard / dropped (and why), mic frames sent, configuration
  changes, restarts, interruptions, free memory, the last steps, and after a crash its reason (an uncaught
  Objective-C exception or the signal; "kein Absturzgrund gefangen" for a kill by the system). Written to disk as
  the call goes, so a crash's report is sent at the next start. Never words of the conversation. A call whose
  words come without his voice playing for 8 s ends with a clear message. Watch unit tests: scheme `JeffWatch`
  (`JeffWatchTests`, watch Simulator).
  The Simulator proves none of WatchConnectivity's speed: a Simulator pair carries about one message a second (round
  trip ~3 s), so a call there is choppy. Debug runs can speak from files instead of the mic
  (`-JeffWatchAutoplay call -JeffWatchInject a.pcm,!b.pcm`, 16 kHz s16le, `!` = a tap on Jeff, then the words) and
  log the timings.

Next: session transcripts (T3 events stream, Hermes history), T3 approvals, Buzz composer and mail replies
(sent at once, no hold), pairing + Tailscale, push.

## On the iPad

The same app (target, bundle id, TestFlight entry), its own layout in a wide window; design rules in `../DESIGN.md` §12
"iPad".

- **Layout:** `RootView` picks it (`PadLayout.wide`: iPad, regular width, at least 700 pt): `Views/PadRoot.swift` in
  the frame of `Views/PadFrame.swift` (bar, head rows, columns), else the iPhone's. Chats, lists, store and server calls are shared; views ask
  `@Environment(\.pad)`, never the device.
- **Files:** `Views/PadSessions.swift` (sessions of one Bereich by project), `Views/PadEingang.swift` (rows left, card right; which item is chosen:
  `Core/EinNav.swift`, tested in `JeffTests/EinNavTests.swift`), `Views/PadDoc.swift` (web page, picture or PDF beside
  the chat), `Core/PadState.swift` (state and rules, tested in `JeffTests/PadTests.swift`; the frame's edges are
  measured in `JeffTests/PadFrameTests.swift`), `Views/PadKeep.swift` (draft,
  dictation and place in the transcript survive a change of layout).
- **Browser:** `Core/Links.swift` decides where a link goes (`.links(docs)` puts that into the environment of each tab),
  `Core/WebTab.swift` is one page with its `WKWebView`, which outlives every layout. It has a persistent store of its own
  (`WKWebsiteDataStore(forIdentifier:)`): the default one shares its cookies with `HTTPCookieStorage.shared`, where the device
  token is. No script handlers, no Jeff headers, no other User-Agent. Widgets and HTML mails keep their own, non-persistent
  views. At most three pages behind the front ones stay loaded, the others come back from `interactionState`. The server's
  `browser.cmd` is for the Mac: the iPad ignores it. Google may refuse a sign-in inside an app; claude.ai also offers Apple
  and a code by mail. `NSAllowsArbitraryLoadsInWebContent` lets pages (not the app) load plain http.
  Tests: `JeffTests/PadWebTests.swift` against `FakeWeb.swift`. A link inside a text cannot be tapped from there (they
  check its target); tap it in the Simulator.
- **One window:** store, chat, GPT Live, dictation and the tapped notice are app-wide, so a second window would fight over
  them (`UIApplicationSupportsMultipleScenes: false`). The one window can have any size.
- **Notices:** each device registers its own token and reports its own presence (`ipad` / `iphone`); neither replaces the other.
- **Simulator:** an iPad needs its own (`xcrun simctl create`). `PadTests` run on an iPhone simulator too.
  Any launch without `-serverURL` (the test host, a tool that reopens the app) goes to the real server: set it once with
  `xcrun simctl spawn <id> defaults write dev.mosesgdev.jeff serverURL http://127.0.0.1:<port>`.
- Not there yet: a project's own page and settings, Pencil marks, terminal.

## The Mac's screen

`Jeff/Remote/`: the MacBook's screen over macOS Screen Sharing (RFB 003.889, port 5900) and Tailscale; rules in `../DESIGN.md`
§12 and `../PRODUCT.md` §6 "MacBook-Bildschirm". No package, no server part.

- **Core:** `RFBClient` (connection, limits for hostile data; signs in only with Apple's type 33, RSA and AES), `Tailnet`
  (tailnet address and `utun` route, checked again on the live connection before the first byte), `MacLogin` (keychain; never
  prints), decoders, `TouchInterpreter`, `DisplaySplit` (finds the border of two screens by the black corner beside the smaller
  one; two of the same size stay one picture). **UI:** `RemoteSession` (the states), `RemoteScreen`, canvas, keyboard, mouse.
- **Apple Pencil:** `PencilStroke` (rules, tested) and `PencilInput`. All coalesced points go out. No pressure or tilt: RFB's pointer
  event has a place and buttons only, a published description of Apple's extensions lists no other pointer input
  (https://github.com/renegadelink/iShareScreen, `docs/apple_vnc_rfc.md`), and macOS 27's ScreensharingAgent names nothing of the kind.
- **Not ready yet:** right after it was switched on, Screen Sharing greeted and then sent no list of sign-ins (seen on the real Mac).
  8 s per try, three tries by itself, then its own message; nothing of the login goes out before that list.
- **A slow way** (a Tailscale relay): `RemoteLink` decides, `RFBClient` asks. Slow = more than 40 ms there and back or less than
  12 Mbit/s; then thousands of colours, a picture of at most 1.7 million pixels (3024 × 1964 comes at half size, two screens at
  a third) and at most ten pictures a second while he does nothing. Zoomed in it comes sharp again, only the visible part with an
  edge. On any way the picture is no finer than the glass can show. "Sparsam" An or Aus wins over the measurement.
  One request at a time; the next goes out when no more is left to arrive than fits into one round trip. Free pointer moves and the
  steps of one scroll are gathered for 12 ms (33 on a slow way), everything else goes at once.
- **The scaled picture is Apple's own message** (type 8, one byte, a big-endian double, 0 < scale ≤ 1). Its form is in a published
  description (https://github.com/renegadelink/iShareScreen, `docs/apple_vnc_rfc.md` §8.10; facts only, that code is AGPL).
  Read from `screensharingd` 3.9.8 of macOS 27, statically: the new size comes as DesktopSize (-223), rounded to the nearest pixel;
  requests count in scaled pixels, pointer events in full ones; ZRLE goes on in the same zlib stream; one request is remembered and
  the last wins; a request for the whole forgets changes collected so far. **Never seen on a signed-in connection by us.** So the size counts
  only once the Mac names it: silence for about 2 s means full size from then on, hanging up or nonsense means one new
  connection without scaling. Apple's own leaner encodings (0x3e8 to 0x3f3) are not used: dithered colours, or not fully known.
- **The stream** (`Remote/Stream`, the Mac's end in `../screen/`, see its README): `RemoteSession` holds both ways. `way` is what is on the glass;
  the stream gets a head start of 4 s, then Screen Sharing is dialled too, and the stream takes over with its first picture. Silence of 5 s
  ends it. `StreamPin` (key pair and the Mac's key) lies in the keychain like the login; one look at the device opens both.
- **Measuring:** `sh Bench/run.sh` runs the real `Remote/Core` against a made-up 3024 × 1964 desk over throttled ways, as a program for
  this Mac: no simulator, no window. `CORE=` compares another state. No loss or jitter in it, and a made-up desk: compare, do not promise.
- **Tests:** `JeffTests/Remote`, all against `FakeMac` in the test process, `SlowMac` makes it slow and answer like macOS. `testTheWayToARealMac` is run by hand and never signs in.
  A real login, Face ID and a real two-screen picture can only be tried with the Mac itself.
- **Pictures without a Mac:** `-JeffOpenMenu mac` opens the sign-in, with `-JeffMacDemo YES` a made-up Mac with two screens (Debug only).

## Local configuration

Everything that belongs to one person's setup stays out of the repo, in `ios/Local.xcconfig` (gitignored,
template `ios/Local.example.xcconfig`, included by `ios/Config/Base.xcconfig`):

| Key | Used for |
| --- | --- |
| `JEFF_TAILNET_URL` | The iPhone's default server URL (`JeffTailnetURL` in Info.plist). Without it the build gets a placeholder. |
| `JEFF_MAC_HOST`, `JEFF_MAC_USER` | The Mac's tailnet address and user name, filled in on "MacBook". Never the password. |
| `DEVELOPMENT_TEAM` | The signing team for device and TestFlight builds. Empty by default (Simulator needs none). |
| `JEFF_ASC_*`, `JEFF_DIST_CERT_*`, `JEFF_PROFILE_*` | TestFlight runbook values below (app id, API key, certificate, profile). Not used by the build. |

**Every TestFlight build must be archived from a checkout that has `ios/Local.xcconfig`.** Check before
uploading: `xcodebuild -project Jeff.xcodeproj -scheme Jeff -configuration Release -showBuildSettings | grep JEFF_TAILNET_URL`
must print the real host, not `your-tailnet`.

## TestFlight

TestFlight only; nothing goes to App Store review without the owner. Team, app id and key ids come from
`ios/Local.xcconfig` (see above).

- App Store Connect API key `JEFF_ASC_KEY_ID` (password manager item `JEFF_ASC_KEY_OP_ITEM`): fetch at runtime
  with `agent-op`, delete afterwards. It has no cloud-signing right, so signing is manual.
- Distribution certificate `JEFF_DIST_CERT_ID`, key + cert as PEM in item `JEFF_DIST_CERT_OP_ITEM`. Profile
  `JEFF_PROFILE_NAME` (`JEFF_PROFILE_UUID`).
- Steps: bump `CURRENT_PROJECT_VERSION` → `xcodebuild archive` (Release, generic iOS, `-allowProvisioningUpdates`
  with the API key) → import the PEM into a temporary keychain (plus Apple WWDR G3) and put it in the search
  list → `xcodebuild -exportArchive` with manual signing (cert + profile above) →
  `xcrun altool --upload-app` (key temporarily in `~/.appstoreconnect/private_keys/`) → remove keychain and keys.
- Since build 68 the app embeds the widget extension `dev.mosesgdev.jeff.LiveActivity` (Live Activity). The export
  needs its App Store profile as well (`provisioningProfiles` gets both bundle ids); bundle id and profile are registered.
- Since build 70 the app also embeds the watch app `dev.mosesgdev.jeff.watchkitapp` and its complication
  `dev.mosesgdev.jeff.watchkitapp.face`. The export needs one App Store profile per bundle id; the upload
  script takes each extra bundle with `--extension <bundle id>` (repeatable):
  `testflight-upload --project ios/Jeff.xcodeproj --scheme Jeff --bundle dev.mosesgdev.jeff --app-id <id> --extension dev.mosesgdev.jeff.LiveActivity --extension dev.mosesgdev.jeff.watchkitapp --extension dev.mosesgdev.jeff.watchkitapp.face`.

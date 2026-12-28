# Jeff Launcher (Mac, Swift)

A native launcher in the style of Raycast/Tinycast, but Jeff is the app: a menu bar agent with one floating panel.
Contains AGPL-3.0 code from Tinycast, see `NOTICE.md`.

- **⌘Space** Launcher (calculator on top while typing: `12*7`, `15% von 80`, `5 km in mi`, `100 EUR in USD` with
  ECB rates cached daily; ↵ copies, ⌘↵ pastes): without text "Braucht dich" (≤5, answer in the row: options, Erlauben/Ablehnen, ⌘R Antworten)
  and "Zuletzt" (≤5); with text apps (start, or switch when running), open windows, sessions, Bereiche, commands.
  ↵ runs; a session or Bereich opens in Jeff's main window (`jeff://session/<id>`, `jeff://bereich/<id>`,
  handled by `app/main.cjs`). **⇥** asks Jeff: a new Hermes session, the answer streams in the panel (`/api/gw`),
  follow-ups go into the same session, **⌘J** opens it in the main window. **Esc**: clear → back → close.
  The search field in Jeff's window opens the same panel (`app/launcher.cjs` ↔ `Platform/ShellLink.swift`, a
  distributed notification; not a URL scheme, which any web page could open). Without text a strip under the list shows
  the subscriptions' usage (`/api/usage`, `server/usage/`), asked only while the launcher is open.
- **⌥⇥** Window switcher: running apps and their windows, front to back; ⇥ moves on, letting go of ⌥ switches.
- **⌥⌘V** Clipboard history (also the launcher command "Zwischenablage-Verlauf"): text, images, files, colours;
  search, pins (⌘P), preview, ↵ pastes into the previous app (needs Accessibility; without it ↵ copies), ⌘↵ copies,
  ⌘⌫ deletes. Kept on this Mac only (`~/Library/Application Support/dev.mosesgdev.jeff.mac/`). Copies marked as
  concealed/transient (password managers) are never stored.
- **⌥⌘J** Quick actions on selected text in any app (Umschreiben, Förmlicher, Kürzer, Übersetzen DE/EN,
  Zusammenfassen, Grammatik, or an instruction of your own) through a Hermes session on Jeff's server; preview with
  ↵ Annehmen (replaces the selection) / Esc Verwerfen.
- **⌃⌥C** Colour picker (also the command "Farbe aufnehmen"): system loupe, then Hex / RGB / HSL; kept in the history.
- **⌃⌥J** Jeff anrufen, during a call Auflegen (also the command "Jeff anrufen" / "Auflegen" and the menu bar): the call
  runs in Jeff's window, started in the background if need be (`app/launcher.cjs` callLink ↔ `Platform/CallLink.swift`,
  distributed notifications, never a link a web page could open).
- Shortcuts are changeable in Einstellungen (menu bar → Einstellungen …).

The panel talks to Jeff's server like the iPhone app (the shared Swift core `ios/Jeff/Core/{API,Models,HomeStatus,
Live,MarkdownParse}.swift` and `ios/Jeff/Design/Theme.swift` are compiled into both targets), through the MacBook's
tunnel `http://127.0.0.1:4410` (`scripts/tunnel.sh`); another server can be set in Einstellungen.

## Build

```bash
scripts/make-mac.sh                     # Release → ~/Applications/Jeff Launcher.app (not started)
cd mac && xcodegen generate && xcodebuild -project JeffLauncher.xcodeproj -scheme JeffLauncher -derivedDataPath build test
"build/Build/Products/Debug/Jeff Launcher.app/Contents/MacOS/Jeff Launcher" --shots /tmp/shots   # offscreen PNGs
```

Once: open the app, then allow it under System Settings → Privacy & Security → Accessibility (only for pasting and
single windows; everything else works without).

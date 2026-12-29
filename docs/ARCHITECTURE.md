# Jeff — architecture

Jeff started from an earlier, private app (called "the predecessor" below). Nothing was copied over
file by file. For the four parts the predecessor did well (Hermes, Buzz, mail and the browser), this
file writes down **how the predecessor built them** and **what Jeff does differently**, and
the code in this repo was written fresh from that. `PRODUCT.md` says what Jeff is, `DESIGN.md` how it
looks. This file says how it works.

## The shape

```
MacBook                                   mini1 (always on)
┌──────────────────────────┐              ┌───────────────────────────────────────────┐
│ app/  Electron window     │   http/ws    │ server/  Node 24, TypeScript, no build    │
│  • loads the web UI       │ ───────────▶ │  core/     config, http router, guard,    │
│  • owns the browser tabs  │  (tunnel or  │            one live stream (SSE)          │
│  • runs agent browser     │   loopback)  │  hermes/   gateway bridge + REST client   │
│    steps after a confirm  │              │  buzz/     relay client, store, read state │
└──────────────────────────┘              │  mail/     Gmail transport, SQLite, sync  │
                                          │  browser/  agent → window command queue   │
web/  React + Vite (served by the server) │  sessions/ T3 adapter (MacBook t3-agent)  │
                                          └───────────────────────────────────────────┘
                                             │ Hermes gateway (WS)  │ Buzz relays (WS)  │ Gmail (Composio)
```

Rules that hold for every part:

- **The server is the only place with secrets.** The Buzz key, the Hermes ticket and the Gmail login
  never reach the page. The page talks to `/api/*` only.
- **Loopback by default.** The server binds `127.0.0.1`. Every request passes the guard (Host header
  and Origin must be the app's own; fetch-metadata `cross-site` is refused). No user login, so the
  server must never be exposed publicly. The other way in is Tailscale Serve (tailnet only,
  never Funnel; `server/core/devices.ts`, config `server.tailnet`): that door's host and its one login (`owner`), plus
  a paired device token; pairing codes are only made over loopback. A request with a proxy's headers never counts
  as loopback, whatever its Host says. Further doors (`server.tailnet.doors`: `host`, `login`, `socket`) serve a second
  tailscaled in another tailnet, each over its own unix socket (Serve target `unix:<socket>`). A userspace tailscaled
  also forwards plain TCP to every port on 127.0.0.1, which the server cannot tell from loopback: that tailnet's
  rules must allow nothing but the Serve port.
- **One live stream.** The predecessor had a separate SSE stream per feature. Jeff has one, `GET /api/live`, with
  typed events (`buzz.*`, `mail.*`, `session.*`, `browser.*`). One reconnect, one place to debug.
- **Adapters, not screens.** Hermes and T3 are session harnesses; Gmail is a mail transport; Buzz is
  the channel carrier. Each sits behind a small interface so a new harness or provider is a new
  adapter (PRODUCT.md §1).
- **Config is one file.** `config/jeff.json` (example in `config/jeff.example.json`), env vars are
  `JEFF_*`. Data lives in `data/` (git-ignored, mode 600).

## Hermes

**How the predecessor did it.** Two channels to Hermes:

1. *Gateway (live).* Hermes Desktop and the mobile app talk JSON-RPC over a WebSocket to the Hermes
   gateway. The predecessor's server opens one upstream gateway socket per browser socket on `/api/gw`. To dial
   it, it runs a tiny Python script **with Hermes' own Python** (`hermes --print-runtime-command`,
   with the module call swapped for the script), which uses `hermes_cli.gateway_client` to find the
   live gateway and mint a single-use 30-second ticket. Frames then pass through untouched; the page
   speaks JSON-RPC itself (`session.create`, `session.resume`, `prompt.submit`, `session.steer`,
   `session.interrupt`, `clarify.respond`, `approval.respond`, events `message.*`, `tool.*`,
   `reasoning.*`, `session.info`). The one thing the bridge adds is a hidden "display note" on every
   `prompt.submit`, telling the agent which rich rows the app can render.
2. *REST (stored).* The Hermes API server (`/api/sessions`, `/v1/models`, `/api/jobs`) for lists,
   history, forks and titles, with a bearer key.

   Per Hermes profile there is one gateway; the page keeps one connection per profile and re-attaches
   open chats after a reconnect.

**Why it is good.** It uses Hermes' official client code, so ticket and discovery stay right across
Hermes updates; the browser gets the full live protocol (tools, reasoning, questions, steering)
without the server re-implementing it.

**What Jeff changes.**

- The bridge keeps the same principle (ticket via Hermes' Python, transparent frames) but is its own
  module with a typed `HermesHarness` adapter beside it, so a session in a Bereich does not care
  whether Hermes or T3 runs it.
- The display note is Jeff's own and short: German, first person, the `::view` rows Jeff renders, and
  the Bereich the session belongs to. The predecessor's long catalogue (ads, Slack, cashtags, A2UI tables) is
  gone.
- The chat store on the page is a small state machine per session (`idle → submitting → running →
  done | needs-you | error`) instead of the predecessor's 1,300-line store with named chats, snapshots and
  watchdogs. "Needs you" is a first-class state because the Eingang is built on it.
- Sessions are linked to a Bereich and an Item on the **server** (`data/links.json`), not in the
  browser's localStorage (the 4 Dec reality check found that gap).

## Buzz

**How the predecessor did it.** The server keeps **one authenticated WebSocket per community** (NIP-42 `AUTH`
with the user's key), loads channels (kind 39000), members (39002), recent messages (kind 9 with an
`h` channel tag, NIP-10 `root`/`reply` markers), reactions/edits/deletions (7, 5, 9005, 40003) and
profiles (kind 0) into memory, then holds **one live subscription** for everything new. Each new
event updates the in-memory store and is pushed to the page over SSE. Sends, edits and reactions are
signed on the server. Read state is mirrored into Buzz itself (NIP-RS, kind 30078), so reading in the
app counts as read on the phone. Reconnects back off exponentially; a relay `CLOSED` on the live
subscription triggers a restart (the predecessor lost 13 h of a channel once without that).

**Why it is good.** One socket, everything live, the key never leaves the server, and the read state
is shared with Buzz's own clients.

**What Jeff changes.**

- Buzz is the **carrier for Bereiche and sessions**: a Bereich is a Buzz channel, a session is a
  thread in it (root event = session). The store exposes that directly (`threadsOf(channel)`,
  `thread(root)`), not a generic chat client.
- Two keys, both from 1Password via `scripts/serve.sh`. Jeff's own (`JEFF_BUZZ_KEY`) reads Buzz.
  Everything Alex types or clicks on Jeff's Buzz pages (send, edit, delete, react) is signed with
  **his own** key (`JEFF_BUZZ_USER_KEY`, must match config `user.buzz`). Without it the
  composers are off; there is never a fallback to Jeff's key (incident 2026-12-05, a reply to a
  teammate went out as Jeff).
- Communities come from `jeff.json`, not from a hard-coded list.
- The predecessor's "For you", sections, favourites and reminders are left out: the Eingang replaces them.
  Read state (NIP-RS), presence and media upload stay possible but are added only when a page needs
  them.
- The relay client (`buzz/relay.ts`) is separate from the store (`buzz/store.ts`): the client knows
  Nostr, the store knows Jeff's model. Both are testable on their own.

## Mail

**How the predecessor did it.** A **local copy** of every mailbox in SQLite (`node:sqlite`) with an FTS5 index:
tables `box`, `thread`, `message`, `attachment`. Sync in four steps: remember the box's `historyId`
first, a recent pass (14 days) so the inbox works within minutes, a full backfill newest-first with
the page token saved after every page (a restart continues), then every 30 s `users/me/history` since
the stored id and re-fetch only the touched threads; an expired id (404) starts a fresh pass that
skips unchanged threads by their `historyId`. Gmail is reached through `composio proxy` (Composio only
does the login), at most four CLI processes at once, background work never takes the last slot, and
every mailbox is checked against its expected address before the first write. Mail HTML is shown in
a sandboxed frame with remote images proxied.

**Why it is good.** The UI never waits for Gmail, search is local and fast, sync survives restarts,
and the transport is one file.

**What Jeff changes.**

- Same local-copy design, written as three layers: `mail/transport.ts` (an interface; the Composio
  proxy is the first implementation, direct Google OAuth can replace it later), `mail/db.ts` +
  `mail/store.ts` (schema and queries), `mail/sync.ts` (the four steps).
- The Eingang rule lives in one place (`mail/needsYou.ts`): real person, not me, not a category,
  not automated. Every count uses it (PRODUCT.md principle 2).
- Changes are pushed on the one live stream (`mail.changed`), not a separate one.
- Writes (archive, read, reply) stay explicit actions only; nothing is changed on its own.
- Mail HTML (`mail/html.ts`) is rewritten on the server before the sandboxed frame gets it: every remote
  image (src, srcset, background, CSS url()) goes through `/api/mail/image` (public hosts only, redirects
  checked hop by hop), inline `cid:` pictures and attachments come from Gmail through
  `/api/mail/:box/cid|att/...` (cached in data/mail.noindex/att), scripts, handlers, base and remote CSS
  are dropped. The frame is light paper and scales mails wider than the column down to fit.
- One send route (`POST /api/mail/:box/send`, `mail/compose.ts`) for new mail, reply, reply all and
  forward (with the original's attachments), plus files from the page. Only Alex's click calls it,
  at once (no hold).
- Jeff in mail (`mail/jeff.ts`): a short summary and a reply draft per thread, written on the
  server's Hermes gateway client and kept in the local copy (table `jeff_note`, with the thread's
  historyId, so every device sees them and a newer mail marks them as old). Jeff writes text only; a
  draft fills the composer and nothing more.
- Reply drafts for the Eingang (`eingang/drafts.ts` pure, `eingang/replies.ts` wired): a background pass (start,
  source changes, every 2 min) asks for one draft per card that needs an answer and has none for its newest
  message, one queue, two at a time, a failure waits for Alex. Buzz and WhatsApp drafts in `data/eingang-drafts.json`,
  mail through `runJeff("draft")`. The routes only read: `/api/buzz/inbox`, `/api/mail/eingang` and `/api/wa/chats`
  items carry `draft` and `reply`; changes go out as `eingang.draft`. `POST /api/eingang/draft` makes one now.
- "Jeff fragen" chats (`asks/`, `data/asks.json`): which Hermes session belongs to which place (community, channel,
  thread, message), its readable title and Alex's questions; never the answers, those are read from Hermes. Apart from
  `data/sessions.json` on purpose, so the chats are in no list and send no push; "Als Session öffnen" adopts one there.
  `POST /api/ask`, `GET /api/ask/chats?place=`, `GET /api/ask/chats/:chat`, `POST /api/ask/chats/:chat/open`. Older
  chats come in once with `scripts/backfill-asks.ts` (dry run without `--apply`).
- Eingang marks (`eingang/state.ts`, `data/eingang.json`, `web/src/ui/eingang/store.ts`): what Alex did per item id.
  Sources keep delivering the same item long after it is done (a `replied` session until it is closed, mail for
  14 days, open WhatsApp chats), so a done mark is never deleted for its age: after two days the page shrinks it
  to a tombstone (`done`, `doneAt`, `lastSession`; `web/src/lib/eingangDone.ts`, the same pass on load and sync)
  and the item shows neither as open nor under Erledigt. Marks with `work` stay whole. The server turns a `null`
  for such an old mark (an old window's cleanup) into the tombstone; undo and reopen remove recent marks as before.
- Bereich by sender only (`mail/areas.ts`): Alex's assignments from the page (table `sender_area`,
  a company domain or a free-mail address) first, then `areas[].mail` in the config. Never by mailbox.

## Browser

**How the predecessor did it.** Real web tabs inside the Electron window: every tab is a `WebContentsView` on
the main window, all sharing one persistent session partition (one cookie jar, logins stay), with a
plain Chrome user agent (Google and WhatsApp refuse "Electron"). **The page draws the tab bar and
address bar** and tells the main process where the page area is (`setBounds`); the main process lays
the active tab exactly there and sends state (`browser:state`) back. Restored tabs stay unloaded
until opened. Agents drive it through a command queue on the server: tool → `POST
/api/browser/agent` (token) → queue → the window picks commands up over SSE → Electron runs
`read | shot | navigate | click | type | press | scroll | wait` → result back. Risky steps (send, post,
buy, Enter) need the user's yes in a native dialog.

**Why it is good.** Real Chrome rendering and real logins, the UI stays in React, and the agent path
needs no new port and keeps a human in the loop.

**What Jeff changes.**

- Same split (page draws chrome, main process owns views), written as `app/browser.cjs` with a small,
  explicit IPC surface (`browser:*`) and the confirm step built into the command runner, not
  scattered over actions.
- **A native view always lies over the page's HTML** (no z-index helps). Two rules in
  `web/src/ui/nativeView.ts` keep the tab from cutting off the app: `followBox` re-sends the placeholder's
  rect on every resize, scroll, transition and animation (each frame while one runs) and twice a second as a
  safety net, because a ResizeObserver misses a box that only moves; `usePaneCover` finds any app overlay
  (menu, dialog, popover, toast, tooltip, the Fokusmodus bars; by role and class, `data-over-pane` to opt
  in) that overlaps the placeholder, puts a snapshot of the tab there (`browser:snapshot`) and only then
  sends bounds null; on close the view returns first, then the snapshot goes. The tab is only moved aside,
  so scroll position and inputs stay. The session's chat and pane share the row and never overlap: the
  chat's dragged width yields whenever the pane would get less than 380px (views.css).
- The agent queue rides on the one live stream (`browser.cmd`) and is authenticated with
  `data/browser-agent.token` like the predecessor's.
- **Full Chromium browsing is a requirement**, not a nice-to-have. Electron is Chromium (same engine,
  current version), so sites render and behave as in Chrome. Known gaps and how Jeff handles them:
  - *Google sign-in*: Google refuses OAuth inside embedded browsers. Following the predecessor's 2 Dec fix, a
    "Sign in with Google" on another site is handed to the system browser, and Jeff takes the site's
    login over afterwards.
  - *Chrome extensions*: Electron loads unpacked extensions (`session.loadExtension`), but only part
    of the extension API works and there is no Web Store. Extensions are added one by one if needed.
  - *1Password* (22 Dec 2026, Electron 45.6.1, extension 8.12.50.20): **the real 1Password extension runs in Jeff's
    browser**, with the inline menu in login fields, the sign-in banner ("Anmelden"), the save-login prompt and its
    popup behind a key button in both browser toolbars (Browser page and the session's browser pane; it opens as a
    small window under the button, Esc or a click elsewhere closes it). Electron cannot do this alone: it loads the
    extension but has no native messaging, which the extension needs to talk to the 1Password app, and lacks some
    extension APIs. `app/onepassword.cjs` and `app/onepassword-sw.cjs` fill the gap:
    - The extension is copied at run time from an installed Chromium browser profile (Chrome, Dia, Arc, Brave, Edge)
      into `userData/extensions/1password` (looked for at most once a day; never in the repo) and loaded into
      `persist:jeff-browser`.
    - A service-worker preload (only in the extension's worker) replaces `chrome.runtime.connectNative`: the main
      process starts the native host from the host manifest (`1Password-BrowserSupport`) with stdio framing and
      the extension's origin, as Chrome does, and passes messages through. Nothing is logged but errors
      (`userData/1password.log`).
    - Stubs for APIs Electron lacks (`contextMenus`, `notifications`, `privacy`, `downloads`, `commands`,
      `permissions`); `windows` answers with Jeff's one window; `tabs.query`/`get` know which tab is on screen
      (Electron's tabs are views and are never "active"); `webNavigation` events and frames come from the tabs'
      main-frame navigations (subframes are not reported).
    - Only in the built app (`!process.defaultApp`): `electron .`, the tests and `JEFF_SHOT` runs skip it.

    **1Password accepts the channel only when all three hold** (each checked with real tests, the log lines in
    brackets):
    1. Jeff is signed with a **Developer ID Application** certificate of the team (`scripts/make-app.sh` picks it
       from the keychain; Apple Development or Distribution certificates fail 1Password's requirement:
       "active application did not have expected signature: DoesNotMatchTeam").
    2. The app lies in **`/Applications` or `~/Applications`**: `1Password-BrowserSupport` is sandboxed and can
       read only there; elsewhere it cannot check Jeff's signature ("Failed to grab code signature … status
       100001", "parent browser was not valid" → UnsupportedBrowser).
    3. Jeff is added **once** in 1Password → Settings → Browser → "Add browser" → Jeff (neu) → "Authorize". A new
       build with the same certificate stays trusted.

    Unlocking goes through the 1Password app (Touch ID), as in Chrome. Limits: login forms inside iframes are not
    offered (only the main frame is reported); keyboard shortcuts of the extension (`commands`) do nothing;
    passkeys through the extension are untested. "Anmelden" in the banner fills and submits, as in Chrome.

    **Fallback: 1Password's autofill for Mac apps (⌘\).** Click into a login field, press ⌘\, pick the item. It
    needs the same signature and authorization as above (otherwise "active application did not have expected
    signature: DoesNotMatchTeam", or "app bundle has no team id" for an ad-hoc build) and the page's
    accessibility tree, which Jeff keeps on (`app.setAccessibilitySupportEnabled(true)` in `main.cjs`; without
    it 1Password finds no fields: "Nothing to be filled"). It fills only items whose website matches the page.
  - *DRM video* (Netflix, Spotify web): needs a Widevine-enabled Electron build (castLabs). Not in the
    first cut.
  - *Chrome sync* (bookmarks, history, passwords from Google): not available; logins live in Jeff's
    own persistent session.
- The predecessor's extras (Keeper vault, Dia import, picture-in-picture, call pop-outs, region capture) are not
  in the first cut. Each can come back as its own module if Alex wants it.

## Sessions (T3)

T3 Code sessions run on the MacBook (`scripts/t3-agent.ts`, `127.0.0.1:4321`, bearer token) and are
reached from mini1 over the reverse tunnel. Jeff's `sessions/t3.ts` is the second harness adapter
beside Hermes. Default in a Bereich is Hermes; T3 only on "In T3 starten".

### Gelesen (Eingang)

A session record carries `readStateAt`, the `stateAt` of the answer Alex read (PRODUCT.md §8). The page and the
iPhone watch the open session (in front, focused, the newest answer's end in view, 2 s: `web/src/lib/readState.ts`
`readStep`, `ios/Jeff/Core/ReadState.swift`) and post `POST /api/sessions/:id/read { stateAt }`; `markRead` takes it
only when it is still the current `stateAt`. Alex writing (`/send`, `/answer`, or `{ wrote: true }` from the page's own
Hermes line) goes through `alexWrote`: the current answer counts as read and a turn gets a new `stateAt` even while
workers hold the session as running, so the next answer is new even with the same words. `update()` carries the read
along when workers take an answered session up or let it go without a new answer (`holdFlip`). `stateAt` only grows.
**After Alex writes** (Alex, 22 Dec: the read answer came back as a card) the record keeps `wrote` (when, the
history's user-message count `users` and the answer then). A history read (`reconcileSessions`, a turn the page saw
end) that does not hold his message yet is stale (`afterWrite`: Hermes' `lastTurn` counts user messages) and changes
nothing: the session stays running and the old answer read. A real answer (more user messages, even with the same
words) is new. The count must be the one at writing, not at the last reconcile (a report from a child or a process
adds user messages between reads): it is read again right after every new answer (`confirmUsers`, kept with that
answer's stateAt as `usersAt`), and when it is not sure at writing, the history is read at once (`pinWrote`: the seen
answer last = that count, his own message last = one less). Still unknown, or the history got shorter (/compact): the
seen answer's words decide and the count of that stale read is learned, so the same words with one more user message
are new. Still stale after 90 s (`JEFF_WROTE_WAIT_MS`): the message
never arrived, back to replied with the old answer read; a stopped turn (`stopSession`, the page's `stopped`) too.
The page reports writing and answering in its own Hermes line itself (`/api/sessions/turn` with `wrote`, from
`lib/hermes.ts` submit and answer, so composer, widgets and question cards alike), T3 answers (`/respond`, `/approve`,
`/secret`) count as writing, and the page's chat read does not end a turn whose message Hermes has not stored yet
(`lib/sentNow.ts`, 20 s, by the count of stored user messages, so a message stored with its attachments' text never
shows twice): it stays at the end of the chat until Hermes has it. The iPhone has its own rule without a time limit (`ios/Jeff/Core/SentNow.swift`). `GET /api/sessions/:id/messages` hands it everything Alex wrote (`server/hermes/turns.ts`): messages Hermes joined into one turn one by one (`sentParts` in `web/src/lib/appNote.ts`; the note between them no longer hides the later ones, on the web either), and his answers to clarify questions (`answer`), each with `at`. Every reader of raw Hermes rows, server and web, goes through `ownRows` (`web/src/lib/compaction.ts`) before the note is cut: Hermes' own summary of older turns (context compaction) never shows, the real words stored in the same row stay whole. What Alex says while Jeff works (Hermes' `steer` rows) shows as his message, without Hermes' frame and only once, on the web and the phone alike. A record without a `profile` finds it through `profileOf` (`server/hermes/runtime.ts`); a history Hermes no longer has is a note, not an error 500. `POST /api/sessions/:id/unread` clears `readStateAt` and `seenAt`. The Eingang drops read answers before building cards
(`isReadAnswer(inboxView(s))`); `readHold` keeps the state a session had when it was opened until the view closes, and
blocks reading for the rest of a visit that marked it unread. Notices (`server/notify`) are unchanged: a "Fertig" notice
goes when the session is seen, which reading always includes.

### Sub-sessions: main session → orchestrator → worker

A session can start another one and own it (`parent` in `data/sessions.json`). The usual case: a Hermes
session (the orchestrator) starts a T3 run (the worker) with the plugin tool `jeff_start_session`.

- **Who is the parent** is decided by Hermes, not the model: the plugin (`hermes-plugin/jeff`) passes the
  `session_id` Hermes hands every tool call. The plugin talks to `/api/agent/*` with the bearer token in
  `data/agent-token` (`server/sessions/agent.ts`). Follow-ups and the orchestrator close are for its own children;
  the app-steering tools below work on every session.
- **Results go to the parent, inside Jeff.** Each new answer, question or failure of a child is sent into
  the parent as its next message (`reportToParent`, after a short wait so T3's full last words are there).
  The orchestrator checks it against its brief and tells Alex what stands. Nothing goes to Buzz; there is
  no channel to choose, so agents never ask where to report.
- **The orchestrator closes its own children.** After checking a child's result against its brief, the
  orchestrator calls `jeff_session_close` (`POST /api/agent/sessions/:id/close`, optional `note`). It goes
  through the same `closeSession` as Alex's "Erledigt": done + `closedAt`, and a T3 child is settled in T3
  (`T3Harness.act`). A child still running or waiting for a decision is refused (409) unless `force: true`,
  which stops it first. A follow-up with `jeff_session_send` opens a closed child again and unsettles it in T3.
- **Steuern nur eigene Kinder; schreiben an jede Session** (Alex, 19 Dec). Status and close work on the caller's
  own children only (403 otherwise). `jeff_session_send` (`POST /api/agent/sessions/:id/send`) reaches every
  session the agent can find (`jeff_sessions` with `query`, `GET /api/agent/sessions?q=…|all=1`, not archived):
  its own child gets a follow-up whose answer comes back; any other session gets the text with the header
  `[von Session „<caller title>“]` as a normal message (web and iOS), the target is marked running. No parent
  change and no report back. To a working Hermes session the message goes into the running turn, not behind it
  (Alex, 29 Dec; `deliver` in `index.ts`): `web/src/lib/liveTurn.ts` reads the session (`session.resume`), then
  `session.steer` with its `execution_generation`, once more when the turn changed. The answer's `delivery` is
  `steered`, `next` (nothing ran, or T3: its next run) or `unclear` (line lost or timeout: `ok: false`, never sent
  again by itself), with a German `say`. An open question or approval is not answered by it: the message is read in the
  same turn afterwards (`asking: true`), the session keeps waiting. Reports to a parent, notes and outbox results stay
  ordinary next messages. Alex's own words from the phone (`sendAsAlex`) and the page (`submit`) steer the same way,
  files by their path. Stop (`stopTurn`, same file; button, `/stop`, tool, close with force) needs the generation
  too: without it Hermes answers `stale_generation` and stops nothing. Nothing running is a success. Unknown id 404, archived 409, the caller itself 400. `/relay` stays as the explicit
  route for older plugins.
- **Die ganze App steuern** (Alex, 20 Dec): what Alex can do in the app, an agent can do with a tool, through
  the same server functions as the app's routes. Status of any session (`GET /api/agent/sessions/:id`, `own`),
  search with filters (`jeff_sessions`: area, project, state, archived); `jeff_session_project` and
  `jeff_session_update` (`POST /api/agent/sessions/:id/update`: area, project, title, archived);
  `jeff_session_action` (`…/action`: close, reopen, stop, seen; close refuses running/waiting without force);
  `jeff_projects`, `jeff_project_create|close|reopen` (`/api/agent/projects…`); `jeff_start_session` takes
  `project`; `jeff_calendar` (`/api/agent/calendar`); `jeff_reminders`, `jeff_reminder_set` (on a WhatsApp/Buzz
  message, like "Erinnern"). Sessions and projects may be named as spoken (ids, names, unique parts; ambiguous
  409 with the candidates). Never delete: there is no delete tool. Every answer carries `say`, one short German
  sentence. GPT Live (web and iOS) hands everything to a Hermes session, so it has the same tools; its
  instructions (`server/voice`) tell it to delegate app steering and confirm briefly.
  Dictation (`POST /api/voice/transcribe`, `server/voice/transcribe.ts`, web and iOS): whisper.cpp on mini1. A long
  recording is cut at its pauses into pieces under 28 s (`split.ts`), each with its own language, because whisper given it
  whole lost most of a long one; a piece with too few words is cut finer once. About 2 s for 10 s of speech, 7 s for a
  minute, 30 s for five.
  **Seeing (28 Dec, `gpt-live-1.2`; `JEFF_LIVE_MODEL` goes back):** the page's offer always has an empty send-only video line
  (H.264), which asks for nothing; sharing puts a track on it (`replaceTrack`), stopping takes it off, no new offer
  (`web/src/lib/liveShare.ts`). gpt-live-1.1 takes that line in its answer too but never looks, so `/api/voice/live` says
  `video` (`seesVideo`), and the button shows only with it. Readable before smooth: `contentHint` detail, 5 pictures a
  second at most, 1920 px. Start and end go to the voice as `session.instructions.append`. With client delegation Hermes gets no
  video: the page adds one JPEG (`grabStill`; the last picture is held from the start, because a still screen sends none) as an
  attachment, inline into an open Hermes session, uploaded for a new one; if it fails the question goes without it.
  Electron (`app/screenshare.cjs`): macOS' own picker through `setDisplayMediaRequestHandler({ useSystemPicker })`, on the
  Jeff page's session only; without that picker the request is refused, never a whole screen by itself. Electron may not
  report a cancelled picker, so the page never waits for it, and it cannot tell a cancel from a failure, so only a refusal
  right after the click is explained.
  iPhone and iPad (`ios/Jeff/Core/LiveCamera.swift`): the same with the camera, `sender.track` set and cleared. It sends
  1280x720 at 5 pictures a second: the call agrees on H.264 level 3.1, and above that iOS encodes nothing, without an error
  (`testPicturesReachTheOtherSide`). The pixels go out upright: the line refuses the `video-orientation` extension. The still is taken from the camera's own Full HD picture and travels as an ordinary
  upload with `optional: true`: if attaching fails or takes over 15 s, the server sends the words without it. The capture
  session is kept off the call's audio session.
  The Apple Watch calls GPT Live too, without WebRTC (watchOS has none) and without its own way to the server: its
  sound goes over WatchConnectivity to the iPhone, which relays the binary frames over one WebSocket
  (`/api/voice/watch`, `server/voice/watch.ts`); the server opens the GPT-Live session over OpenAI's WebSocket
  (`wss://api.openai.com/v1/live/sessions`, 16 kHz PCM; the key stays on mini1), passes delegations to the iPhone (it
  asks Jeff's chat session, as the iPhone's own call does) and ends every call it cannot see any more (iPhone silent
  10 s, 15 minutes at most, one call at a time), so no voice session runs on unseen. The watch plays half duplex
  (Alex stops Jeff with a tap: `cut`), and reports each call (route, engine, frame counts, a crash's reason) through
  the iPhone into the server log (`/api/voice/watch/report`). Details: `ios/README.md`.
  **The call's Unter-Sessions (29 Dec, `web/src/lib/callStand.ts`, Swift twin `ios/Jeff/Core/CallStand.swift`, same rules and
  words):** before, the voice got only the answer to its own hand-off, so it knew nothing of what Jeff had started. Now a
  pure state machine looks at the session list every 250 ms: children of the call's session go to the voice as
  `session.thinking.append` (documented as not spoken; whole each time, 1.5 s bundled, at most ten titles, no content), news
  as one `session.commentary.append` (spoken), `delegation_id: null`. OpenAI documents neither a turn end nor that commentary waits for a pause,
  so the pause is measured here: 1.5 s without a transcript delta and without sound (WebRTC levels, the watch's PCM).
  `session.instructions.append` is not used: it may interrupt speech. "Only when I say Jeff" is also heard in Alex's
  transcript, because commentary makes the voice speak; then the news goes as thinking. Later answers of Jeff are told
  from the ones to a hand-off by their text. A refused append (`stand_…`) never ends the call. The watch: the iPhone names
  the call's session (`Kind.session`), the server looks at its own list.
  **When his words go to Jeff (29 Dec, `web/src/lib/callTurn.ts`, Swift twin `ios/Jeff/Core/CallTurn.swift`, the server uses
  it for the watch):** `session.delegation.created` carries no words and no end of a sentence; sending what was heard so far
  cut a sentence at a pause to think. Now a hand-off waits until Alex is quiet: 0.5 s after a full stop, 1.2 s without one,
  2.5 s after a word or comma that cannot end a sentence, at least 0.4 s after the delegation (late transcripts); quiet time
  before the delegation counts. Delegations meanwhile are the same hand-off. What he says right after one is an addition,
  also without a delegation. While Jeff works every hand-off goes into the running turn (`session.steer`; iPhone and watch
  over `POST /api/voice/add`, `server/voice/add.ts`), a still by its path, because a message with an inline picture, like
  every plain send, waits behind the turn (Hermes' `busy_input_mode: queue`). Nothing took it: it goes as the next message.
  Nobody knows: it is not sent again, the voice says so. One answer is said once. Hanging up sends a finished order, never
  half a sentence.
  On the web the call belongs to the app, not to a view (28 Dec): `web/src/lib/gptlive.ts` holds the one line (a second
  start does nothing while it runs; mute and hanging up work at once, also in a hidden window),
  `web/src/lib/phone.ts` says who is called (`callJeff` = its own session without Bereich, `callFrom(session)` = linked)
  and `ui/CallBar.tsx` in the app's frame shows it. Every hand-off carries where Alex is (`lib/place.ts`: page, project,
  session title and id) behind the "Attached Context" mark, hidden in transcripts. While a call runs a new build waits
  with its reload, the call's session counts as open in front (`/api/notify/presence`, device `mac-anruf` / `web-anruf`),
  and an answer the voice has got counts as read, so nothing is told twice.
  Outside Jeff's window (Mac) everything is a remote control of that one call: the page tells its state over the preload
  (`jeff.call`), `app/callpanel.cjs` shows the floating panel (a non-activating NSPanel) and sends orders back as the fixed
  event `jeff-call`. Closing the window during a call only hides it; the page is not throttled. The launcher (command and
  ⌃⌥J) asks over distributed notifications (`app/launcher.cjs` `callLink` ↔ `mac/JeffLauncher/Platform/CallLink.swift`,
  `dev.mosesgdev.jeff.call.request` / `.state`; a repeated id runs once). **No link starts a call**: `jeff://` (`app/link.cjs`)
  knows only views, and no address of the web app does either, since any web page can open one and would open the
  microphone (tests: `app/callpanel.test.cjs`, `web/test/telefon.browser.test.ts`). iPhone and iPad: the App Intent
  `CallJeffIntent` ("Jeff anrufen": Siri, Kurzbefehle, Action button); the app has no URL scheme.
  Started while a session is open (the start composer beside it), the call knows that session: `/api/voice/live`
  takes `origin` (its id), builds a compact context (title, Bereich, project, state, open question or approval, the
  last 14 turns shortened, at most 6000 characters; `web/src/lib/voiceOrigin.ts`) into the voice model's instructions
  and returns it; the page starts the call's own Hermes session with it as the first message's attached context
  (hidden in transcripts) and links it with `voiceFrom` (shown under the origin's Unter-Sessions, web and iOS; never
  reports back). When the call ends, `/api/voice/ended` leaves a quiet note in a Hermes origin.
  Every client starts a call's session with `call: true`; `/api/voice/add`, `/api/sessions/voice` (with `text`) and
  `/api/voice/ended` feed `callSaid` / `callEnded` in `server/sessions/index.ts`, which sort it (PRODUCT.md "Anrufe werden
  auch zugeordnet"); what was said until then is kept on the record (`callSort`), so a restart loses nothing. T3 turns come from
  the T3 agent's `/sessions/digest?turns=1`.
- **WhatsApp senden nur mit Freigabe** (Alex, 21 Dec): Alex releases a send in the session, typed or spoken (in the
  car, hands on the wheel), never by a required click. The agent first names recipient, text and file name (readable
  aloud; GPT Live reads them out and passes his answer on verbatim, `server/voice` LIVE_BASE), Alex says yes, then
  `jeff_whatsapp_send` (`POST /api/agent/wa/send`: chat, text, optional `file_path` under `whatsapp.sendDirs`, default
  `~/.hermes/cache`, and `approval_quote` = his words verbatim) sends at once (`server/whatsapp/outbox.ts`
  `sendApproved`). Without `approval_quote`: 428, nothing sent. Every attempt is one line in
  `data/wa-send-audit.jsonl` (quote, caller session, chat, text, file, message id or error). The server streams the
  file to the service's `/upload` and sends it by token (a document under its own name unless it is a picture or
  video), reads the message back (id, type, file name) and waits up to 8 s for the delivery ack.
  Optional extra: `card: true` leaves a Freigabe card (live `wa.outbox`, Eingang on web and iPhone, Senden/Verwerfen,
  8 s Rückgängig, `/api/wa/outbox/decide`, an app route the agent token cannot reach); its result goes back into the
  asking session as `[WhatsApp-Freigabe] …`. `jeff_whatsapp_send_status` (`GET /api/agent/wa/send/:id`) reads both.
- **Eingang:** a child's answers and failures don't make cards (they belong to the orchestrator). A
  decision a child waits for does, because that is Alex's.
- **UI:** children sit indented under their parent in the Bereich; the session view shows "Gestartet von"
  and the "Unter-Session" rows.
- Replaces older MCP servers for T3 and WhatsApp, whose `t3_start` could only report into a
  Buzz thread.

## Browser and terminal beside a session

- **Browser pane** (`web/src/ui/views/SessionPane.tsx`): the same `browser:*` IPC as the Browser page. The
  pane opens its own tab, reports its page area with `setBounds` and closes its tabs when it closes; "Im
  Browser öffnen" keeps the tab and switches to the Browser page.
- **Annotate mode** (pick icon in the pane's toolbar, ⌘D, Esc ends it; idea and parts from Gui, see NOTICE):
  `app/annotate.cjs` injects a picker into the tab's top frame in an isolated world
  (`executeJavaScriptInIsolatedWorld`). The page gets no API, global or message channel; main *pulls* the
  picker's next event (hover, element click, area drag, Esc) through its own call. React component names are
  read once per hover/pick by a read-only function in the page's world (no `_debugSource` in React 19: name
  only, never a guessed line); Astro's `data-astro-source-*` are read from the DOM. Everything is checked in
  main (`checkEvent`, `checkReact`, `checkArgs`, tests in `app/annotate.test.cjs`), then sent as
  `browser:annotate` with a JPEG crop (< 100 KB) and a still of the view. The pane shows the still while the
  quote popover is open (the native view would cover it) and offers the pick there (`offerPick`). An element
  or area quote (`web/src/lib/pick.ts`) carries picture, label and page data; in the message the page data is
  fenced with a random tag and marked untrusted, Alex's note stays outside it, and the picture goes as a real
  attachment (Hermes inline, T3 uploaded to its Mac like any file). Composers without attachments send the
  text and say the picture did not go along. `pnpm test:app` runs `app/test/annotate.e2e.cjs` in Electron.
- **Marking in the document viewer** (`web/src/ui/views/MarkLayer.tsx`, `web/src/lib/mark.ts`): the same quote for a file.
  Pictures and PDF pages are cropped from what the page itself drew. PDFs are drawn with pdf.js (`PdfView.tsx`, loaded with
  the first PDF, its worker and decoders as build assets) because Chromium's viewer tells the app neither page nor scroll
  position nor picture. The HTML preview stays `sandbox=""`; `shell:capture` (app/main.cjs) returns a JPEG of that part of the
  window. Tests: `mark.test.ts`, `web/test/markieren.browser.test.ts`.
- **Device sizes** (device icon in the pane's toolbar, native menu, ⌃1–⌃4; idea from Gui's Viewports): Desktop
  fills the pane; Laptop 1440×900, Tablet 820×1180 and Mobil 390×844 render at exactly that CSS size. `app/browser.cjs`
  emulates the device through the tab's own DevTools protocol client (`Emulation.setDeviceMetricsOverride` with
  `scale`, touch for Tablet and Mobil, an iPhone user agent for Mobil); the page lays out at device size and Chromium
  maps input back, so annotate and agent steps work in CSS px unchanged. Only `browser:bounds` sizes the native view:
  the override goes out with `dontSetVisibleSize`, else Chromium grows the view to the unscaled device on every
  navigation and reload, over the pane's edge, while `getBounds()` still reports the old size (27 Dec; test
  `app/test/device-size.e2e.cjs`). `web/src/lib/viewport.ts` fits the device
  into the stage (centred under a label like "Mobil 390×844 · 62 %", never above 100 %) and converts pick rects to
  stage coordinates (tests in `viewport.test.ts`). Screenshots of an emulated tab (annotate crop and still, agent
  `shot`) come from `Page.captureScreenshot` with a document clip: `capturePage(rect)` cuts wrong under emulation.
  While annotate is on, mouse stays mouse (hover). The choice is kept per session (`jeff-pane:<sid>`.vp); "Im Browser
  öffnen" resets it and detaches the debugger, so the Browser page never sees emulation. A pick names the device
  ("Gerätegröße: Mobil 390×844") in its source line and page data.
- **The app page keeps its view** (`app/keepview.cjs`, 28 Dec): the server gone (a deploy, the tunnel) or a crashed
  renderer loads the page again with the last view's hash, every 3 s until the server answers; three crashes within a
  minute start without the view. A failed or aborted *frame* never reloads the page: before, a widget whose `srcdoc`
  was set twice threw Alex out of the session. The page avoids such aborts itself (apps not restarted yet): a widget
  gets its document once, and a mail or PDF still loading is moved out of sight, not removed (`web/src/ui/Frame.tsx`).
  Test of the whole app against a stand-in server, invisible: `app/test/widget-session.e2e.cjs` (in `pnpm test:app`).
- **Terminal pane**: xterm.js in the page, a WebSocket `/api/term?session=<id>` on the Jeff server (app
  origin only, like `/api/gw`). A shell is a login shell on a pty (`server/term/shell.py`, python3 `pty`, no
  native Node module) with a clean environment (never the server's keys). Hermes sessions get a shell on
  mini1 in the repo their recent terminal commands used (Hermes' state.db), else the Bereich's repo or
  vault folder, else home. T3 sessions run on the MacBook: the server passes the socket through to the T3
  agent's `WS /term?id=` (bearer token, over the reverse tunnel), which opens the shell in the thread's
  working folder. Frames: binary = terminal bytes, text = JSON control (`resize`, `info`, `exit`).

## Projekte and meetings

- `server/projects`: a project is a folder with a context.md inside the Bereich's vault folder; `POST /api/projects`
  writes one through `addToOps` (the /ops writer lock, one commit, push). Sessions store `project` (and `meeting`, the
  meeting they came from) in `data/sessions.json`; a child inherits its parent's project, a move to another Bereich
  drops it. `GET /api/documents` lists the non-note files of a Bereich or project, `GET /api/vault/file` serves one.
- Projektkontext (`server/projects/page.ts`): `parsePage` reads Ziel/Stand/Regeln from context.md, `factsIn` the
  Bereich's memory files (front matter `project:` files a fact under a project), `brief` builds the start block
  (4,500 characters at most). `GET /api/projects/page` and `GET /api/facts` feed the right column. The registry sends
  the block once per session: `startSession` hands it to `harness.start` as `context`; afterwards the record's `ctxDue`
  (owed, set by a project change or a slash first message) is taken by the wrapped `harness.send`, or by the page's
  own Hermes line through `pageLine` in `server/hermes/note.ts` (which maps the gateway's runtime id back to the
  stored one). `ctxSent` records what went; writes flush at once so a restart sends nothing twice. The block sits after
  `[Jeff · App]` (`web/src/lib/appNote.ts`): Hermes' note stripping hides it, and T3 text is cut in the SSE pipe, the
  preview, the namer, `turns` and the web transcript; activity search drops hits inside it.
- Koordinator (`server/projects/coordinator.ts`, `coordinatorText.ts`; Alex, 22 Dec): `setSettings` in
  `server/projects/index.ts` writes `koordinator: an` / `koordinator-sessions: N` into context.md's front matter
  (`withFront` keeps every other line, one /ops commit). `askCoordinator` makes the project's one Hermes session on
  Alex's first message (`coordinator: <project>` on the record; a per-project lock against two windows) with the
  instruction (≤ 1,500 characters; a long project name is shortened, never the rules) in the first message's hidden
  context; later messages go through `sendAsAlex`. What rides behind Alex's messages is decided in one place,
  `takeContext` (`server/sessions/index.ts`), and only while `activeProjectOf` says yes: the instruction when the record's
  `coordVer` is missing or older than `COORD_VERSION` (raise it when the text changes in substance; coordinators from
  before get it that way), else `COORD_REMINDER`. `coordVer` is written before the send and taken back when the send fails,
  so it goes once, also across a restart. The server's sends of Alex's own words use `sendOwn`; `h.send` (reports, notes,
  relays) carries neither. The web page's own Hermes line runs through `pageLine` (`server/hermes/note.ts`): it adds them to
  `prompt.submit` and to `session.steer`, reads Hermes' answer to undo a refused one, and takes off the page's
  `jeff_command` mark (a slash command's expanded text, which carries nothing). An answer to an open question
  (`clarify.respond`) is no message and carries nothing. `sentParts` (`web/src/lib/appNote.ts`) cuts both blocks, also with no
  display note before them (steers). `POST /api/agent/sessions/start` goes through `coordinatedStart`: a caller that
  is an active coordinator (on, project open) starts while fewer of its children run than its limit and nothing waits;
  else the task goes into `data/coordinator-queue.json` and the answer says `wartet`. `drain()` (single flight) runs on
  every `session.changed` / `projects.changed`, 10 s after start and every minute; a failed start is told to the
  coordinator once (`tellSession`) and leaves the queue. Switching off with tasks waiting is refused (409) until the
  request says `waiting: "start" | "drop"`. Routes: `GET /api/projects/coordinator`, `POST /api/projects/coordinator/send`,
  `POST /api/projects/coordinator/remove`, `POST /api/projects/settings`. Web: `web/src/ui/views/Coordinator.tsx`
  (`CoordinatorView`, `CoordSide`, `ProjectSettings`), `lib/reports.ts` (report lines), `lib/bereichModel.ts` (the
  coordinator is no row, its children not nested); iPhone: `ios/Jeff/Views/Koordinator.swift`, `Core/Report.swift`.
- Ein anderes Projekt fragen (`jeff_project_ask`, `GET /api/agent/projects/ask?project=&question=&area=&caller=`,
  `server/projects/ask.ts`): the question becomes terms and a time (`askTerms.ts`), every session of the project is
  searched in full, the best cut-outs go out as JSON of at most `ASK_MAX` characters. Hermes rows come from its state.db,
  opened read-only (asking the gateway would resume each session); T3 threads from the agent (`GET /sessions/search`, the
  same `agent/search.ts`), which reads T3's own transcript endpoint: `subscribeThread`'s snapshot is bounded to about the
  last 70 items. An agent older than the route answers 404: then its last turns, and `unread` says so. 25 s for all.
- T3 model fallback (`agent/model.ts`): when T3 refuses the requested model ("… is not advertised … Advertised
  models: …"), `scripts/t3-agent.ts` starts once more with the newest Opus of that same list and returns the model it
  used; the session record keeps `model`, the start's answer names it.
- `server/meetings` (ported from legacy-app, read-only on the vault): `parse.ts` reads a Recall note, `assign.ts` places
  it (Alex's correction, title, calendar invite, listed or learned people, Bereich name, config fallback), `index.ts`
  lists, summarizes with one `hermes chat --oneshot --source tool` run (cached in `data/meetings-cache/`), keeps ticked
  promises and corrections in `data/meetings.json`, and adds the coming calendar events with their prep. Config:
  `meetings: { vault, area, me }`.
- Gespräche mit Jeff (`server/meetings/talk.ts`): a Hermes session Alex mostly spoke, or switched on with "Als
  Gespräch speichern" (`conversation` in `data/sessions.json`, `POST /api/sessions/:id/conversation`), is a meeting of
  category `gespraech` (id `gs-<hash>`). Spoken messages are counted per session (`voice`): the phone sends
  `voice: true` with GPT Live; the page remembers what dictation and GPT Live produced (`web/src/lib/voice.ts`) and
  marks a message that is mostly that (`/send`, `/start`, `/answer`, or `POST /api/sessions/voice` for its own Hermes
  line). Its turns (no tools, no `[Jeff · App]` note) are the transcript; the same headless run summarizes it on its
  own once it is quiet (again after it grew), also naming the Bereiche it is about: one → that Bereich, several →
  Persönlich; Alex's correction goes through the meeting's project endpoint. The detail lists the session and its
  children (`parent`) with their state.

## Heute and Zusagen

- `server/zusagen` (Heute, step 1 of the build list from the Heute-Artefakt V3): Alex's promises as their own records in
  `data/zusagen.json`: to whom, the meeting they came from, the deadline as said and as read (`parseDue`), the first
  deadline, status (offen / erledigt / verworfen), linked sessions and a log of every change. They come over from the
  meeting summaries (`promiseSources()` in server/meetings: Alex's own promises, from 14 days back on the first run,
  every newer meeting after that, each promise once). A tick on Heute ticks the promise in the meeting
  (`setPromiseDone`) and a tick in the meeting view follows here. Before a meeting (`comingMeetings()`), the card on
  Heute shows the open points with its people (promised to someone in it, or same series) and the three most binding
  with their progress (from linked sessions) and one neutral sentence; 5 minutes before, one notice goes to the Mac and
  the iPhone through server/notify (target view `heute`). `GET /api/zusagen?at=<ms>` shows the card as at that time.
- The web page `views/Heute.tsx` is the rail's first entry; the first open of a day without a link starts there.
- Heute liefern (step 2): the three most binding open Zusagen with the capacity in plain words (`lib/heute.ts`: free
  time between today's timed events within the working hours, from now, minus 1 h buffer; Alex's own time per Zusage
  15/45/90 min, Jeff's estimate from the verb until Alex taps it). An overdue one that does not fit gets a draft to
  agree a new date; "Im Chat öffnen" opens the WhatsApp chat with the text in the field (the chat's restore event).
  Nothing is ever sent by Jeff.
- Jetzt and the day line (step 3): Jetzt is Alex's own step for the most binding Zusage that fits today
  (`stepOf`: delegieren / schreiben / testen / entscheiden / besprechen, never the building itself), with one black
  button (An Jeff geben starts a session and links it to the Zusage; Chat öffnen; Session öffnen), Später (the next
  one, per device and day) and Sprechen (calls Jeff, `lib/phone.ts`). Alex's own time per Zusage follows from that step
  (15 for writing or deciding, 45 for handing over and accepting, testing, talking). The day line runs from now:
  what is over in one line, events, focus blocks, 15 min after each focus block and 1 h before the end kept free.
  A Bereich with "Fokuszeit täglich schützen" (Bereich settings, `focus` in data/areas.json) and no focus block today
  gets a free hour offered; "Schützen" writes it into Google through server/plan.
- Braucht dich (step 4): only sessions waiting for Alex (a question or an approval), at most three, answered on the
  page with QuickAnswer (offered choices, Erlauben / Ablehnen, a reply), the longest waiting first, the rest as one
  line to the Eingang. Hidden when nothing waits. A count of blocked sessions waits for a real `blocked_by`.
- Rituals (step 5): until 11 the Jetzt slot is the morning briefing (focus time today, what fits, what finished
  overnight, a question only for an overdue Zusage that does not fit; "Anhören" uses the system's speech synthesis on
  the device). From 90 minutes before the end of the working day it is the evening dump: dictation (`record()`),
  `POST /api/heute/abend` writes it into Persönlich's `daily/<YYYY-MM-DD>.md` in the vault (one commit through the
  /ops writer), and a Jeff session in Persönlich sorts it under fixed rules (Zusagen never moved, only a draft to
  agree a new date; ticks only after Alex says yes). Both are dismissed per device and day.
- Jeff checks what is done (Alex, 22 Dec: most of it was done already, no manual ticking): every morning from 7 and
  whenever new open Zusagen come in, one headless Jeff run (`oneshot` from server/meetings, `checkPrompt`) gets the open
  Zusagen and the sessions of the last 30 days and checks with his own tools. What is done with concrete evidence is
  ticked by Jeff (here and in the meeting), the evidence in the log; "Stimmt nicht" on Heute opens it again, and Jeff
  never ticks one Alex re-opened. Without evidence it stays open. `POST /api/zusagen/check` runs it now.
- Heute is deliberately small: Jetzt (or briefing / meeting / evening), the rest of today as a few lines, Braucht dich
  (only when something waits), Heute liefern (three), one line for what Jeff ticked, the other Zusagen folded away.

## What was left behind

The predecessor's sales, ads, fleet, X replies, clips, Cloudflare, live view, moves, changes, Slack, plugins,
Vercel board, iOS/mobile/capture/Tauri apps, the old app frame and sidebar, and the legacy CSS.

## Browser: decisions from Alex (5 Dec 2026)

- **1Password is required.** First try the 1Password extension through `session.loadExtension`. It
  depends on native messaging to the desktop app, which Electron may not support. If it doesn't work,
  fall back to 1Password's own autofill for Mac apps, and verify it in the Jeff window. Outcome (22 Dec): the
  extension runs, with a native channel Jeff provides itself; see "Browser" above.
- **DRM video (Netflix, Spotify web) is not needed.** Keep the stock Electron build.
- **Bring cache and logins over from Dia on the MacBook.** Dia is Chromium-based. Import its cookies
  (and with them the logged-in sessions) into `persist:jeff-browser`, once and on Alex's click. The
  cookies are encrypted with the "Dia Safe Storage" Keychain key, so macOS asks Alex to allow it.
  Passwords come from 1Password, not from Dia. The HTTP cache is not worth copying.

# Jeff WhatsApp service

A WhatsApp linked device (Baileys 7, plain WebSocket, no browser) that Jeff's server (`server/whatsapp/`) talks to:
HTTP + SSE on `127.0.0.1:4320`, bearer token in `$WA_DATA/token`.

Node 24+ (native TypeScript type stripping, `node:sqlite`), no build step.

```
cd services/whatsapp
pnpm install
node index.ts --pair          # once: QR in the terminal
node index.ts                 # the service
```

## State

Everything lives in `WA_DATA` (default `~/.local/share/jeff-whatsapp`, mode `0700`). Jeff's server reads the token
from `whatsapp.tokenFile` in `config/jeff.json` (default `~/.local/share/jeff-whatsapp/token`).

| Path | What |
|---|---|
| `auth/` | Baileys `useMultiFileAuthState` (the session keys: full access to the WhatsApp account) |
| `token` | 32 random bytes as hex, mode `0600`, generated on first start. Jeff's server reads it per request |
| `wa.db` | SQLite (`node:sqlite`): `chats`, `messages`, `reactions`, `names` (saved / push / group names and the LID to phone pairing), `uploads`, `raw` (the original WhatsApp messages: media keys, retry payloads) |
| `media/` | Decrypted media cache: at most 64 MB per file, least recently used pruned above 2 GB |
| `avatars/` | Profile picture cache (3 days; "no picture" is remembered for a day) |
| `uploads/` | Big files posted to `POST /upload`, deleted once sent, or after 24 h |

Env: `WA_DATA`, `WA_HOST` (127.0.0.1), `WA_PORT` (4320, `0` = ephemeral), `WA_HISTORY_DAYS` (14: how far back the
first history sync is ingested), `WA_LOG` (pino level of Baileys, `warn`), `WA_SEND_DIRS` (`:`-separated directories
whose files `/send` may send by path, default `~/.hermes/cache`).

## Pairing

WhatsApp > Settings > Linked devices > Link a device.

```
node index.ts --pair                       # QR in the terminal
node index.ts --pair --phone 4366012345678 # 8-character code instead: "Link with phone number instead"
```

`--pair` does not start the HTTP server. After the link it stays until the first history sync has gone quiet (up to
3 minutes), so the chat list is filled, then exits. **Stop the service while pairing**: two processes must not share
one session. The daemon (`node index.ts`) itself never prints a QR; without a session it answers
`/health` with `state: "needs_link"` (`status: "pending"`) and `/chats` with `503 {state: "needs_link"}`, which the app
shows as "needs linking". It notices a session appearing in `auth/` within 10 s.

If the linked device is removed on the phone, the service reports `needs_link` again and stops reconnecting: move
`auth/` aside and pair again.

## Running under launchd

The template is `deploy/dev.mosesgdev.jeff.whatsapp.plist`; `scripts/install-launchd.sh` fills in the paths
(`JEFF_WA_DATA` in `deploy/local.env` sets `WA_DATA`) and loads it.

```
scripts/install-launchd.sh dev.mosesgdev.jeff.whatsapp
launchctl kickstart -k gui/$(id -u)/dev.mosesgdev.jeff.whatsapp     # restart
curl -s -H "Authorization: Bearer $(cat ~/.local/share/jeff-whatsapp/token)" http://127.0.0.1:4320/health
```

Two processes on one session kick each other off (`connectionReplaced`); the service waits 30 s before it retries
after that, but never run two.

The service exits cleanly on SIGTERM/SIGINT. An unpaired service idles instead of exiting, so launchd's restart loop
does not spin.

## Behaviour that matters

- **No online presence, no automatic read receipts.** `markOnlineOnConnect: false`, no presence updates, and nothing
  reads a chat except `POST /seen` (the app sends it when the user opens a chat with unread messages). `GET`s never mark
  anything read. `POST /unread` marks a chat unread on the phone too.
- **LID and phone numbers.** Chats and authors are keyed by the phone-number jid wherever WhatsApp told us the pairing
  (message `remoteJidAlt`/`participantAlt`, contacts, history `lidPnMappings`, Baileys' `lid-mapping-*` files). A chat
  first seen under a LID moves onto the phone-number chat once the pairing is learned. A name known for one id is the
  name of the other; saved names beat push names; WhatsApp's masked numbers (`+43∙∙∙`) never override a real name.
- **Unread.** Counts come from live incoming messages and from the history sync's per-chat count; a reply from any
  device, or reading on the phone, resets it. `markedUnread` is WhatsApp's own "marked as unread".
- **Reactions, edits, deletes.** Incoming and own reactions are kept per message and person (an empty reaction removes
  it); an edit changes the body; a delete for everyone turns the message into `type: "revoked"`.
- **Media.** Photos, voice notes, videos, documents and stickers are decrypted on first view and cached. `/media`
  answers with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox`, supports `Range`, and serves
  only browser-safe types inline (everything else as an attachment). The one exception is PDF: the sandbox CSP would
  block the browser's PDF viewer, so PDFs go out without it (still `nosniff`).
- **Reconnects.** Exponential backoff from 2 s to 60 s; immediate after "restart required"; 30 s after
  "connection replaced".

## Contract

All routes need `Authorization: Bearer <token>`; errors are `{ "error": "…" }` (plus `state` on 503).

| Route | Answer |
|---|---|
| `GET /health` | `{ ok, state, status, pending, paired, mode, me, chats, messages, clients, uptime }`. `state` is one of `ready` `starting` `needs_link` `disconnected` `down` |
| `GET /chats[?fresh=1]` | `{ me: {id,name}\|null, chats: WabChat[] }`, newest first; `503 {error,state}` unless `ready`. `fresh=1` re-reads group names first |
| `GET /messages?id=<jid>&limit=<n>` | `{ chat: WabChat, messages: WabMsg[] }`, the newest `limit` (default 60, max 500), oldest first |
| `GET /search?q=` | `{ chats: WabChat[] }`: chats and contacts by name or number (contacts without a chat have `contactOnly: true`), then chats with a matching message |
| `GET /avatar?id=<jid>` | the picture (`image/*`) or `404` |
| `GET /media?id=<msgId>` | the decrypted file (see above) or `404`/`413`/`502` |
| `POST /upload[?name=]` | raw body streamed to disk (up to 2 GB) -> `{ file: "<24 hex>", size }` |
| `POST /send` | `{ id, text, quoted?, media?: {mimetype?, file\|data\|path, filename?, asDocument?}, mentions? }` -> `{ ok, id, at }`. `quoted` is a message id, `file` an upload token (spent on success), `data` base64, `path` an absolute file under `WA_SEND_DIRS` (real path checked, `403` outside; type from its name unless given; anything but a JPEG/PNG/WebP picture or MP4/MOV/3GP video goes as a document under its own name; the file stays), `mentions` jids or digits. `text` is the caption |
| `GET /file-info?path=` | `{ path, name, size, mimetype, kind }` for a file `/send` may send by path (`kind`: `image` `video` `document`) |
| `POST /react` | `{ id: <msgId>, emoji }` (`""` removes ours) |
| `GET /members?id=<group jid>` | `{ members: [{ id, name, phone, admin }] }` (`[]` for a 1:1 chat) |
| `POST /edit` | `{ id: <msgId>, text }` (own text messages) |
| `POST /delete` | `{ id: <msgId> }` (own messages, for everyone) |
| `POST /unread` | `{ id: <chat jid> }` |
| `POST /seen` | `{ id: <chat jid> }` |
| `GET /events` | SSE. `data: {"type":"state","state":…}` first, then `{"type":"chat","id":<chat>,"msg"?}` on every change to a chat (message, reaction, edit, delete, read state), `{"type":"ack","chat","id","ack"}` on delivery/read receipts (1 sent, 2 delivered, 3 read), `{"type":"state",…}` on connection changes; `: ping` every 15 s |

`WabChat` / `WabMsg` / `WabReaction` are exactly the types in `web/src/wab.ts`; message types are `chat`, `image`,
`video`, `ptt`, `audio`, `document`, `sticker`, `revoked`, plus `location`, `vcard`, `poll`, `event` (one-line bodies).

## Fake mode and tests

```
WA_DATA=$(mktemp -d) node index.ts --fake     # no WhatsApp: sample chats, every action echoed, SSE events pushed
node --test test.mjs                          # boots --fake on an ephemeral port; also tests the Baileys mapping without a socket
```

`--fake` refuses a `WA_DATA` that holds a real session. In fake mode two extra routes drive the stream from outside:
`POST /__fake/incoming {chat, text, fromMe?, author?}` and `POST /__fake/state {state}`.

`../../node_modules/.bin/tsc -p tsconfig.json` typechecks the service (strict, erasable syntax only).

## Not done yet

- Older history of a single chat on demand (`fetchMessageHistory`): the chat list and messages
  come from the first history sync and live traffic only.
- Link previews, polls' votes and group events (joins, subject changes) are not shown.
- `sharp` (an optional Baileys peer, installed automatically by pnpm) makes picture and video thumbnails for outgoing
  media; without it, media still sends, just without a thumbnail.

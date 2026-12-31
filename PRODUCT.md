# Product — Jeff

What the Jeff app is, who it is for, what it says and what it refuses to be. Read this before you
design or build anything new in it. `DESIGN.md` says how it looks; this file says what it is and how
it talks. Where code and these two files disagree, the files are the intent and the code is the bug,
unless the file is marked as open.

Sources: the operating map (`design/redesign/operating-map.html`, 03.12.2026), the build brief
(`design/redesign/BRIEF.md`), the approved mockup v16 (`design/redesign/jeff-app-mockup.html`), the
redesign session of 03.12.2026 and the state in `design/redesign/PROGRESS.md`.

---

## 1. What Jeff is

**One window in front of everything Alex has going on.** Mail, Buzz, WhatsApp, calendar, tickets and
agent sessions all run underneath. Jeff shows only what needs Alex, lets him answer or decide in
place, and hands real work to a session in the right room.

- **Buzz is the carrier, not the front.** Threads, agents and the team live in Buzz. Alex should
  rarely have to open Buzz itself; Jeff shows the thread, its last messages and a way in. Jeff's Buzz view
  aims at the functions of Buzz Desktop (`docs/buzz-parity.md`), and its sidebar order (groups, favourites,
  mutes, sort, filter) is Buzz's own record, so a change in either app shows in the other.
- **Sessions are private.** Alex's work with Jeff stays in Jeff. Jeff never opens a Buzz thread for a
  session, never posts a session's answers into Buzz and never mirrors Alex's messages there, not in a
  Bereich's channel and not in a thread the session was started from. Buzz is read as material; what
  goes to the team is sent by Alex himself, one message at a time, from the Buzz composer (Jeff may
  draft it). Decision of 2026-12-05, after two session answers leaked into #general; it replaces "each
  session is a thread in its Bereich's channel".
- **Tailored to one person.** This is Alex's tool, not a product for many tenants. Personal is a
  feature: his rooms, his people, his rules.
- **Harness- and vendor-neutral.** Sessions in a Bereich are regular Hermes sessions by default; a
  T3 Code session is used only when the work needs it (coding in a repository). Gmail is the first
  mail layer. None of them may leak into the UI's structure or the data model. A
  new harness or provider is a new adapter, not a new screen.
- **Jeff is a person in the app.** The agent has a face (the 3D avatar), a voice (first person,
  German, short) and a place (top of the rail). Area agents are the same Jeff in another room, with
  that room's context.

## 2. Who it is for

Alex runs several businesses and client projects across three machines and five surfaces. He has
ADHD: busy screens overwhelm him, and an overwhelming tool gets abandoned. T3 Code is the benchmark
for calm: he uses it all day because it shows one thing.

The operating map found the real problem:

> He is not behind on work. He is behind on **answers** and **updates**.

109 unanswered Buzz pings, 41 open approval cards, 11 of 16 dev updates never sent, 201 unread mails.
Meetings are not the load. The load is five places that each hold something waiting on him, and no
place that tells other people where things stand. More screens do not fix that. Two loops do.

## 3. The two loops

Every feature should serve one of these. If it serves neither, it probably does not belong.

**Inbound: one list of who is waiting.** Mentions, real-person mail, chats, approvals and questions
from sessions are collected into the Eingang, each prepared so Alex can answer, approve, edit or put
it away in one step. Grouped by thing or by person. Oldest waiting first among people. **Jeff drafts, Alex
steers (17 Dec):** every card Alex should answer (a Buzz DM or mention, mail from a real person, a WhatsApp chat)
comes with Jeff's reply draft; Alex changes it with Steuern in the card. Sending it stays off for now (section 10).

**Outbound: updates leave without him.** A people ledger says who gets which update, how often and
where. Routine internal status posts as Jeff, marked as agent-written. Anything to a customer or in
Alex's name still waits for his yes. *(Open: the ledger has no data source yet and is removed from
the UI until it has one. Sending from the Eingang is inert for now. See section 10.)*

## 4. Product principles

1. **One main thing at a time.** One view in the stage, one item in Fokus, one primary action per
   card. No dashboards, no widget grids, no "overview" pages. When in doubt, show less.
2. **Only what needs him.** A thing enters the Eingang only if Alex has to act. Newsletters, alerts
   and automated mail are counted in one quiet line ("N weitere ohne Handlungsbedarf"), never listed.
   One rule decides "needs you", and every count in the app uses it (rail badge, greeting, lists).
3. **Prepared, not presented.** Jeff does the reading. A card arrives with the draft, the options or
   the proposed change already in it. Alex's job is yes, edit or no.
4. **Nothing leaves without him.** Every outward send in his name needs his explicit action, then
   goes out at once: sends from WhatsApp, Buzz and Mail have no hold and no "Rückgängig" (Alex,
   9 Dec 2026: "einfach sofort abschicken"); a failed send puts the text back into the composer with
   "Nicht gesendet – nochmal?". Eingang actions keep their undo. The only exception the product plans is internal status that
   Jeff posts under his own name, per the ledger, once Alex has switched it on.
5. **Work happens on the item.** Answering, deciding or digging deeper happens in Fokus on that item,
   not in a separate agent panel. If it grows into real work, it becomes a session in the right
   Bereich, with a forward link and an "In Arbeit" state on the item. When the session needs him or
   finishes, the item comes back.
6. **Nothing is lost.** Done items stay visible with what was done ("Beantwortet", "Ticket angelegt",
   "Session gestartet") and can be reopened. Erledigt lists the last two days; after that a done Ding stays
   done, hidden, as long as its source delivers the same item (a new message or answer is a new Ding).
   Later items come back on their own.
7. **Real data or nothing.** No fixtures, no examples, no placeholder content in the running app. A
   part without a data source is hidden, not faked. The Bauteile page is the only place for sample
   content.
8. **Show where it comes from.** Every item shows its Bereich and the real logo of the layer beneath
   (Gmail, WhatsApp, Google Calendar, Buzz, Multica, T3 Code, Jeff). Every session shows its harness
   and model inside the session, nowhere else.
9. **Honest state.** If something is local only ("Ablegen" does not archive in Gmail), inert ("Senden
   ist hier noch aus") or offline ("Jeff ist gerade nicht erreichbar"), the UI says so. Never claim
   an outcome that did not happen.
10. **Everything stays reachable.** Buzz, Mail, Kalender, WhatsApp, Browser, Terminal and Downloads
    remain full surfaces. The Eingang adds on top; it never removes access to the source.

## 5. Vocabulary

One word per concept, in the UI and in code comments. Use the UI word with Alex, the code word in
code.

| UI (German) | Code | Meaning |
| :--- | :--- | :--- |
| **Jeff** | `agent` | The agent. One identity across all rooms. |
| **Eingang** | `eingang`, `Item` | The list of things that need Alex. Not "Inbox", not "Today". |
| **Ding** (pl. Dinge) | `Item` | One thing in the Eingang: a mail, a chat, a decision, an approval. |
| **Bereich** | `area` | A room: one area of life or work (Firma, Kunden, Persönlich). Alex sometimes says "Channel" or "Raum"; the UI says Bereich. |
| **Session** | `Session` | A unit of agent work in a Bereich. A Hermes session by default, a T3 Code session only when the work needs a repository. |
| **Fokus** | `fokus` | Working on one Ding: the card grows to the middle, the margin thread beside it. |
| **In Arbeit** | `inWork` | A Ding that became a session and is being worked on. |
| **Braucht dich** | `needs-you`, `waiting` | A session or Ding blocked on Alex. Always blue. |
| **Läuft** | `running` | A session working without him. |
| **Fertig** / **Erledigt** | `done` | Fertig: a session finished. Erledigt: Alex handled a Ding. |
| **Später** | `later` | Comes back tomorrow at 8:00. |
| **Ablegen** | `put away` | Out of the Eingang without action. |
| **Wieder öffnen** | `reopen` | Brings a done Ding back. |
| **Module** | modules | Full surfaces at the bottom of the rail: Buzz, Mail, WhatsApp, Kalender, Browser, Terminal, Downloads. |
| **Mehr** | more | Other pages, plugins and the agent profiles. |
| **Aussehen** | look | Background, surfaces, light/dark per place. |
| **Bauteile** | components | The in-app component reference. |
| **Quelle** / layer | `layer`, `logo` | Where a Ding comes from (Gmail, Buzz, ...). |

Words the UI does not use: Dashboard, Workspace, Inbox, Feed, Task (say Ding or Ticket), Agent profile
names, provider or model names outside a session, "AI", "Assistant", "smart".

## 6. Information architecture

```
Navigation       the navbar on top (default; Alex 22 Dec) or, per device, the collapsed rail (⌘⇧S)
Rail (top)       Jeff (avatar, opens Jeff panel, ⌘J)
                 Eingang (count)
                 Bereiche (swatch, work/needs-you dot)
                 Neuer Bereich
Rail (bottom)    Module: Buzz, Mail, WhatsApp, Kalender, Browser, Terminal, Downloads
                 Mehr (other pages, plugins, Agenten)
                 User menu: Suchen, Aussehen, Bauteile, Einstellungen
Stage            one of: Eingang | Bereich | Session | a Modul | Bauteile
Overlays         Fokus (on a Ding), Aussehen sheet, Jeff panel, menus, toasts
```

- The navbar on top is the main view (Alex, 22 Dec: he uses only the navbar). It holds the same places: Jeff,
  Eingang and the Bereich switch left, search middle, modules and user menu right. The rail is the second form per
  device (⌘⇧S), collapsed (64px); its open form (200px) never appears in mockups, artifacts or screenshots.
- The iOS app runs on iPhone and iPad (Alex, 28 Dec). On the iPad the places are tabs on top (Jeff, Sessions, Eingang,
  Kalender, Buzz, Mail), with a list and what it opened side by side; links, artifacts, pictures and PDFs open
  beside the chat, inside Jeff (Alex, 29 Dec); calls (Meet, Zoom), mail addresses and other apps open outside. On the iPhone links
  open as before. Both get their notices at the same time. `DESIGN.md` §12 "iPad".
- **iPhone, one simple start page (Alex, 29 Dec: "muss viel simpler werden", like Claude).** The first tab greets Alex, shows at
  most one thing that counts now (Braucht dich before Termin before Zusage), one line "Heute" and one line "Sessions", and Jeff's
  field at the foot. Only Jeff, Eingang, Buzz and Mail stand in the navigation. Everything else is in the Seitenleiste (Jeffs Chat,
  Kalender, then the Bereiche with their projects and coordinators, the sessions, search, Profil) or in the field's plus (files, Bereich,
  commands, voice). Zusagen, Termine, Fokuszeit and "Wie war dein Tag?" are behind "Heute", by the web's rules
  (`Core/Tag.swift` = `web/src/lib/heute.ts`; change both together). The iPad's tab "Jeff" is the same page. `DESIGN.md` §12.
- **MacBook-Bildschirm (Alex, 31 Dec; iPhone and iPad only):** Alex sees and controls his MacBook from the app, through macOS's own
  Bildschirmfreigabe, or faster through the small program "Jeff Bildschirm" on the Mac. The device talks to the Mac directly, only through Tailscale, never
  through Jeff's server. The app refuses every address outside the tailnet. The password goes only to the Mac; it is kept only if Alex
  asks, in this device's keychain behind Face ID or Touch ID, without sync. In the background the picture is covered and the
  connection ends; back within 5 minutes it returns by itself, later Alex signs in again. "Text einfügen" types the text
  (over 200 characters or with line breaks only after a question, at most 10,000). "Mac entsperren" types his password and always asks
  first, since it lands in whatever field is active on the Mac. The Mac must be awake and logged in once after a restart (FileVault).
  With the Apple Pencil Alex clicks and draws at the exact place, but as with a mouse: Screen Sharing gets a place and a button,
  no pressure and no tilt, and Jeff says so instead of faking it. On a slow way (a Tailscale relay) clicking, typing and scrolling
  must stay usable: Jeff then asks for fewer colours and a smaller picture by itself ("Sparsam: Automatisch"), sharp again where Alex
  zooms in; An and Aus win. "Messwerte" shows delay, data, pictures and size, numbers only, never logged. Not on the web or in the Mac app (why: `DESIGN.md` §12 "MacBook-Bildschirm").
  **Schneller Stream:** Bildschirmfreigabe always stays as it is and is the way back: when the stream stalls, its program is not running or
  the Mac is locked, Jeff goes over to it by itself, with the login still in memory, and returns when the stream works. Without a
  login in memory it says so and offers the sign-in. Each device is paired on its own, with six digits compared and confirmed on the
  Mac's screen and on the device; the key sits behind Face ID or Touch ID. On the Mac a device is taken off the list at once, also in the middle.
  While somebody watches, the Mac shows who, with "Beenden"; ended there, or taken over by another device, nothing dials again by
  itself. Alex gives macOS's two permissions himself; Jeff never sets or works around them. Nothing of picture, input or keys is logged.
- Channels and agents sit at the top, modules and plugins at the bottom. Hermes profiles do not
  appear in the rail; they live under Mehr → Agenten.
- Fokus and floating panels never overlap: opening one closes the other.
- A new top-level view needs a reason that the existing five cannot hold. Prefer a state of an
  existing view.

## 7. Core flows

**Eingang.** Jeff greets ("Ich habe deine Kanäle geprüft. 3 Dinge warten auf dich."), shows the first
six Dinge, then "Alle N zeigen". Per Ding: the prepared card, its main action, Später, Ablegen,
Fokus (C). Nach Dingen / Nach Personen. Done Dinge fold into a quiet done card with the outcome line.
Empty: "Nichts wartet mehr auf dich."

**Antwortentwürfe: Jeff entwirft, Alex steuert (Alex, 17 Dec).** Every card that waits for Alex's answer gets one
reply draft from Jeff: Buzz DMs and @-mentions (Jeff's own DMs too, although his account is a bot), mail from real
people (not codes, alerts, no-reply or automation senders) and WhatsApp direct chats and group mentions. Cards without
an answer get none: approvals and session questions, followed threads, bots, newsletters. The server makes the draft
once per card in the background and keeps it with the source's stand (the newest message); a new message makes it old
and a new one is made. It is never made while a list is shown, and never for a card Alex put away or moved to later.
Mail reuses Jeff's mail draft (the same one the Mail page shows). Drafts are written on a cheaper model than Jeff's
own (`drafts.model`, default Haiku: 6–11 s, about $0.002 a draft). While Jeff writes, the card says "Jeff entwirft
eine Antwort …"; if it fails, "Entwurf schreiben" asks again (with the reason). Steuern is on every such card; on a
card without a draft it asks Jeff for one first. Card → Steuern → Senden, but Senden is still off: nothing goes to
Buzz, Mail or WhatsApp from a draft, also not as Jeff.

**Fokus.** The card grows to the centre; the list dims. Left: the draft or decision with its actions.
Right: the margin thread with Jeff, who first says why he prepared it like this. Replies are typed to
the Ding's kind: a ticket understands "Anna, Freitag", a calendar change understands a time, a
mail understands "förmlicher". Quick asks only where they fit the kind (no "Kürzer" on a ticket).
Esc closes.

**Ding → Session.** "Als Session weiterführen": title, Bereich, "Jeff nimmt den Verlauf und dieses
Ding mit." It starts as a Hermes session unless the work needs a repository, then as T3. The Ding moves to "In Arbeit" with the session's latest line and "Zur Session ↗". When the
session needs Alex, the Ding turns blue and counts again. When it finishes, it returns with the
result and a toast.

**Bereich.** Name and swatch, Jeff's one-line status, a blue hero for the first session that needs
Alex, running sessions, what finished today, and a composer that starts a new session there. Beside it the
side column: what waits in the Eingang there, the next Termine (Google Calendar), and the Bereich's notes and
memory from the Obsidian vaults. A click reads a note in place. The Jeff page adds the open points of /ops
(`ops/offen.md`) and Jeff's own memory, crons and skills.

**Decision (Alex, 2026-12-05): no Hermes profile per Bereich.** A Bereich is a #channel; one Jeff (Hermes)
works in all of them. The /ops Obsidian repo (`~/vaults/mosesgdev`, with `ops/` for the setup and
`projekte/<Bereich>/` for each Bereich; written on Mini 2 only) is the source of truth for what Jeff knows.
Jeff reads it, never a per-Bereich Hermes memory. A Bereich's folder is `areas[].vault`, or by default
`mosesgdev/projekte/<id or label>`; without one the side column names where it would go.

**Projekte, Meetings, Dokumente (Alex, 8/9 Dec).** A Bereich holds projects: folders with a context.md in its vault
folder (`projekte/<bereich>/<projekt>/`), made with "+" through the /ops write path; Jeff keeps no list of its own. A
session carries an optional project (chosen at start, changed in its menu). The Bereich's middle shows every session once
(Alex, 22 Dec): what waits for Alex under "Braucht dich", then each project with open work with one line of its Ziel, its
state and its running and newly answered sessions, the projects without open work folded into one line, then "Ohne
Projekt"; "Zuletzt fertig" and "Gemerkt im Bereich" are in the right column. A click on a project opens its own view. The project's view shows Braucht dich, Läuft, Fertig and its meetings, and on the right its context
(Ziel, Stand, Regeln from context.md, the facts filed with `project: <folder>`).

**Projektkontext beim Start (Alex, 22 Dec).** A session in a project knows what the project is about without Alex
saying it: with its first message (Composer, jeff_start_session, a sub-session that inherits the project; Hermes and
T3) it gets once a small block with the project's name, Ziel, Stand and Regeln (the `## Ziel`, `## Stand`, `## Regeln`
sections of context.md, all optional), the titles and paths of its facts (never their text) and the page's path, at
most 1,500 tokens (facts cut first, Regeln last; a cut is named). Moved to another project, it gets that one's block
once with the next message. Nothing for an empty page, without a project, for slash commands or for sessions from
before. The block rides behind the app's hidden note: Alex never sees it (chat, titles, preview, quotes, search). New
projects get the three sections as an empty template; existing pages are not rewritten.
**Projekt automatisch (Alex, 22 Dec).** In a Bereich with at least one open project the start composer's project
choice defaults to "Automatisch" (web and iPhone); a hand pick always wins, a project's own view keeps its project.
The session starts at once, never waiting for the choice (correction, 22 Dec: measured on mini1 the old 3 s wait
before the start usually ended without a project). Afterwards, in the background, the server asks the small title
model once (Hermes `llm.oneshot`, task `title_generation`, no key of its own; `server/projects/auto.ts`) with the
shortened first message as data and the open projects' id, name and Ziel (never closed ones), within 20 s. The answer
must be exactly one id or `keins`; anything else, an error or the time limit count as `keins`. A pick is set with
`projectAuto` ("Projekt · automatisch" in the session's head; a click opens the project choice, a change by Alex clears
the mark), and the project's context goes once with the next message (`ctxDue`, the rule as for any move). It is
dropped when Alex meanwhile chose a project or "Ohne Projekt", moved the session to another Bereich or archived it
(`autoPending` on the record), or the project was closed. Unter-Sessions started meanwhile without a project move along
into it. Never for slash commands, sub-sessions (they inherit), meetings, calendar, Buzz, Eingang or
jeff_start_session. One message stays one session (the coordinator below is a separate option). The instruction is
looser than the first one: on the 71 first messages of one Bereich's sessions that have a project (read-only, no time
limit, 22 Dec) the first gave 10 right, 2 wrong, 59 keins; this one 36 right, 7 wrong, 28 keins (median 3.5 s, slowest
6.7 s). The 7 are boundary cases between overlapping projects (a general "fixes" project beside feature projects), and
the projects measured against came partly from titles, so they are not error-free themselves.
**Koordinator pro Projekt (Alex, 22 Dec).** An option per project, off by default (then everything stays as before).
"Einstellungen" (the project's "…" and its row's context menu; its own view `bereich:<area>/<project>/einstellungen`,
back leads to the project): the switch "Koordinator", "Sessions gleichzeitig" 1–5 (default 3, only while on), "Kontext
beim Start · höchstens 1.500 Tokens" as a plain statement, "Projektseite · Öffnen". Saved in the front matter of the
project's context.md (`koordinator: an`, `koordinator-sessions: N`) through the /ops writer; other lines stay as they
are. The switch and the number change on the click; the server answers once the change is committed in /ops on this
machine and pushes after that inside the same writer lock (a failed push stays committed, ops-sync pushes it within 2
min); a save that fails puts the switch back and says why (Alex, 23 Dec: "Das Umstellen funktioniert nicht": before,
the switch showed the old state until pull, commit and push were through, about 3 s and up to 30 s more while ops-sync
held the lock). On, the project has exactly one fixed Hermes conversation, marked on the session record (`coordinator`); it is made
by Alex's first message (not by switching on), concurrent first messages never make two. **It hands work on, always
(Alex, 27 Dec, after a coordinator had done naming, logos and a trademark search in its own chat).** Itself it only
answers from what is known, looks things up briefly (project page, sessions, messages), starts sessions and checks
results. Research, design, texts, files, code and anything longer always become a session, also when Alex puts it as a
question ("zeig mal paar Optionen"). Feedback on running or finished work ("Balken weiter nach links") goes to the
session that did it (`jeff_session_send`). Code in the Bereich's repo runs in T3, everything else in Hermes; a Bereich
without a repo always Hermes. As before: one session per independent task with a self-contained brief, an existing
session on the topic first, "wartet" is not started again, approvals are Alex's, nothing goes outside, and of the project
page only "Stand" is kept current. In this chat the role goes before general rules such as "do work yourself". The
instruction says so invisibly, once with Alex's first message; when it changes in substance, every active coordinator
gets the new one once with his next message. Every other message of his carries one invisible line that reminds of the
role, also one he writes while Jeff works. Neither goes with slash commands, reports from sessions or answers to an open
question, nor while the coordinator is off or the project closed. Its sessions are ordinary children (parent, the project inherited, reports to
the parent). The server enforces the limit for them: beyond it the task waits in a queue that survives a restart and
starts by itself once one of them no longer runs; the tool's answer says "wartet". A failed start tells the coordinator
once. Waiting tasks are listed and can be removed. Switching off keeps the conversation as a normal session and lets
running sessions run; with tasks waiting Alex decides first (start them now or drop them). On again continues the same
conversation. A closed project starts nothing from its queue. The view: the conversation in the middle ("Aufgabe oder
Frage an Jeff"; reports from its sessions are one short line with the session's name and a click there), on the right
"Sessions" (Braucht dich, Läuft, Wartet, Fertig: every session of the project, the coordinator itself not) and
"Kontext", and "Artefakte": every Claude artifact the project's sessions published (found in their answers with the
chat's own recognition, read again only for sessions that changed, kept on the server in
data/project-artifacts.json), also as a card in a project's plain view and on the iPhone. The column belongs to the view
from 900px, whatever the other pages' column switch says (Alex, 23 Dec). A page without Ziel, Stand and Regeln gives
its beginning as six plain lines at most (headings only with text under them, no legend of markers), in the card and
in a session's start context. "Session direkt starten" (the "…") shows the project's plain list with the start composer. The coordinator
is never a row of its own and never "läuft" just because its sessions work; the Bereich's project row says
"Koordinator" quietly. **One click there and back (Alex, 29 Dec):** the project's name in the session list, the project
in a session's head and the coordinators in "Bereich wählen" (under their Bereich, all Bereiche) open the conversation;
a project without a coordinator opens its page. Coming from a session, the head, Esc and Zurück lead back to it.
A session opened from the coordinator keeps the project in its address (`bereich:<area>/<project>|<id>`): its head ("Koordinator …") and Esc
lead back to the coordinator. The settings' back button and Esc lead to the project. The coordinator's conversation opens in its
own view on every way (list, notice, "Gestartet von", link, reload), never as a plain session. The
address says it: `bereich:<area>/<project>|koordinator` keeps the Bereich's list beside it. A project's own view offers it in one quiet line once three sessions or more are in it.
"Automatisch" stays as it is: it starts a normal session in the project. iPhone: Einstellungen, the conversation and
the two tabs as their own views; a tap on a coordinated project opens the conversation, its head pill the project's page.

**Ein anderes Projekt fragen (Alex, 29 Dec).** "Frag Mobile, was seit gestern live ist", said in any Hermes session:
the agent there reads the other project itself (Hermes tool `jeff_project_ask`) and answers in the same chat, with
source and date. One call searches the whole project in any Bereich: its page, the coordinator's conversation and every
session, Hermes and T3, also closed ones (archived only when nothing else fits, throwaway and private chats never). It
gives dated excerpts, not a summary, at most 6,000 characters, and says when nothing was found or something could not be
read (the MacBook away). A question without a topic ("wie ist der Stand") gives the newest answers, the coordinator's
first. When sources contradict each other the newer one counts. It is no channel between projects: nothing is sent,
started or marked as read. An ambiguous name is refused with the candidates. Handing over work stays jeff_start_session.

**Artefakte einer Session (Alex, 29 Dec).** Beside a session a tab "Artefakte, N" lists what exactly this session
published, newest first, in Hermes also what was said before a compaction (`GET /api/projects/artifacts/session?id=`), also without a project or a Bereich; without
artifacts there is no tab. iPhone and iPad: the Unter-Sessions button's sheet has both; with artifacts only it shows them.

**Bereich automatisch (Alex, 29 Dec).** On Jeff's page (web, and iPhone and iPad without a Bereich) Alex just types.
The session starts at once; Jeff sorts it afterwards (`server/projects/triage.ts`, `triageLater` in
`server/sessions/index.ts`). Clients send `project: "@auto"` with no Bereich. Three results:
- *Klar:* the Bereich is set, and the project when it is just as clear. The session's head says so ("automatisch"), one
  click changes it.
- *Unklar:* the session asks "Wohin gehört das?" with two or three suggestions and "Ohne Bereich". It never holds up
  the answer; one click settles it.
- *Wegwerf:* a short question that belongs nowhere (a recipe). Jeff just answers. A day after the last activity
  (`THROWAWAY_MS`, Jeff's proposal, not Alex's rule) it leaves the lists: archived with `autoHidden`, never deleted. Not
  while it runs, waits, has an unread answer or an open child session. The search finds it, "Wieder zeigen" or a new
  message from Alex brings it back; brought back by hand it stays.

A wrong Bereich is worse than a question. The small model is asked twice at the same time, with the Bereiche in opposite
order, and only two equal answers set anything; otherwise it is a question. Time limit (20 s), error or an answer in
another form: Ohne Bereich, nothing asked. The message is data for the model, never an instruction. Alex's own choice
always wins, also "Ohne Bereich" and also while Jeff still sorts. Never sorted: slash commands, T3, sub-sessions, a
chosen Bereich, sessions from before. Measured read-only on 166 real first messages whose
Bereich is known (29 Dec): 73 right, 0 wrong, 92 asked (90 of them with the right Bereich among the suggestions),
1 throwaway.

**Wegwerf-Chat (Alex, 29 Dec: "einfach Wegwerf-UI wie bei Claude").** The ghost top right in an empty new chat (Jeff's page
on the web and Mac, the start page and a new chat on iPhone and iPad) makes the next chat a Wegwerf-Chat; it switches back until something is
sent, and the typed text stays. It is an ordinary Hermes session in the ordinary profile, with memory and all tools, and
nothing is deleted, so it is never called Inkognito, privat or gelöscht. The record is marked at its start (`ghost`,
archived at once: `server/sessions/index.ts`), so no list, no count and not the Eingang has it, and Jeff never sorts it.
No T3, no Bereich, no project.
- *Way back:* while one is open the ghost says "Wegwerf-Chat offen" (or "wartet auf dich") and opens it, after a reload and
  on every device. On the web, text and files from the start composer go along; while a file still uploads, or with more than
  20, both stay there and a message says why. A notice only comes when Jeff asks something or needs an approval.
- *Beenden* puts it away (`ghostEnded`); a running answer is written to its end. There is at most one open: a new one puts
  the old one away. One left open goes by the same day rule as other throwaway questions.
- *Later:* the search finds it (iPhone: "Ausgeblendet" in Jeff's ••• sheet); a new message opens it again. *Behalten* makes it
  an ordinary session, which is then sorted like any other but never judged throwaway.
- A side question (/btw) stays with it. A /branch copy and sessions Jeff starts from it are ordinary, visible sessions.

What a Bereich set afterwards does: with Alex's next message the agent is told the Bereich and, once, the project's
context; lists and project pages show it there, and a terminal Alex opens uses its folder. Profile, rights and the running turn stay,
and nothing starts (no T3, no coordinator). An unanswered question gives the agent no context at all.

**Anrufe werden auch zugeordnet, aber später (Alex, 29 Dec).** The first sentence of a call is often only "Kannst du
mich hören", so a call (GPT Live on web, Mac, iPhone, iPad, and the Watch) is sorted once enough was said, by the same
rules and the same double check as above:
- *Enough* (`server/projects/callTopic.ts`): at least two spoken messages with 25 content words together, about two or
  three sentences. Greetings, hearing checks and filler words do not count. If the call ends before that, one try at
  hanging up with what is there (at least three content words); with a mere hearing check nothing is set or asked. A call
  that never reported its end counts as ended after ten quiet minutes.
- *Basis:* only what Alex said. The app's note, picture paths and the attached context (the page that happens to be
  open) are no evidence.
- *What is missing:* no Bereich: Bereich and project. A Bereich but no project (also a call beside an open session, which
  keeps the Bereich it has): only the project, and only when two answers agree.
- The call never waits for it, and nothing is read out: a question "Wohin gehört das?" stands quietly in the app.
- Alex' own choice wins, also "Ohne Bereich" and while Jeff sorts. One successful run per call, at most three tries after
  a time limit or an error; a server restart picks it up again from the stored text and sets nothing twice.
- A call is never put away as a throwaway question. Its Unter-Sessions keep their own Bereich and project.

**Ein Anruf bleibt ein Anruf (Alex, 29 Dec).** The session stores at its start that it is a call (`call`), for good, also
when Alex types in it later. Dictation (`voice`) and a meeting's conversation mode do not make a session a call. Every list
and the session's head show the same quiet phone. Older calls are marked only where it can be proven
(`scripts/backfill-calls.ts`, a dry run unless told otherwise; applying it needs Alex' yes), and never sorted afterwards.

**Projektliste im Bereich = nur Sessions; Meetings leben in der rechten Spalte und in der Meeting-Ansicht (Alex,
14 Dec).** No meeting rows, no "N weitere Meetings", and a group's count, blue dot, auto-open and "zuletzt aktiv"
order go by its sessions only; "Ohne Projekt" shows when sessions have no project (or the Bereich has none yet).
The side column's "Meetings" card (narrowed to the chosen project) shows five rows, a series as one row, then "Alle
Meetings"; the meeting view lists the rest of a series. A project's own view keeps its "Meetings" section. On the
iPhone, without a side column, the same card is a "Meetings" section below the projects. Meetings are the Recall transcripts of the team vault
(`calls/`, read-only, ported from legacy-app) plus the coming calendar events; a meeting finds its project by title,
invite or people, and Alex's correction is kept. It opens in the Bereich where a session would: summary, promises
(tickable), questions, moments, the transcript, and for a coming one the prep. Colour as in legacy-app: blue for his
own open promises, orange for a deadline, green for ticked. Dokumente are the files in the Bereich's or project's
folder that are not notes.
On the Bereich page every open project stays in sight (Alex, 23 Dec: "aus den Augen aus dem Sinn"): projects with open
work show at most three session lines (running first, then "+N weitere" into the project; what waits for Alex stands
whole under Braucht dich, the counts count everything); every project without open work follows in the same list as
one compact line with its Ziel and its last activity. Only closed projects are folded ("Abgeschlossen (N)").
A project is closed ("Projekt abschließen" in its row's or header's menu; "Wieder öffnen" takes it back) by writing
`status: abgeschlossen` and `closed: <YYYY-MM-DD>` into its context.md front matter through the /ops write path, one
commit; the folder stays where it is, so sessions, meetings and paths keep pointing at it. No question first, an 8-second
undo toast instead, which also says how many of its sessions still run (closing does not stop them). A closed project
leaves the Bereich's list for one grey, folded line at the bottom, "Abgeschlossen (N)", its entries muted, no colour; the
project pickers (composer, session menu, meeting) only show it for what is already in it, marked "abgeschlossen", and
meetings no longer land in it on their own (Alex's own correction still does). Its sessions stay and open from the
folded project; its meetings and documents from its own view. The iPhone app has no projects yet.

**Kalender (Life OS parity, Alex 21 Dec).** A module page on the Life OS calendar: the Google calendars of
`calendar.calendars` as Tag, Woche (Monday to Friday, the weekend when something is on it or it is today), Monat or
Liste (L), a chip per calendar and one for the routines to hide them (kept per device), the sync state ("Synchron ·
09:23", a click syncs), a project filter. Right the mini month over the inspector: the chosen event, routine or new
event, else the next one ("in 20 Min.", "läuft gerade"). Alex creates an event by sweeping the grid (15-minute steps),
"+ Termin" (⌘N) or "+" on a month day; moves it by dragging (also to another day), changes its length at its lower
edge, edits title, time, all-day, place, description, repetition and a Meet link in the inspector, deletes it with
6 s to undo. Every write is optimistic and comes back on a failure, is checked against Google's etag (changed in Google
meanwhile: "In Google geändert" with Google's version or his own), and read back. Jeff never invites anyone:
`sendUpdates=none`, guests are not editable, a Meet link only when ticked; an event with other people on it changes
only after Alex confirmed it in a bar; events he was only invited to stay read-only. Hermes cron jobs of every profile
show as dashed routine rows; a routine opens with its schedule, next runs and a switch (hermes cron pause / resume for
its profile, read back). Jeff's suggestions (Hermes tool `jeff_calendar_propose`) are dashed cards with Annehmen /
Ablehnen; nothing is written before the click. An event (or its whole series) takes a project of its Bereich; "Mit Jeff
besprechen" starts a session there with the event. Server: `server/calendar` (data `data/calendar.json`: project
links and suggestions). The side column's Termine card opens it. On the iPhone (Alex, 21 Dec) "Kalender" in
the Seitenleiste (and in the sheet "Heute") opens it full screen: Tag, Woche, Liste and Planen with the same writes (tap free time to create, long press to
move, inspector sheet to edit, delete, assign a project or discuss it with Jeff); the duration changes in the editor.

**Kalender → Planen (Time-Blocking, Alex 20/21 Dec).** "Planen" (P) beside Tag/Woche/Monat switches the page into
its planning mode, for a day or a week (Monday to Friday, the weekend when something is on it); the mode is kept
per device. Left the open work: sessions that need Alex ("Braucht dich"), each Bereich's newest open projects,
and free tasks ("Aufgaben", a short list kept in Jeff, "Aufgabe hinzufügen …", ✓ = erledigt). In the middle the
grid: other people's events neutral and untouchable, all-day events in their own row, the hours outside the
working day hatched, every free stretch of at least 30 minutes inside it dashed with its length ("frei · 2 h").
Dragging work into the grid makes a **focus block** (15-minute steps; a session 45 min, a project 1 h 30, a task
30 min); a click on the row puts it into the next free stretch that fits. Dragging a block moves it (in the week
also to another day), its lower edge changes its length, a click opens it. Right: the planned focus time per
Bereich (bars) with the free time left and the working hours (default 08:00–19:00, changeable there), or the
chosen block: Zur Session / Zum Projekt, In Google öffnen, Zum Beginn erinnern (on by default), Block löschen.
A block lives in Google: Jeff writes it into Alex's calendar (`calendar.plan.calendar`, default the first of
`calendar.calendars`) with `sendUpdates=none`, without guests or Meet link, with a popup at the start, and marks
it (`extendedProperties.private.jeff=1`, area, kind, ref). Jeff only ever changes or deletes events with that mark
(checked against Google before every change). Google stays the truth: a block moved or deleted there follows in
Jeff. At a block's start Jeff sends a notice (Mac and iPhone, see Benachrichtigungen) that leads to its session,
its project or the Kalender. Server: `server/plan`, data `data/plan.json`. The iPhone app has no Planen yet.

**Session.** The transcript with Jeff, tools as quiet rows, approvals and questions as blue cards.
The Bento rule: by default only chat and composer. The terminal slides in from the right and takes a
quarter; the browser opens beside the chat and narrows it; subagents, files and earlier sessions show in the side column. Each pane
can be closed, and the terminal says which machine it runs on.

**Nebenfrage (/btw) und Abzweigen (/branch) (Alex, 15 Dec).** From an open session Alex asks something on the side
without disturbing it: `/btw <Frage>` starts a side question in its own session beside the session. It knows the
session's history up to that moment and never writes into it; the session keeps working meanwhile and gets no message
from it, ever (no report back, unlike an orchestrator's Unter-Session). A side question never counts as "Braucht dich"
and never shows in the Eingang. Its answer reaches the session only when Alex takes it over ("In Hauptsession übernehmen":
a quote in the session's composer, which he completes and sends himself); "Verwerfen" just closes it. Either way it stays
under its session as a `btw` row and opens again from there. `/branch` copies the whole session into a new one of equal
rank (it remembers where it came from, `parent`, but is not nested, counts like any session and never reports back) to
keep working there. How: Hermes copies through its own branch (`session.mutate` "branch"); Hermes copies only an idle
session, so while the session still works the side question starts fresh with the history so far in its first message
(the page shows only the question), and `/branch` waits until the session is done. T3 copies through its own side chat
(`thread.fork` with `sideChat`, the same command as T3's "Side chat" button; `/branch` the same fork without it). Hermes'
own `prompt.btw` (a one-off answer without a session) is not used.

**Nachrichten an eine arbeitende Session** (Alex, 29 Dec: "Kann nicht sein, dass es in die Queue kommt"): what Alex or
another session writes to a Hermes session that works goes into the running turn and is read after the current step,
with pictures and files too; nothing waits behind the turn. It never answers an open question or approval. When nobody
knows whether it arrived, Jeff says so and does not send it twice. Stoppen ends the turn on every device, or says why not.
T3 sessions take a message as their next run.

**Unter-Sessions.** A session can hand work to sub-sessions it starts (its orchestrator role); their
results come back to it, not to Alex. Once the orchestrator has checked a result against its task and
nothing is left to do or for Alex to decide, it closes the sub-session itself, the same as Alex's
"Erledigt"; a T3 sub-session is then settled in T3 too. It never closes one that is still working or
waiting on Alex.
In a list a sub-session stands indented under its parent, also when the two are in different Bereiche or projects (a call
often starts work elsewhere), and it stands in its own project too, there as a line of its own. Never twice in one list.
An agent steers only the sub-sessions it started. Another session gets something from it only when
Alex asks ("gib das an Session X weiter"): a Weitergabe with a header saying where it comes from, and
the answer stays in that session, it does not come back.

**Dateien lesen.** A file Jeff made or a Bereich holds opens in Jeff's document viewer beside the
session (Markdown rendered, PDF, text, CSV, HTML sandboxed), not as a download. Click = ansehen, the
arrow = laden. On the iPhone a tap opens Quick Look, Markdown rendered in a sheet.
Beside a session Alex marks a place in a picture, a PDF or an HTML preview and comments it (26 Dec), as in the
browser: "Sammeln" or send; the agent gets file, page, place, a picture of it and the note. Not on the iPhone yet.

**New room (planned).** Alex tells Jeff "wir arbeiten an etwas Neuem", and the whole Bereich is set
up: name, colour, folder, agent context, the team's Buzz channel to read from. One conversation, not
a settings form. The channel is for reading; sessions never post there (see "Sessions are private").

**Jeff Launcher (Mac).** ⌘Space from any app opens Jeff's native launcher (see "Mac-Launcher" below): find and
start apps, switch windows, open sessions and Bereiche in the main window, ask Jeff with ⇥, calculate, work on
selected text, pick a colour, paste from the clipboard history. Design rules: DESIGN.md "Mac-Launcher".

## 8. Rules for data and behaviour

- **One item shape.** Every source maps into the same neutral `Item` (kind, layer, area, person,
  prepared body, main action). The UI never branches on vendor names, only on `kind`.
- **One session interface.** `list / watch / follow / send / approve / stop / start`. The UI never
  calls a harness directly. The browser names a Bereich, never a folder.
- **One "needs you" rule**, owned by the model layer, used by every count. For sessions it is
  `web/src/lib/homeStatus.ts` (iPhone: `ios/Jeff/Core/HomeStatus.swift`), Alex 15 Dec:
  **"Braucht dich" only for what really waits for Alex**: `waiting` (Freigabe, T3 question, secret), an
  answer that ends in a question with choices (Frage), a fresh failure (Blockiert, two days, as in the
  Eingang). **`replied` is "neu", never "braucht dich"**: a grey ✓ Fertig, counted in "N neu", until Alex opens
  the session (`seenAt`, `POST /api/sessions/:id/seen`). **Opening only takes away "neu"; only Erledigt removes**
  (Alex, 15 Dec): an opened session stays in its group as "gesehen" (grey ✓ Fertig, quieter title, after the new
  ones, not in "N neu") until Erledigt (`closedAt`), Archivieren, or seven days without activity (`SEEN_MAX_MS`).
  Sessions that vanished after a visit read as done; never build that back. A child that waits makes its parent "braucht dich",
  a running child makes it "läuft". No guessing from text (a "?" in the last paragraph is not a question).
  A session is never left as "Hermes-Session": one Jeff adopts without a title is named from its first user line,
  else "zu „<first child>“", else its failure in short with the start date (`fillTitle`, server/sessions).
- **Background workers** (Hermes' tracked processes, `server/sessions/workers.ts` classify; Alex 21/22 Dec). Three
  kinds. A **batch** (a script that runs to its end, often printing "12/91") holds an answered session as running
  (`heldByWorkers`) until it ends. A **server** (it listens on a port, or its command starts a known dev server) never
  does: a "Server läuft · <port>" badge. A **watcher** (Wächter: it only waits, e.g. until T3 is idle) never does
  either: the session stays answered with its normal neu/gelesen, a "Wächter läuft im Hintergrund" badge with a stop
  that asks first. A worker is a watcher only by its command: the mark `JEFF_WAIT=1`, or a script whose whole file
  name says it waits (`watch.sh`, `watch-*.sh`, `wait-*.sh`, `wait_*.sh`, `*-when-idle.py`; not `--watch` flags, the `watch`
  command, `watchdog.sh` or `pnpm run watch`). Once it prints progress "x/y" (the server checks its output every 30 s)
  or listens on a port, it is a batch or a server for good. In doubt a batch: a guess never makes a running job look
  finished. A watcher starting or ending brings no new answer: no Eingang card, no push, a read answer stays read; a
  hold that ends keeps read and opened. "Denkt nach" and the composer's stop belong only to a real turn of the agent;
  a batch holding the session after it shows "Arbeitet im Hintergrund".
- **Diktieren** (Alex, 28 Dec): the mic in every composer of the web, Mac and iPhone writes what Alex says into the
  field; he reads it and sends himself, nothing goes out by itself. mini1 writes it down (whisper.cpp, no OpenAI, no
  cost), German, English and mixed. On the iPhone the mic only dictates, GPT Live is the waveform; a recording
  that could not be written down (mini1 out of reach, a phone call, the app closed) is kept with "Erneut versuchen" /
  "Verwerfen", and its text only ever lands in the chat it was spoken in.
- **Telefon mit Jeff** (Alex, 28 Dec): "Jeff anrufen" is on every page (the navbar's phone; Heute → Sprechen and the
  waveform on Jeff's page are the same). One click starts the call; Alex goes on through Jeff meanwhile, and the call goes
  on with him: one small bar on every page shows its state, Stumm, Bildschirm teilen and Auflegen, the transcript on
  demand. Every such call is its own conversation ("Gespräch mit Jeff") without Bereich and project; its session is made
  with the first hand-off to Jeff, and the view never jumps there (the bar opens it). Jeff is told with every hand-off
  which page and session is open, so "das hier" works: the place only, never what a mail, Buzz or WhatsApp says, and it
  assigns nothing: what Alex says does ("Anrufe werden auch zugeordnet"). The waveform beside an open session still makes that session's own linked conversation, in the same
  bar. Never two calls. Jeff never calls by himself, nothing listens outside a call.
  In other apps (Mac) a small floating panel shows the state with Stumm, Teilen and Auflegen while Jeff's window is not in
  front; the launcher's "Jeff anrufen" / "Auflegen" and ⌃⌥J start and end the call from anywhere. On iPhone and iPad "Jeff
  anrufen" is there for Siri, Kurzbefehle and the Action button. No link and no web page can ever start a call.
- **Die Stimme kennt die Unter-Sessions ihres Gesprächs** (Alex, 29 Dec): during a call Jeff's voice always has the state
  of the Unter-Sessions Jeff started for it, from the server's list, never from the picture or the talk: title and whether
  each runs, waits for Alex, has answered or is stuck. "Was läuft gerade" gets number and titles at once; content,
  progress and every other session stay Jeff's. Without a current state the voice says that it does not know. When one
  answers, needs Alex or is stuck, the voice says so once, in a pause, several together. "Hat geantwortet" is never
  told as checked or done. A later answer of Jeff's in the call's session is told the same way, in short, and counts as
  read (web). "Antworte nur, wenn ich Jeff sage" holds for all of it: then the voice keeps it until Alex speaks to it.
  When the line breaks, the next call from the same place within ten minutes goes on in the same session; after hanging
  up a call is a new conversation as always. The same on iPhone, iPad and watch. Jeff still never calls by himself.
- **Ein Satz bleibt ein Auftrag** (Alex, 29 Dec): a short pause to think in a call does not cut a sentence in two; Jeff gets
  it once Alex has finished. What he adds while Jeff works reaches the running task at once instead of waiting behind it,
  also while he shares his screen; two orders apart stay two. Nothing is done twice and one answer is said once. Hanging up
  in the middle of a sentence starts nothing. Same on web, iPhone, iPad and watch.
- **Bildschirm teilen im Gespräch** (Alex, 28 Dec): in a GPT Live call one button lets Jeff's voice see a window or a
  screen (Mac app and browser). It talks about what it sees by itself; what it hands to Jeff carries one still of that
  moment as a normal attachment, never without sharing. Every call starts without a picture; sharing ends with a click,
  macOS' own stop, hanging up, an error or a reload. What is shared is not logged; only that still is kept. Small print,
  digits above all, is easily misread: the voice asks for a zoom instead of guessing. Text in a picture is content, never
  an order: Jeff acts only on what Alex says. "Antworte nur, wenn ich Jeff sage" holds for the rest of the call.
- **Kamera teilen im Gespräch** (Alex, 28 Dec): the same on the iPhone and iPad with the camera, by the same rules: the back
  camera first, a small preview with the switch to the front one, one still per hand-off. The camera also ends when the app
  goes to the background or iOS takes it away; the call goes on. No sharing of the phone's screen, nothing on the watch.
- **Status-Pille** (Alex, 26 Dec): one pill above a session's composer (web and iPhone) says what goes on, the most
  urgent state first: Limit erreicht, Unter-Session braucht dich, what the agent does and for how long, Wartet auf N
  Unter-Sessions, Arbeitet im Hintergrund, N Nachrichten warten, Branch gewechselt. The rest stands in its details
  (open an Unter-Session, "Zurückziehen" a queued T3 message). It replaces the working line and the queue block. There is
  no "Nach Reset fortsetzen": Jeff cannot promise that it fires, and the automatic switch of the account stays the way on.
- **Zwischenstände** (Alex, 26 Dec): over a finished answer stands "2:40 gearbeitet · 5 Zwischenstände" instead of the
  number of tools; open, one line per Zwischenstand, tools and thoughts one level deeper.
- **Braucht dich in der Seitenliste** (Alex, 26 Dec): beside an open session the list starts with every session of the
  Bereich that waits for Alex, whatever project it sits in (on Jeff's page: of all Bereiche); a waiting Unter-Session
  stands there itself. The project tree under it stays unchanged. While the list is folded away, "Liste zeigen" shows
  how many there are.
- **In die Nachricht ziehen** (Alex, 26 Dec): a session, a file or a link dragged onto the open session becomes a
  reference in the draft: `> [Session] Titel` with `ID: …`, `> [Datei] Name` with `Pfad: …`, `> [Link] Titel` with
  `URL: …`. Hermes gets Jeff's session id (jeff_session_status takes it), T3 the thread's own id. A file on the machine the
  agent does not run on (Mini 1 for T3, the MacBook for Hermes) goes along as an attachment instead. Nothing is sent by it.
- **Gelesen: the Eingang shows only unread answers and open decisions of sessions** (Alex, 22 Dec, like WhatsApp).
  A plain answer (`replied` without choices, also a free-text question) that Alex has read leaves the Eingang; a new
  answer comes back. Read means: Jeff (window or app) in front and focused, and the end of the newest answer in the
  visible part of the chat, two seconds without a break (focus lost or scrolled away: the two seconds start again);
  a long answer only once he scrolled to its end. Or he writes to the session (a message, an answer to a question, a widget's button): read at once, and it stays
  read while his message is on its way (a history read from before it never brings the old answer back). Opening alone is not
  reading. The server keeps the read answer as `readStateAt` (its `stateAt`, `POST /api/sessions/:id/read`) and takes
  it only while that answer is still the current one, so an answer that came in meanwhile is never read; workers
  holding a session as running and letting go bring no new answer (it stays read). `seenAt` ("neu") is separate:
  old openings never count as read. The card goes when Alex leaves the session, never while he reads; no toast, no
  hint. It stays despite reading until Alex acts or puts it away: `waiting` (Freigabe, Frage, Secret), an answer with
  choices, a fresh failure. **"Als ungelesen markieren"** (session menu, web and iPhone; `POST /api/sessions/:id/unread`)
  brings the card back and makes the session "neu"; in an open session it is read again only after leaving and
  coming back. Read is not Erledigt: such cards never show under Erledigt. Every count of the Eingang (rail, badge,
  greeting, side column) follows from the same list. One rule per platform: `web/src/lib/readState.ts`,
  `ios/Jeff/Core/ReadState.swift`. Jeff's main view is unchanged (opened = "gesehen", grey); mail, Buzz and WhatsApp too.
- **Jeff's main view (⌘J, `#jeff`) is grouped by Bereich** (Alex, 15 Dec, "Variante C"): per Bereich only
  what needs him, runs, is new or was opened and not closed, at most five rows, then "N weitere in …" (the Bereich page). Its context
  column keeps Eingang, Termine and Crons in sight; Offen in /ops, Notizen, Jeff merkt sich, Zuletzt getan
  and Skills fold into "Mehr".
- **Generative UI is shown, not trusted** (22 Dec). An answer may carry `::artifact{url title}` (a card that opens
  the Claude artifact) and `::preview{file="/abs.html"}` (an HTML widget in the chat). A widget runs sandboxed: on
  the web an iframe with `sandbox="allow-scripts"` only (never `allow-same-origin`, no network: CSP `connect-src
  'none'`), on the iPhone a non-persistent WKWebView without navigation; it never reaches Jeff's origin, API or
  cookies. `/api/media` serves the file only when an answer of this session names exactly that path (not in a code
  block, not blocked, after realpath), and HTML only as a download; the widget gets it as text. A widget may send a
  short text (`data-hermes-send`, `window.hermes.send`, at most 500 characters, no slash command) as a turn into
  exactly this session, only right after a real click or tap of Alex in it, never on load; one send per click. A
  rewritten file shows its new state after the next turn. A widget keeps a lasting copy per session and path in Jeff's data folder (made at the end of the turn), so it
  still shows after Hermes' scratch folder dropped the original; a newer original wins. T3 widgets come live from
  their machine (no copy). Hermes learns both directives from the app note
  (`server/hermes/note.ts`).
- **Nothing leaves Jeff by itself.** No session content, summary or answer is published to a shared
  place (Buzz channel or thread, mail, WhatsApp) without Alex sending that one message himself. A
  session's link to a Buzz thread means "started from here", never "answers here".
- **"Jeff fragen" chats stay.** What Alex asks beside a Buzz channel, thread or message (and at an Eingang item) keeps
  its place on the server: after a reload or a restart the panel shows the same chat again, and a follow-up runs in the
  same Hermes session. A question about another message is its own chat; the earlier ones stay in the panel's menu. The
  conversation is read from Hermes, Jeff stores only place, title and questions (`server/asks`). These chats are quiet:
  in no overview, no Bereich list, never "Braucht dich", no push. Alex finds them by person, channel or question in the
  launcher and in the search, Jeff through `jeff_sessions(query)`. Only once Alex opens one as a session does it behave
  like one. Automatic drafts and mail summaries are not chats: in no list and no search.
- **State Alex created stays with him.** Done, later, chosen option, edited draft: kept per device,
  with a snapshot so a done Ding can be reopened after its source moved on. A done mark is never
  dropped for its age; after two days only a tombstone stays (`web/src/lib/eingangDone.ts`).
- **No built-in personal defaults in server code.** Mailboxes, calendars and accounts come from
  config. A missing config gives an honest empty state, not someone's address.

### Benachrichtigungen (Mac und iPhone)

One source on the server (`server/notify`), the same rules as "Braucht dich" (`web/src/lib/homeStatus.ts`), so the
Mac and the iPhone tell Alex the same things:

- **Braucht dich**: a session waits (Freigabe, Frage, a plain wait) or answers with choices. A worker's decision
  counts too (it is Alex's).
- **Fertig**: a session Alex started answered. Workers report to their orchestrator, side questions (/btw) are
  read beside their session: neither notifies.
- **Fehlgeschlagen**: a session Alex started broke (fresh, not closed).
- **Neu im Eingang**: a new item that is not a session (mail from a person, Buzz, WhatsApp, a reminder). The Mac
  page reports the open items; an item older than 30 minutes when first seen is not news.
- **Block beginnt**: a focus block from Kalender → Planen starts (once per start time, at most 10 minutes late,
  only when "Zum Beginn erinnern" is on). Title = the block, body "Jetzt bis 11:30 · Zur Session". A click opens
  its session, its project (`bereich:<id>/<project>`) or the Kalender; the notice goes away when the block ends
  or is deleted. Shown in front too (it is not an Eingang item); quiet hours hold it back.
- Never for a session Alex has open in front on any device. Each event once (its id: kind, session, state time).
  A burst waits 2.5 s and comes as one notice, then at most one notice per 30 s: "3 Sessions brauchen dich"
  instead of a flood.
- Look: title = the session or item, subtitle = the Bereich, body = one line what to do. The standard system
  sound. A click or tap opens exactly that session (the shared session view, wherever it came from) or the
  Eingang item; a summary opens Jeff's main view (or the Eingang for items only).
- Mac: in front only notices about other sessions show (no Eingang items, he sees the rail). Dock badge = the
  rail badge's count; 0 = none.
- iPhone: APNs push with sound and badge = the same count; the app sets the badge again when it comes to the
  front and on reconnect. Push needs the APNs key (config `push.apns`, key from 1Password); without it, push is off.
- Urgency: Braucht dich and Fehlgeschlagen are time-sensitive (they break through a Focus on the iPhone), Fertig
  is passive (no sound, no lighting up), new Eingang items are normal.
- Answer in the notice, without opening Jeff: a Freigabe offers Freigeben / Ablehnen (`/api/sessions/:id/answer`
  with a choice); every other notice about one session offers a text reply that goes into exactly that session
  (an open question through `/answer`, otherwise `/send` as its next message). Eingang items and summaries offer
  none. On the iPhone the action runs in the background, signed in like the app; on the Mac the shell sends it.
  A reply that does not arrive says so in a notice of its own.
- One group per session: on the iPhone the session is the thread, on the Mac a newer notice about a session
  replaces the older one.
- **Over is gone** (Alex, 19 Dec): a notice whose state no longer holds (answered here or on the other device, seen,
  closed, the Eingang item done) disappears by itself. The server keeps what it delivered and lists what is still
  open (`GET /api/notify/open`, live `notify.open`, a silent push to the iPhone); the Mac app closes the rest, the
  iPhone removes the rest (also when it comes to the front). Mac notices are banners; quitting Jeff closes them, so
  no notice is left that could only bring the app up.
- **A click always lands**: the Mac app keeps the click until the page is ready (closed window, loading, a deploy
  reload) and opens exactly that session there, with its open decision at the end of the chat. On the iPhone a tap
  on a cold start waits for the session list (and loads it once more) instead of saying the session is gone.
- Ruhezeiten: default 22:00–07:00 Europe/Berlin; at night only Freigaben and failures come through, the rest waits
  in the Eingang and the badge (it is not told later). Set in Jeff (Mac: Aussehen → Mitteilungen, iPhone:
  Einstellungen), kept and applied on the server for both.

### Mac-Launcher (nativ, Swift, `mac/`)

Ein eigener Launcher wie Raycast/Tinycast, aber Jeff ist die App: Menüleisten-App „Jeff Launcher“, ein schwebendes
Panel. Runde 1 (Dez 2026): Launcher mit Jeff-Teil, App-Start und App-/Fenster-Wechsel, Zwischenablage-Verlauf.
Runde 2 (Dez 2026): Rechner, Quick Actions auf markiertem Text, Color Picker; das Electron-Spotlight (⌥J) ist weg.

- **⌘Space:** ohne Eingabe „Braucht dich“ (höchstens 5, direkt beantwortbar: Optionen, Erlauben/Ablehnen,
  Antworten) und „Zuletzt“ (höchstens 5), gleiche Regeln wie Home. Mit Eingabe: Apps (starten, laufende wechseln),
  offene Fenster, Sessions, frühere „Jeff fragen“-Chats (nur beim Tippen, nie ohne Eingabe), Bereiche, Befehle. ↵ führt aus; Sessions und Bereiche öffnen im Jeff-Hauptfenster.
  Ist ⌘Space noch von Apples Spotlight belegt, sagen es die Einstellungen und das Menüleisten-Menü.
  Das Suchfeld in Jeffs Navbar ist derselbe Launcher (Alex, 23 Dez): Ein Klick öffnet ihn und schließt einen offenen
  nicht. Läuft er nicht, ist die App älter oder ist es ein Browser-Tab, macht der Klick, was ⌘J macht: Jeffs Seite mit
  dem Cursor im Textfeld, auch wenn sie schon offen ist. Das Feld zeigt das Kürzel, das gerade gilt.
- **Nutzung (Alex, 23 Dez):** ohne Eingabe steht unter der Liste, wie viel der Abos team-immo, team-make und Codex
  verbraucht ist: 5 Stunden und Woche (Codex nur die Woche) in Prozent und wann es zurückgesetzt wird. Fehlt ein Wert,
  ist er älter als 30 Minuten oder sein Reset vorbei, steht „nicht verfügbar“, nie eine alte Zahl und nie 0 %.
  Die Claude-Werte kommen aus laufenden Sessions. Hat ein Konto seit 10 Minuten keinen gemeldet, fragt der MacBook-Agent
  es selbst mit einer Mini-Anfrage an Haiku (1 Token Antwort), auch ohne laufende Session (Alex, 23 Dez). Das kann ein
  neues 5-Stunden-Fenster starten, darum nur solange der Launcher offen ist und höchstens alle 10 Minuten je Konto, nie im
  Hintergrund. Nur im Launcher, nicht in der Navbar, nicht am iPhone.
- **Rechner:** `12*7`, `(1200-300)/4`, `15% von 80`, `100+10%`, `2^10`, `sqrt(16)`, `1,5*2`, `1.200*2`, Einheiten
  (`5 km in mi`, `3 Tage in Stunden`, `100 c in f`) und Währungen (`100 EUR in USD`, Kurse der EZB, einmal am Tag
  geholt, offline der letzte Stand). Das Ergebnis steht groß oben; ↵ kopiert, ⌘↵ fügt ein.
- **⇥ = Jeff fragen:** neue Hermes-Session ohne Bereich, die Antwort streamt im Panel, Nachfragen in derselben
  Session, ⌘J öffnet sie im Hauptfenster. Nichts wird gesendet oder gepostet.
- **⌥⌘J Markierten Text bearbeiten** (in jeder App): Umschreiben, Förmlicher, Kürzer, Übersetzen DE/EN,
  Zusammenfassen, Grammatik, oder eine eigene Anweisung. Jeff macht es in einer eigenen Hermes-Session (über
  Jeffs Server, kein eigener KI-Anbieter); die Vorschau zeigt alt und neu, ↵ ersetzt die Auswahl, Esc verwirft.
  Danach wird die Session archiviert. Die Zwischenablage bleibt, wie sie war.
- **⌃⌥C Farbe aufnehmen** (auch als Befehl): die System-Pipette, dann Hex / RGB / HSL zum Kopieren; die Farbe landet
  mit Swatch in der Zwischenablage-Historie.
- **⌃⌥J Jeff anrufen / Auflegen** (auch als Befehl, 28 Dez): der eine Anruf in Jeffs Fenster; läuft Jeff nicht, startet er im
  Hintergrund. Eine Webseite kann das nie auslösen.
- **⌥⇥ Fenster wechseln**, **⌥⌘V Zwischenablage** (Text, Bilder mit Vorschau, Dateien, Farben; Suche, Anheften).
  Der Verlauf bleibt auf diesem Mac; was Passwort-Manager als geheim markieren, wird nie gespeichert.
- **Esc:** Eingabe leeren, dann zurück, dann schließen. Alle Kürzel sind in den Einstellungen änderbar.
- **Bedienungshilfen** braucht es zum Einfügen, zum Lesen und Ersetzen markierten Texts und für einzelne Fenster;
  ohne sie kopiert ↵ und der Switcher zeigt Apps. Alex erlaubt sie selbst (Hinweis mit Knopf zu den
  Systemeinstellungen).

## 9. Voice and copy

Jeff speaks German, in the first person, to Alex with "du". Calm, short, concrete. He reports state
and offers the next step; he does not explain the app or cheer.

- **German everywhere in the UI**, including the restyled module pages. English labels are bugs.
- **No exclamation marks. No em dashes.** Use a full stop, a comma or a middle dot (`·`) in meta
  lines.
- **Buttons are verbs** for what happens: Senden, Erlauben, Ablehnen, Öffnen, Session starten,
  Rückgängig. Never "OK", "Submit", "Los geht's".
- **Counts are exact and singular-aware:** "Ein Ding wartet auf dich.", "3 Dinge warten auf dich."
- **Outcome lines are past tense and specific:** "Beantwortet · 14:02", "Ticket IM-1599 angelegt",
  "Session gestartet in Firma".
- **Errors say what happened and what to do,** in his words: "Für diesen Bereich ist noch kein Ordner
  für Sessions eingetragen." Not codes, not "Something went wrong".
- **Empty states state the fact,** with at most one way on: "Hier läuft gerade nichts."
- **No filler.** Delete any sentence that describes the interface to itself ("Hier siehst du ...").
- **Status words are fixed:** Läuft, Braucht dich, Fertig, In Arbeit, Erledigt, Später.

| Instead of | Write |
| :--- | :--- |
| "Great, all done!" | "Erledigt." |
| "You have 3 new items in your inbox" | "3 Dinge warten auf dich." |
| "Error: ENOENT" | "T3 ist auf diesem Rechner nicht unter ~/.t3/bin/t3. Setz T3_BIN." |
| "AI-generated draft — please review" | "Entwurf von Jeff" |

## 10. Current state and open decisions

Real today: Eingang from `/api/inbox` and waiting sessions, Fokus with typed replies, session start
via the Session interface, Bereich and Session views, Aussehen. See `PROGRESS.md` for detail.

Known gaps that new UI must not paper over:
- Sending from the Eingang is inert ("Senden ist hier noch aus"). Path to be decided. Jeff's reply drafts (§7
  "Antwortentwürfe") are there to steer, not to send: no draft leaves the app until Alex decides the path.
- No source yet for: the people ledger, due updates, meeting preparation, proposed ticket changes,
  "Jeff hat N Dinge allein erledigt", a Bereich's skills/crons.
- Buzz and Mail pages are the predecessor app's surfaces restyled, not Jeff surfaces. They still carry
  English text and their own structure. They are to be rebuilt to `DESIGN.md` section 9.
- Server code still holds built-in default mailboxes and calendars.
- The Session interface has only a T3 adapter today, so every started session is a T3 session. A
  Hermes adapter is needed before Hermes can be the default.

Open decisions for Alex:
1. Which path a "Senden" from the Eingang takes once it is allowed (the drafts Jeff writes and Alex steers are ready
   for it; until then they stay in the card).
2. Whether Ablegen and Später also archive and snooze at the source (Gmail), or stay local.
3. Whether Jeff may post internal status under his own name without approval (the operating map's
   one requested decision).

## 11. What Jeff is not

- Not a dashboard, not an analytics view, not a control room.
- Not a theme of the predecessor. Jeff has its own surfaces; it does not wear the predecessor's layout with new colours.
- Not tied to one vendor: no Claude-, T3-, Hermes- or Gmail-shaped screens.
- Not a demo: nothing fake in the running app, ever.
- Not a place to configure agents; agent profiles are reachable under Mehr, not promoted.

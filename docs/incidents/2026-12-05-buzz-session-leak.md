# Incident: Jeff session answers posted into #general (2026-12-05)

**Status:** resolved. Fix live on Mini 1 (9bdd57f, 19:07 CET). Both leaked posts deleted at 19:15 CET with Alex's OK.
**Severity:** privacy. Internal work between Alex and Jeff became visible to the team. No credentials or customer data were exposed.
**All times:** CET, 2026-12-05.

## Summary

Alex started a Jeff session from a Buzz thread in **#general** (a teammate asking for an update on a prototype),
so that Jeff could read the thread and help him with it. The server then posted the session's finished
answers back into that thread, signed by Jeff. Two answers went out that were meant only for Alex: a
summary with open points, and a reply to the teammate's request that included a draft for that teammate and the
prompt for Alex's Claude session. Everyone in #general could read them for between half an hour and
three hours.

This was not T3. T3 sessions only stream their transcript
into Jeff's own window and never had a Buzz thread. The leak came from one Hermes session.

## Timeline

| Time | What happened |
|---|---|
| 15:23 | `22be5b9` fresh start of Jeff: session registry with `openThread` / `postToThread` / `mirror`. The design is "each session is a thread in its Bereich's Buzz channel". |
| 15:44 | `9144a65` replies in a session's Buzz thread are forwarded to the session as its next message. |
| 16:14 | `d650302` "Session starten" on any Buzz thread: the session takes over that thread. The posting path now works for **any** channel, including #general. |
| 16:23 | Alex starts a session from the #general thread. The first turn ends and its answer, "Worum es geht …", is posted into the thread as Jeff (post 1). **Leak 1.** |
| 18:47 | The teammate replies in the thread: "lass das mal umsetzen …". Jeff forwards it into the session as input, and a new turn starts. |
| 18:48 | That turn's answer is posted into the thread (post 2): two ways forward, a draft for the teammate ("geht nur mit deinem Ja raus") and the full prompt for Alex's Claude session. **Leak 2.** |
| ~19:05 | Alex notices and reports it. |
| 19:07 | `9bdd57f` deployed to Mini 1: sessions no longer post to Buzz at all. |
| 19:15 | With Alex's OK, both posts are deleted (Buzz deletion event, kind 5, signed by Jeff). The thread now holds only the 11 messages people wrote. |

## What was exposed

Visible to the members of #general (16 accounts, people and agents):

1. **Post 1 (16:23):** Jeff's summary for Alex: what the prototype is, the corrected numbers from the
   prod DB (already posted in the thread by an agent), the teammate's decision, five open points, and Jeff
   offering Alex to draft replies or create Multica tickets.
2. **Post 2 (18:48):** Jeff's answer to the teammate's request, addressed to Alex: where the artifact lives
   (Alex's claude.ai account, a Claude session on the MacBook), two options (Jeff does it, or Alex
   does), a draft reply to the teammate, and the full build prompt for the Claude session, ending with "Soll ich
   Weg 1 starten und den Entwurf senden?"

Not exposed: anything from other sessions, mail or WhatsApp, secrets, or Alex's messages to Jeff. The
code that mirrors Alex's messages into the thread existed, but Alex did not write to this session
from Jeff.

Deletion caveat: Buzz deletion asks relays and clients to drop the event. Anyone who already read the
posts, or a client or notification that cached them, may still have the text.

## Root cause

1. **Outward by default.** The design decision "one Buzz channel per Bereich, each session a thread in
   it" made Buzz the session's transcript. Every finished turn was published (`postToThread` in
   `server/sessions/index.ts`), and every message Alex sent from Jeff was mirrored (`mirror`). No step
   asked whether the channel was private or whether this answer was meant for the team.
2. **Thread takeover widened it to any channel.** `d650302` let a session take over any thread Alex
   opened in Jeff's Buzz page. The posting code did not tell "my Bereich channel" apart from #general. To
   Alex, "Session starten" meant "let Jeff read this". The server treated it as "Jeff answers here".
3. **Inbound forwarding closed the loop.** The teammate's reply went into the session as its next message.
   So a teammate could start a turn in Alex's private session, and the answer to it went straight
   back to the team.

## Why it wasn't caught

- **The prompt promised the opposite.** The session prompt said "Schreib nicht selbst in Buzz, ausser
  Alex sagt es dir", and Jeff's answer said "ich schicke nichts ohne dein Ja". Both were true for the
  model. The server posted on the model's behalf anyway. The guard sat in the prompt, not in the code
  path that actually sent.
- **Tests covered only the inbound side.** `buzzThread.test.ts` checked that replies reach the session
  and that Jeff's own posts are not forwarded back. Nothing checked what goes out.
- **The Bereich-channel path never ran.** The Bereich channel in the config was still a placeholder
  (`<channel id>`), so every automatic `openThread` failed silently ("no Buzz thread" in the log). The
  first time anything was posted was the takeover path, in a real team channel.
- **No sign in the UI.** The session view did not say "answers go to #general". The button said
  "Session starten", and Jeff's composer looked the same as for a private session.
- **The work went fast and was shipped straight to prod.** Three commits within an hour built this
  path, each reviewed for function ("does the reply arrive?"), not for audience ("who reads this?").

## Fix (9bdd57f)

- `server/sessions/index.ts`: `openThread`, `postToThread` and `mirror` are removed. A finished turn's
  answer is never sent anywhere. A Buzz thread a session was started from stays its **source**:
  replies there still come in, but nothing goes out.
- Sharing with the team is only Alex's own act, one message at a time, from the Buzz composer. Its
  label names the channel or thread before sending. Jeff may draft that message.
- The rule is recorded in `PRODUCT.md` ("Sessions are private", "Nothing leaves Jeff by itself") and in
  `DESIGN.md`. It replaces "each session is a thread in its Bereich's channel".
- Guard test `server/sessions/private.test.ts` fails if the session registry ever sends to Buzz again.

## Safeguards and follow-ups

Done:
- Private by default in code, not in the prompt.
- Test for the outbound direction.
- Rule in the product docs, so a later design can't bring back "session = thread".

Follow-ups, approved by Alex and shipped the same evening:
1. **Only Alex steers his session.** A reply in a session's source thread is forwarded only when it
   comes from Alex's own Buzz account (config `user.buzz`). Teammates and other agents never start a
   turn, not even with an @Jeff mention. Their messages stay visible in Jeff's Buzz pages. Covered by
   `buzzThread.test.ts`.
2. **Hermes Jeff and Buzz, checked on Mini 1:** Hermes has no Buzz gateway enabled (platforms:
   telegram, api_server). No enabled cron posts to Buzz; the one cron that mentions Buzz, "Alex daily
   brief", is disabled and delivers locally. SOUL.md already says "Externe Sends (Buzz, WhatsApp, Mail …)
   nur mit Freigabe des genauen Inhalts". What is left is the `buzz` CLI on the machine, which Hermes
   could run through its terminal. That limit is a rule, not a technical lock. Every turn Jeff submits
   now carries an explicit note: the session is private, never write into Buzz, Mail or WhatsApp
   yourself (no CLI, no tool) unless Alex says so in this session for exactly this text; otherwise draft
   it (`server/hermes/note.ts`).
3. **Placeholder channel removed** from the Mini 1 config (backup at `data/jeff.json.bak-20261205`) and
   from `config/jeff.example.json`. No Bereich has a Buzz channel now.

Still open:
- A technical lock on the `buzz` CLI (for example a wrapper that refuses `send` without an approval
  token) would turn the rule in point 2 into a guarantee. It touches every agent on Mini 1, so it needs
  its own decision.
- Anyone who read the posts before deletion keeps what they saw.

## Open questions: multiplayer with Jeff (to explore later, not built)

Alex wants to explore Jeff working with the team. This incident shows what such a design must answer
first:
- **Who is in the room?** A session is Alex's by default. What makes a session shared: an explicit
  "mit Team teilen" act, a shared Bereich, or a separate "team Jeff"?
- **Memory boundary.** Hermes memory is one store across all of Alex's sessions. A team-facing Jeff
  must not be able to recall private sessions. Does that need a separate Hermes profile or memory scope?
- **Who may steer?** If teammates can talk to Jeff, can they start turns, approve tools or spend
  Alex's accounts (Composio, claude.ai, prod DB)? Which actions need Alex no matter who asks?
- **What is visible?** In a shared session, do teammates see the full transcript, tool calls and
  drafts, or only what is explicitly posted?
- **Identity.** One Jeff key signs for both the private assistant and any team agent. Should a team
  Jeff have its own Buzz identity, so it is clear which one speaks?
- **Defaults and signals.** Shared must be visible in the UI before the first word is sent (badge,
  composer label "geht an #…"), and private must stay the default.

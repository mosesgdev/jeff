# Incident: Jeff session answers posted into #general (2026-12-05)

**Status:** resolved. Fix live on Mini 1 (9bdd57f, 19:07 CET). Both leaked posts deleted at 19:15 CET with Alex's OK.
**Severity:** privacy. Internal work between Alex and Jeff became visible to the team. No credentials or customer data were exposed.
**All times:** CET, 2026-12-05.

## Summary

Alex started a Jeff session from a Buzz thread in **#general** ("@Anna Update zum Onboarding-Prototyp"),
so that Jeff could read the thread and help him with it. The server then posted the session's finished
answers back into that thread, signed by Jeff. Two answers went out that were meant only for Alex: a
summary with open points, and a reply to Anna's request that included a draft for Anna and the
prompt for Alex's Claude session. Everyone in #general could read them for between half an hour and
three hours.

This was not T3. T3 sessions (for example "Regular Onboarding Status") only stream their transcript
into Jeff's own window and never had a Buzz thread. The leak came from one Hermes session.

## Timeline

| Time | What happened |
|---|---|
| 15:23 | `22be5b9` fresh start of Jeff: session registry with `openThread` / `postToThread` / `mirror`. The design is "each session is a thread in its Bereich's Buzz channel". |
| 15:44 | `9144a65` replies in a session's Buzz thread are forwarded to the session as its next message. |
| 16:14 | `d650302` "Session starten" on any Buzz thread: the session takes over that thread. The posting path now works for **any** channel, including #general. |
| 16:23 | Alex starts a session from the #general thread. The first turn ends and its answer, "Worum es geht …", is posted into the thread as Jeff (`351331da…`). **Leak 1.** |
| 18:47 | Anna replies in the thread: "lass das mal umsetzen …". Jeff forwards it into the session as input, and a new turn starts. |
| 18:48 | That turn's answer is posted into the thread (`482eb96f…`): two ways forward, a draft for Anna ("geht nur mit deinem Ja raus") and the full prompt for Alex's Claude session. **Leak 2.** |
| ~19:05 | Alex notices and reports it. |
| 19:07 | `9bdd57f` deployed to Mini 1: sessions no longer post to Buzz at all. |
| 19:15 | With Alex's OK, both posts are deleted (Buzz deletion event, kind 5, signed by Jeff). The thread now holds only the 11 messages people wrote. |

## What was exposed

Visible to the members of #general (16 accounts, people and agents ):

1. **351331da… (16:23):** Jeff's summary for Alex: what the prototype is, the corrected numbers from the
   prod DB (already posted in the thread by an agent), Anna's decision, five open points, and Jeff
   offering Alex to draft replies or create Multica tickets.
2. **482eb96f… (18:48):** Jeff's answer to Anna's request, addressed to Alex: where the artifact lives
   (Alex's claude.ai account, a Claude session on the MacBook), two options (Jeff does it, or Alex
   does), a draft reply to Anna, and the full build prompt for the Claude session, ending with "Soll ich
   Weg 1 starten und den Entwurf an Anna senden?"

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
3. **Inbound forwarding closed the loop.** Anna's reply went into the session as its next message.
   So a teammate could start a turn in Alex's private session, and the answer to it went straight
   back to the team.

## Why it wasn't caught

- **The prompt promised the opposite.** The session prompt said "Schreib nicht selbst in Buzz, ausser
  Alex sagt es dir", and Jeff's answer said "ich schicke nichts ohne dein Ja". Both were true for the
  model. The server posted on the model's behalf anyway. The guard sat in the prompt, not in the code
  path that actually sent.
- **Tests covered only the inbound side.** `buzzThread.test.ts` checked that replies reach the session
  and that Jeff's own posts are not forwarded back. Nothing checked what goes out.
- **The Bereich-channel path never ran.** The immo channel in the config was still a placeholder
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

Recommended, not yet done:
1. **Treat inbound thread replies as material, not instructions.** Today a teammate's reply still
   starts a turn in Alex's session. Nothing leaks now, but it can steer Jeff. Option: show such
   replies in the session and wait for Alex, or forward only Alex's own Buzz messages.
2. **The Hermes Jeff agent on Buzz.** The same Jeff key (`ed7729fa…`) is used by the Hermes agent,
   which can post to Buzz itself through its own tools. That path is governed by Hermes' rules, not by
   this fix. It is worth checking that it can only post on Alex's explicit word.
3. **Remove the placeholder channel** (`areas[].buzz.channel = "<channel id>"`) from the Mini 1 config,
   or make it an explicit read-only "team channel". Then a later change can't silently turn posting
   back on.
4. **Audience check for anything that publishes.** Any new code that writes to Buzz, mail or WhatsApp
   needs an explicit per-message act from Alex, and a test that proves it.

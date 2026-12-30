# Performance

How fast Jeff's web app is, how it is measured, and what changed. Principles taken from Diri
(github.com/cristicretu/diri, `docs/bench.md`): draw only when something changed, one render per frame while
streaming, load what a screen needs when it needs it, and measure every change before and after.

## How it is measured

`node web/test/perf.measure.ts [--runs 5] [--only cold,open,stream,scroll,idle] [--json out.json]`

- Headless Chrome (Playwright, `channel: "chrome"`), 1512×900 at 2x, against Alex's real data:
  `JEFF_WEB` defaults to `http://127.0.0.1:4410/` (mini1 through the tunnel). A local build can be measured
  with `npx vite preview --config web/vite.measure.config.ts --port 5197` and `JEFF_WEB=http://127.0.0.1:5197/`.
- Read-only toward the server. The stream test proxies the Hermes gateway socket (`/api/gw`) and injects
  `message.start`, 300 `message.delta` (60/s) and `message.complete` into the page; the "turn started/ended"
  POST it causes is answered in the page. 40 keys are typed into the composer meanwhile.
- React renders are counted on the devtools hook (commits; components that rendered in a commit: fibers the
  commit visited with the PerformedWork flag). Main-thread time is CDP `Performance.getMetrics` TaskDuration.
  `PERF_PROFILE=1` prints the hottest functions of the stream test.
- Sessions: long = Hermes session with 612 stored messages (the chat shows its last 80 turns), short = 62
  messages, T3 = 240 items. Medians of 3–5 runs.
- Machine: MacBook (Apple silicon, macOS 27), Chrome headless; server mini1. Headless Chrome paints at 60 Hz,
  so frame numbers are relative, not the 120 Hz display.

## Before / after (20 Dec 2026)

Before = main at d12d975 (prod), after = 004bc42 (prod, deployed).

| What | Before | After |
| --- | --- | --- |
| Start: bytes over the wire (fresh cache) | 3.29 MB | 0.74 MB |
| Start: app script (`index-*.js`) | 1,311 KB (398 KB gzip, sent uncompressed) | 981 KB (333 KB sent gzipped); xterm 331 KB only when a terminal opens |
| Start: session list downloads | 2 × 541 KB (GET and live hello) | 1 × 180 KB (live hello, gzip) |
| Start: first paint / list on screen | 216 / 260 ms | 120 / 174 ms |
| `/api/sessions` | 541 KB, 35 ms | 179 KB gzip, 50 ms |
| Stream: React commits per delta | 1.2 | 1.1 (one per frame; at 60 deltas/s a frame holds ~1) |
| Stream: components rendered per delta | 164 | 88–94 |
| Stream: main-thread time, 300 deltas + 40 keys | 1,644 ms | 970–1,226 ms |
| Typing: components rendered per keystroke | 126 | 67 |
| Typing: JS per keystroke (profile) | n/a | ~2 ms |
| Session open (long / short / T3) | 785 / 626 / 164 ms | 852–947 / 643 / 166 ms (unchanged: Hermes `session.resume` dominates) |
| Scroll, long chat (p95 frame, slow frames of ~300) | 16.8 ms, 4 | 16.7 ms, 2 |
| Idle, Jeff home (20 s): frames / CPU / commits | 1,200 / 1.6 % / 13 | 1,201 / 1.6 % / 8 |
| Idle, long session (20 s): frames / CPU | 784 / 2.3 % | 792 / 2.4 % |
| Electron renderer (real app, `top`, 10 s) | 8.5 % (+ GPU 7.9 %) | 0.1 % (+ GPU 0 %), conditions not identical |

Typing latency by Event Timing (input → next paint) stays at p95 32–40 ms, which is the headless floor: a bare
textarea measures the same 32 ms.

## What changed

1. **Chat store** (`web/src/lib/hermes.ts`): a view subscribes to its own session and renders at most once per
   frame. Before, every change to any chat woke every open chat view, once per delta.
2. **Session view** (`views/Session.tsx`, `chat/Turn.tsx`): the message list is rebuilt when the chat changes,
   not on every keystroke; finished turns (`AgentTurn`) and Alex's messages (`UserLine`) are memoized, and only
   the running turn gets status and timer.
3. **Frozen Jeff figures** (`jeffAvatar.ts`): painted once per canvas size and look. Every render of any figure
   used to repaint all of them (a WebGL draw per older message per keystroke).
4. **Where a chat stands** (`lib/stand.ts`; every transcript, Buzz and WhatsApp): only a ResizeObserver puts the page
   back to its end or his line, after layout and before paint. The old MutationObserver did it before layout, which forced
   a layout per delta (212 ms in a 300-delta stream).
5. **Dates** (`lib/dates.ts` `deFormat`): one `Intl.DateTimeFormat` per option set. `toLocale…String` builds a
   new formatter per call (124 ms in the side column per streamed answer).
6. **Code split**: xterm.js loads when a terminal opens.
7. **Server**: JSON over 4 KB, hashed assets and the browser's live stream are gzipped; the session list comes
   once at start (live hello; GET only as a fallback after 2.5 s).

## What is left

- **Idle frames while sessions run.** At rest with running sessions the app still draws: the rail spinners
  (`rd-spin`, `steps(24)`), the home's turning marks (`jh-turn`), the Eingang's pulse dots and the working Jeff
  figure (30 fps). They show real state, so Part A left them. Paused (CSS and figure) the page draws 0 frames at
  0.02 % CPU. With nothing running all of them are already off. Possible next step: pause them while the window
  is not focused, as the figure already does.
- **Session open** waits on Hermes' `session.resume` over the gateway (~0.6–0.9 s for 62–612 messages); the
  notes request runs after it and could run beside it.
- **Long chats** show the last 80 turns, so virtualization is not needed yet (18,900 px of content scrolls
  without slow frames).

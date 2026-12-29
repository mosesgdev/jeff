// The phone with Jeff (Alex, 28 Dec): one call for the whole app, on every page, whatever Alex opens meanwhile.
// gptlive.ts holds the line; here is who is called and where the talk goes:
// - callJeff(): its own conversation ("Gespräch mit Jeff"), a new one per call; it starts without Bereich and
//   project, the server sorts it once Alex has said enough (server/sessions/index.ts callSaid). The session
//   is made with the first hand-off to Jeff, and the view never jumps there (the call bar opens it).
// - callFrom(session): started beside an open session: its own session too, linked to that one (voiceFrom) and in its
//   Bereich and project; its first message carries the origin's context (voiceOrigin.ts).
// - When the line breaks (Alex did not hang up), the next call from the same place soon after goes on in that session:
//   its Unter-Sessions run on, and what happened meanwhile is told (callStand.ts).
// Every hand-off says where Alex is right now (place.ts), hidden in the transcript.
import { stillAttachment } from "./attach.ts";
import { MORE_HINT } from "./callTurn.ts";
import { post, shell } from "./api.ts";
import { fileRef } from "./fileref.ts";
import { inCall, liveNow, onLiveChange, setLiveSession, startLive, stopLive, toggleMute, toggleShare, type LiveOrigin } from "./gptlive.ts";
import { askAndWait, chatRunning, readChat } from "./hermes.ts";
import { holdReload, liveOnline } from "./live.ts";
import { placeHint, type Place } from "./place.ts";
import { markRead, sessionNow, sessionsNow, startSession, waitAnswer, type Session } from "./sessions.ts";
import { withOrigin } from "./voiceOrigin.ts";

let place: Place | null = null;
/** The app says where Alex is (index.tsx). */
export const setPlace = (p: Place) => void (place = p);

/** What the voice knows about a call from anywhere (server/voice liveInstructions, at most 400 characters). */
const ANYWHERE = "Jeffs App. Alex ruft von überall an und wechselt dabei die Ansicht. Du siehst sie nicht, Jeff erfährt bei jeder Übergabe, welche Seite und Session offen ist. Sagt Alex „hier“, „das hier“ oder „diese Session“, gib es an Jeff weiter, statt nachzufragen.";

/** The call whose line broke last: from where, its session, when. */
let broken: { origin: string | null; id: string; at: number } | null = null;
const GOES_ON_MS = 10 * 60_000;
const GOES_ON = "Die Verbindung war abgerissen, dasselbe Gespräch mit Alex geht jetzt weiter. Was davor war, weiß Jeff. ";

const short = (t: string) => (t.length > 60 ? t.slice(0, 60).replace(/\s+\S*$/, "") + " …" : t);

/** Jeff's answer was heard: it is read, no notice and no Eingang card for it. */
function heard(id: string, t0: number) {
  let n = 0;
  const look = () => {
    const s = sessionNow(id);
    if (s?.state === "replied" && (s.stateAt ?? 0) >= t0) return void markRead(id, s.stateAt!).catch(() => {});
    if (++n < 10) setTimeout(look, 500);
  };
  look();
}

function call(origin: string | null): Promise<boolean> {
  // The call's session, made once; what Alex says while it is being made waits for it.
  const was = broken && broken.origin === origin && Date.now() - broken.at < GOES_ON_MS ? broken : null;
  const old = was ? sessionNow(was.id) : null;
  const on = old && !old.archived && !old.closedAt ? old : null;
  let made: Promise<Session> | null = on && Promise.resolve(on);
  let over = false;
  // One after the other, in the order he spoke (a picture may take a moment to upload).
  let inOrder: Promise<unknown> = Promise.resolve();
  const later = async (t: string, still: Blob | null, more: boolean) => {
    const sent = inOrder.then(() => hand(t, still, more));
    inOrder = sent.catch(() => {});
    return (await sent).answer;
  };
  const hand = async (t: string, still: Blob | null, more: boolean) => {
    const s = await made!;
    await readChat(s.native, s.profile);
    const hint = placeHint(place) ?? "";
    // Jeff works: Alex's words go into that turn (session.steer). With an inline picture they would wait behind it
    // (Hermes' rule for a busy session), so a picture goes by its path, and an addition to the last sentence without.
    if (chatRunning(s.native)) {
      const a = more ? null : await stillAttachment(still, "upload");
      return { answer: askAndWait(s.native, a ? `${t}\n\n${fileRef(a)}` : t, [], [MORE_HINT, hint].filter(Boolean).join("\n\n")) };
    }
    const a = await stillAttachment(still, "inline");
    return { answer: askAndWait(s.native, t, a ? [a] : [], hint || undefined) };
  };
  const ask = async (t: string, from: LiveOrigin | null, still: Blob | null, more = false) => {
    const t0 = Date.now();
    let id: string;
    let answer: string;
    if (made) {
      id = (await made).id;
      answer = await later(t, still, more);
    } else {
      made = (async () => {
        const a = await stillAttachment(still, "upload");
        const o = from ? sessionNow(from.id) : null;
        const context = [from?.context, placeHint(place)].filter(Boolean).join("\n\n");
        return startSession({
          title: from ? `Gespräch zu „${short(from.title)}“` : "Gespräch mit Jeff",
          titleSource: "derived",
          call: true,
          area: o?.area ?? null,
          project: o?.project ?? null,
          prompt: withOrigin(a ? `${t}\n\n${fileRef(a)}` : t, context),
          ...(from ? { voiceFrom: from.id } : {}),
        });
      })();
      // It did not start: the next hand-off tries again.
      made.catch(() => (made = null));
      id = (await made).id;
      if (!over) setLiveSession(id);
      answer = await waitAnswer(id, t0);
    }
    if (!over) heard(id, t0);
    return answer;
  };
  // The call is over: the server sorts it if it is not yet (a broken line may go on first), and its origin gets a quiet
  // note with the call's session (server/voice /api/voice/ended).
  const onEnd = (broke: boolean) => {
    over = true;
    const id = liveNow()?.session;
    broken = broke && id ? { origin, id, at: Date.now() } : liveNow()?.phase === "connecting" ? was : null; // not even connected: try again
    made?.then((s) => post("/api/voice/ended", { session: s.id, broke })).catch(() => {});
  };
  // A later answer of Jeff's the voice says counts as heard, like the one to a hand-off.
  const told = (at: number) => {
    const s = over ? null : liveNow()?.session;
    if (s) void markRead(s, at).catch(() => {});
  };
  const context = [on && GOES_ON, !origin && ANYWHERE].filter(Boolean).join("");
  return startLive({ ask, onEnd, told, session: on?.id, since: on ? was!.at : null, stand: () => ({ sessions: sessionsNow(), online: liveOnline() }), ...(origin ? { origin } : {}), ...(context ? { context } : {}) });
}

/** "Jeff anrufen": from anywhere, belongs to nothing. While a call runs it does nothing (false). */
export const callJeff = () => call(null);
/** The voice button beside an open session. */
export const callFrom = (session: string) => call(session);

/** Orders from the Mac app's floating panel and the launcher (app/callpanel.cjs): fixed words, one call at most. */
export function callOrder(what: string) {
  if (what === "start") void callJeff();
  else if (what === "hangup") stopLive();
  else if (what === "toggle") inCall() ? stopLive() : void callJeff();
  else if (what === "mute") toggleMute();
  else if (what === "share") toggleShare();
}

// While a call runs: a new build waits (it would reload the page and end the call), and the call's session counts as
// open in front of Alex, so its answers, which he hears, are not told to him again (server/notify openInFront).
if (typeof window !== "undefined") {
  let was: string | null = null;
  let tick: ReturnType<typeof setInterval> | undefined;
  const say = (session: string | null) => void post("/api/notify/presence", { device: shell() ? "mac-anruf" : "web-anruf", fg: !!session, session, need: null }).catch(() => {});
  onLiveChange(() => {
    const on = inCall();
    const id = on ? (liveNow()?.session ?? null) : null;
    if (id !== was) {
      was = id;
      clearInterval(tick);
      say(id);
      if (id) tick = setInterval(() => say(id), 60_000);
    }
    holdReload(on);
  });
}

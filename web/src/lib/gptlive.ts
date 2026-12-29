// GPT Live: a spoken conversation with Jeff. OpenAI's live voice model (gpt-live-1.2) listens and speaks
// over WebRTC; whenever something needs knowing or doing it delegates, and we hand that to Jeff (his Hermes
// session) and give the voice his answer to say. While Alex shares his screen (liveShare.ts) the voice sees it, and a
// delegation carries one still of it. How the call's Unter-Sessions stand it hears from the server's list
// (callStand.ts). The key stays on mini1 (server/voice). Also dictation:
// record, send to the server, get the text back.
import { noteSpoken } from "./voice.ts";
import { useSyncExternalStore } from "react";
import { post, shell } from "./api.ts";
import { CallStand, type StandSession } from "./callStand.ts";
import { AGAIN, CallTurn, SAME, WORKING, type HandOff } from "./callTurn.ts";
import { canShareScreen, detailLine, grabStill, liveShare, pickScreen, refusalNote, SHARE_OFF, SHARE_ON, takesVideo, watchTrack, type ShareNote, type ShareState } from "./liveShare.ts";

export type LiveLine = { who: "du" | "jeff"; text: string };
export type LiveState = {
  phase: "connecting" | "listening" | "asking" | "error" | "ended";
  lines: LiveLine[];
  error: string | null;
  /** The session the conversation runs in (where Jeff's turns land): null until the first hand-off. */
  session: string | null;
  /** The microphone is off; Jeff's voice goes on. */
  muted: boolean;
  /** Sharing the screen: "none" = no button. `shareNote`: why it did not work (the call goes on). */
  share: ShareState;
  shareNote: ShareNote | null;
};

let state: LiveState | null = null;
const subs = new Set<() => void>();
const put = (p: Partial<LiveState> | null) => {
  state = p === null ? null : { ...(state ?? { phase: "connecting", lines: [], error: null, session: null, muted: false, share: "none", shareNote: null }), ...p };
  subs.forEach((f) => f());
};
export const useLive = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => state,
  );
export const liveNow = () => state;
/** A call runs (or is being set up): no second one starts. Over or failed ones only still show their last word. */
export const inCall = (s: LiveState | null = state) => !!s && s.phase !== "ended" && s.phase !== "error";
export const onLiveChange = (f: () => void) => (subs.add(f), () => void subs.delete(f));
/** The session the call has become (phone.ts), once Jeff's first turn is on its way. */
export const setLiveSession = (id: string) => inCall() && put({ session: id });

/** The microphone off or on, at once; also for a page that paints nothing (window hidden). */
export function toggleMute() {
  if (!inCall()) return;
  const muted = !state!.muted;
  streams.mic?.getAudioTracks().forEach((t) => (t.enabled = !muted));
  put({ muted });
}

/** "Gespräch beendet" goes away by itself. */
const ENDED_MS = 4000;
let stopFn: (() => void) | null = null;
let shareFn: (() => void) | null = null;
/** The bar's button: asks what to share, or stops sharing. */
export const toggleShare = () => shareFn?.();
export const clearShareNote = () => state?.shareNote && put({ shareNote: null });

/** Why the picker gave nothing (liveShare.ts refusalNote), with what the Mac app knows. */
async function refusal(e: unknown, ms: number) {
  const sh = shell();
  return refusalNote(e, ms, !sh ? "none" : sh.screenSettings ? "mac" : "old", !!(await sh?.screenBlocked?.().catch(() => false)));
}

/** The running conversation's audio, read-only for the visualizer: Alex's mic and Jeff's voice (the remote
 *  WebRTC stream). Null before they exist and after the call ends. Nothing here changes the call. */
let streams: { mic: MediaStream | null; remote: MediaStream | null } = { mic: null, remote: null };
export const liveStreams = (): Readonly<typeof streams> => streams;

/** A line of the transcript grows while one side keeps talking. */
function say(who: LiveLine["who"], delta: string) {
  const lines = (state?.lines ?? []).slice();
  const last = lines[lines.length - 1];
  if (last?.who === who) lines[lines.length - 1] = { who, text: last.text + delta };
  else lines.push({ who, text: delta.trimStart() });
  put({ lines: lines.slice(-30) });
}

/** Whether Alex or Jeff is heard right now (WebRTC's own levels; also with the window hidden). */
async function loud(pc: RTCPeerConnection) {
  const out = { mic: false, voice: false };
  try {
    (await pc.getStats()).forEach((r: any) => {
      if (r.kind !== "audio" || typeof r.audioLevel !== "number") return;
      if (r.type === "media-source") out.mic ||= r.audioLevel > 0.02;
      else if (r.type === "inbound-rtp") out.voice ||= r.audioLevel > 0.01;
    });
  } catch {}
  return out;
}

/** The session a call was started from, as the server read it: its compact context (lib/voiceOrigin.ts). */
export type LiveOrigin = { id: string; title: string; context: string };

/**
 * Starts a conversation. `ask` gets what Alex said since the last hand-off (and `still`, one picture of the screen, when
 * he shares it right then; `more`: his last sentence goes on) and resolves with Jeff's answer;
 * `session` names the Hermes session it goes to (shown in the panel). `origin`: the session open when Alex
 * started the call; the voice model gets its context, and `ask` gets it too (for Jeff's first message).
 * `stand`: the server's session list; the voice hears from it how the Unter-Sessions of `state.session` stand, and
 * `told` when it was given a later answer of Jeff's to say. `since`: this call goes on with one whose line broke then.
 * `onEnd` runs once when the call is over (`broke`: the line did, Alex did not hang up). While a call runs, a second start does nothing (false).
 */
export async function startLive(opts: { ask: (text: string, origin: LiveOrigin | null, still: Blob | null, more: boolean) => Promise<string>; session?: string | null; context?: string; origin?: string | null; stand?: () => { sessions: readonly StandSession[]; online: boolean }; since?: number | null; told?: (stateAt: number) => void; onEnd?: (broke: boolean) => void }): Promise<boolean> {
  if (inCall()) return false;
  stopLive();
  put({ phase: "connecting", lines: [], error: null, session: opts.session ?? null, muted: false, share: "none", shareNote: null });
  const pc = new RTCPeerConnection();
  const audio = new Audio();
  audio.autoplay = true;
  let mic: MediaStream | null = null;
  let closed = false;
  let origin: LiveOrigin | null = null;
  let video: RTCRtpTransceiver | null = null;
  let sees = false;
  let told = 0;
  const share = liveShare<MediaStreamTrack>({
    pick: pickScreen,
    attach: async (t) => {
      watchTrack(t);
      await video!.sender.replaceTrack(t);
      if (t) await detailLine(video!.sender);
    },
    grab: grabStill,
    tell: (on) => dc.readyState === "open" && dc.send(JSON.stringify({ type: "session.instructions.append", event_id: `share_${++told}`, delegation_id: null, content: on ? SHARE_ON : SHARE_OFF })),
    show: (s, note) => state && put({ share: s, shareNote: note }),
    refusal,
  });
  let stand: CallStand | null = null;
  let standTick: ReturnType<typeof setInterval> | undefined;
  let standNo = 0;
  const append = (type: string, content: string) => dc.readyState === "open" && dc.send(JSON.stringify({ type, event_id: `stand_${++standNo}`, delegation_id: null, content }));
  /** From the first moment of the talk; the list is looked at, the voice hears only what changed. */
  const startStand = () => {
    if (!opts.stand || stand) return;
    const s = (stand = new CallStand({ know: (t) => append("session.thinking.append", t), say: (t) => append("session.commentary.append", t), told: opts.told }, opts.since ?? null));
    const tick = () => {
      s.tick({ now: Date.now(), call: state?.session ?? null, ...opts.stand!(), ...sound });
    };
    tick();
    standTick = setInterval(tick, 250);
  };
  // When his words go to Jeff (callTurn.ts), and the sound both watchers listen for.
  let sound = { mic: false, voice: false };
  let measuring = false;
  const listen = setInterval(() => {
    if ((turn.holding || stand?.waiting) && !measuring) {
      measuring = true;
      void loud(pc).then((x) => ((sound = x), (measuring = false)));
    } else if (!turn.holding && !stand?.waiting) sound = { mic: false, voice: false };
    turn.tick(Date.now(), sound.mic);
  }, 100);
  // In the order he spoke: an addition never overtakes an order whose still is not drawn yet.
  let inOrder: Promise<unknown> = Promise.resolve();
  const handOff = (h: HandOff) => {
    noteSpoken(h.text);
    if (h.id === null) stand?.asked(Date.now()), put({ phase: "asking" });
    const drawn = share.still();
    const asked = inOrder.then(() => drawn).then((still) => ({ answer: opts.ask(h.text, origin, still, h.more) }));
    inOrder = asked.catch(() => {});
    asked
      .then((x) => x.answer)
      .then((answer) => answer, (err: Error) => `Das hat nicht geklappt: ${err.message}`)
      .then((answer) => {
        if (closed) return;
        const say = turn.answered(h.key, answer, Date.now());
        // At most ~500 tokens go back; the voice summarises anyway. An answer it has got already is not said again.
        dc.send(JSON.stringify({ type: say ? "session.commentary.append" : "session.thinking.append", event_id: `jeff_${++n}`, delegation_id: h.id, content: say ? answer.slice(0, 1800) : SAME }));
        stand?.answered(answer, Date.now());
        put({ phase: turn.busy ? "asking" : "listening" });
      });
  };
  const turn = new CallTurn({
    go: handOff,
    same: (id, working) => {
      dc.send(JSON.stringify({ type: working ? "session.thinking.append" : "session.commentary.append", event_id: `stand_same_${++n}`, delegation_id: id, content: working ? WORKING : AGAIN }));
      stand?.answered("", Date.now());
      if (!turn.busy) put({ phase: "listening" });
    },
  });
  const stop = (broke = false) => {
    if (closed) return;
    turn.close(Date.now());
    closed = true;
    clearInterval(standTick);
    clearInterval(listen);
    share.close();
    watchTrack(null);
    shareFn = null;
    try {
      opts.onEnd?.(broke);
    } catch {}
    try {
      dc.readyState === "open" && dc.send(JSON.stringify({ type: "session.close", event_id: "close" }));
    } catch {}
    mic?.getTracks().forEach((t) => t.stop());
    streams = { mic: null, remote: null };
    setTimeout(() => pc.close(), 300);
    audio.srcObject = null;
  };
  stopFn = () => stop();
  // Alex hung up meanwhile: nothing left to say.
  const fail = (msg: string) => closed || (stop(!!stand), put({ phase: "error", error: msg }));
  pc.ontrack = (e) => ((audio.srcObject = e.streams[0]), (streams = { ...streams, remote: e.streams[0] ?? null }));
  const dc = pc.createDataChannel("oai-events");
  let n = 0;
  dc.onmessage = (m) => {
    let e: any;
    try {
      e = JSON.parse(m.data);
    } catch {
      return;
    }
    if (closed) return;
    switch (e.type) {
      case "session.started":
        if (sees && video?.currentDirection === "sendonly" && canShareScreen()) ((shareFn = () => void share.toggle()), share.ready());
        put({ phase: "listening" });
        return startStand();
      case "session.input_transcript.delta":
        turn.heard(e.delta ?? "", Date.now());
        stand?.heard(e.delta ?? "", Date.now());
        return say("du", e.delta ?? "");
      case "session.output_transcript.delta":
        turn.spoke(Date.now());
        stand?.spoke(e.delta ?? "", Date.now());
        return say("jeff", e.delta ?? "");
      case "session.delegation.created": {
        // Alex may not have finished: the words go when he has (turn → handOff).
        put({ phase: "asking" });
        if (turn.delegated(String(e.delegation?.id ?? e.delegation_id ?? ""), Date.now())) stand?.asked(Date.now());
        return;
      }
      case "session.closed": {
        // Its time was up or the line broke: Alex did not hang up.
        stop(e.reason === "expired" || e.reason === "connection_lost");
        put({ phase: "ended" });
        const over = state;
        return void setTimeout(() => state === over && put(null), ENDED_MS);
      }
      case "error":
        // The voice did not take the word about sharing or the Unter-Sessions: no reason to end the call.
        if (/^(share|stand)_/.test(String(e.error?.client_event_id ?? e.client_event_id ?? ""))) return;
        return fail(e.error?.message ?? "GPT Live hat einen Fehler gemeldet.");
    }
  };
  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    fail("Kein Zugriff auf das Mikrofon.");
    return true;
  }
  // Hung up while macOS asked for the microphone: it must not stay open.
  if (closed) {
    mic.getTracks().forEach((t) => t.stop());
    return true;
  }
  mic.getAudioTracks().forEach((t) => (t.enabled = !state?.muted));
  streams = { ...streams, mic };
  mic.getTracks().forEach((t) => pc.addTrack(t, mic!));
  // An empty video line: opens nothing, asks nothing; sharing later only puts a track on it.
  if (canShareScreen()) video = pc.addTransceiver("video", { direction: "sendonly" });
  try {
    await pc.setLocalDescription(await pc.createOffer());
  } catch (e) {
    fail((e as Error).message);
    return true;
  }
  // Send the offer once its candidates are in (no trickle on this path).
  await new Promise<void>((ok) => {
    if (pc.iceGatheringState === "complete") return ok();
    const t = setTimeout(ok, 2500);
    pc.addEventListener("icegatheringstatechange", () => pc.iceGatheringState === "complete" && (clearTimeout(t), ok()));
  });
  if (closed) return true;
  try {
    const r = await post<{ sdp: string; video?: boolean; origin?: LiveOrigin | null }>("/api/voice/live", { sdp: pc.localDescription!.sdp, context: opts.context, ...(opts.origin ? { origin: opts.origin } : {}) });
    if (closed) return true;
    origin = r.origin ?? null;
    sees = !!r.video && takesVideo(r.sdp);
    await pc.setRemoteDescription({ type: "answer", sdp: r.sdp });
  } catch (e) {
    fail((e as Error).message);
    return true;
  }
  pc.onconnectionstatechange = () => (pc.connectionState === "failed" || pc.connectionState === "disconnected") && !closed && fail("Die Verbindung zu GPT Live ist abgerissen.");
  return true;
}

export function stopLive() {
  stopFn?.();
  stopFn = null;
  if (state) put(null);
}

/* ---------- dictation ---------- */
/** Hex on this Mac (fast, local Parakeet) when the app has it and it runs; checked once. */
let hexOk: Promise<boolean> | null = null;
const hex = () => shell()?.hex;
const useHex = () => (hexOk ??= hex()?.available().catch(() => false) ?? Promise.resolve(false));

/** Records from the mic until stop(); Hex writes it down, or else mini1 locally (whisper.cpp). */
export async function record(): Promise<{ stop: (keep: boolean) => Promise<string> }> {
  const h = hex();
  if (h && (await useHex())) {
    const text = h.start();
    return { stop: (keep) => (keep ? (h.stop(), text) : (h.cancel(), text.then(() => ""))) };
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  rec.start(1000);
  return {
    stop: (keep) =>
      new Promise((ok, bad) => {
        rec.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          if (!keep) return ok("");
          const blob = new Blob(parts, { type: rec.mimeType || "audio/webm" });
          try {
            const r = await fetch(`/api/voice/transcribe?type=${encodeURIComponent(blob.type.split(";")[0])}`, { method: "POST", body: blob, headers: { "Content-Type": "application/octet-stream" } });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
            ok(String(d.text ?? ""));
          } catch (e) {
            bad(e);
          }
        };
        rec.state !== "inactive" ? rec.stop() : rec.onstop?.(new Event("stop"));
      }),
  };
}

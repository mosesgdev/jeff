// The look of a call with Jeff (lib/gptlive.ts drives it, lib/phone.ts says who is called): one bar for the whole app,
// under the navbar, or fullscreen on a phone. Hanging up, muting and sharing are always here, whatever page is open.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { shell } from "../lib/api.ts";
import { clearShareNote, inCall, liveStreams, stopLive, toggleMute, toggleShare, useLive, type LiveState } from "../lib/gptlive.ts";
import { callOrder } from "../lib/phone.ts";
import { VoiceBeam, type VoiceBeamMotion } from "../vendor/voice-glow/index.js";
import { Icon, useMedia } from "./ui.tsx";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

type LivePhase = LiveState["phase"];
/** What the visualizer shows: the call's phase, or "speaking" while Jeff's voice is audible. */
type VizState = LivePhase | "speaking";

const BARS = 5;
/** Bands from low to high, laid out so the strongest (lowest) sits in the middle. */
const BAR_ORDER = [3, 1, 0, 2, 4];

/**
 * Levels of the call's audio, read through Web Audio analysers on the mic and on Jeff's voice (read-only:
 * nothing is connected to the speakers). Writes each bar's level to its `--v`, every frame, without React;
 * returns whether Jeff is speaking now.
 */
function useLiveLevels(phase: LivePhase, muted: boolean) {
  const ref = useRef<HTMLSpanElement>(null);
  const [speaking, setSpeaking] = useState(false);
  const live = phase === "listening" || phase === "asking";
  const quiet = useRef(false);
  quiet.current = muted || phase === "asking";
  useEffect(() => {
    if (!live) {
      setSpeaking(false);
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    void ctx.resume().catch(() => {});
    const taps = new Map<MediaStream, AnalyserNode>();
    const tap = (st: MediaStream | null) => {
      if (!st || !st.getAudioTracks().length) return null;
      let a = taps.get(st);
      if (!a) {
        try {
          a = ctx.createAnalyser();
          a.fftSize = 256;
          a.smoothingTimeConstant = 0.72;
          ctx.createMediaStreamSource(st).connect(a);
          taps.set(st, a);
        } catch {
          return null;
        }
      }
      return a;
    };
    const buf = new Uint8Array(128);
    const zero = new Array<number>(BARS).fill(0);
    // Speech lives roughly in bins 2..40 (~350 Hz to 7.5 kHz at 48 kHz); five bands across it.
    const bands = (a: AnalyserNode | null) => {
      if (!a) return zero;
      a.getByteFrequencyData(buf);
      const out: number[] = [];
      const lo = 2;
      const w = (40 - lo) / BARS;
      for (let b = 0; b < BARS; b++) {
        let sum = 0;
        const from = Math.floor(lo + b * w);
        const to = Math.floor(lo + (b + 1) * w);
        for (let k = from; k < to; k++) sum += buf[k];
        const v = sum / (to - from) / 255;
        out.push(Math.min(1, Math.max(0, (v - 0.15) * 1.6)));
      }
      return out;
    };
    let raf = 0;
    let said = false;
    let heardAt = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const { mic, remote } = liveStreams();
      const r = bands(tap(remote));
      const loud = r.reduce((x, y) => x + y, 0) / BARS;
      if (loud > 0.05) {
        heardAt = t;
        if (!said) (said = true), setSpeaking(true);
      } else if (said && t - heardAt > 450) (said = false), setSpeaking(false);
      // Thinking: flat bars under the sweep; listening: Alex's level (none while muted).
      const show = said ? r : quiet.current ? zero : bands(tap(mic));
      const el = ref.current;
      if (el) for (let i = 0; i < el.children.length; i++) (el.children[i] as HTMLElement).style.setProperty("--v", show[BAR_ORDER[i % BARS]].toFixed(3));
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      const el = ref.current;
      if (el) for (const c of Array.from(el.children)) (c as HTMLElement).style.removeProperty("--v");
      void ctx.close().catch(() => {});
    };
  }, [live]);
  return { ref, speaking };
}

/** Five bars in the manner of a voice agent's visualizer: a sweep while connecting or thinking, the
 *  live level while listening (Alex) or speaking (Jeff), flat when the call is over. */
function LiveBars({ state, barsRef }: { state: VizState; barsRef: React.RefObject<HTMLSpanElement | null> }) {
  return (
    <span ref={barsRef} className="rd-viz" data-state={state} aria-hidden="true">
      {Array.from({ length: BARS }, (_, i) => (
        <i key={i} style={{ "--i": i } as CSSProperties} />
      ))}
    </span>
  );
}

/** Error glow: clearly red (the light theme's tuning washes red out to pink, so it always uses the dark one). */
const GLOW_RED = ["#ff3b30", "#ff453a", "#e0262f", "#ff5c4d", "#d91f26", "#ff4f45", "#c81d25"];

/**
 * The fullscreen call's voice glow: the original voice-glow (vendored, type mobile, colorful) behind the transcript
 * and the buttons. It reads the call's own streams (Alex's mic, or Jeff's voice while he speaks) through its own
 * read-only analyser, exactly as the original does with a microphone; nothing here changes the call. Thinking is our
 * own driver of its `motion` input (the original's is Pro): the lobes gather into one soft beam that sways gently
 * round the middle, as on the iPhone (ios/Jeff/Views/LiveCall.swift). Reduced motion: no beam, a still glow.
 */
function LiveGlow({ state, muted }: { state: VizState; muted: boolean }) {
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const thinking = (state === "connecting" || state === "asking") && !still;
  const on = useRef(thinking);
  on.current = thinking;
  const beam = useRef({ gather: 0, t: 0, last: 0 });
  const motion = useCallback((): VoiceBeamMotion | null => {
    const b = beam.current;
    const now = performance.now();
    const dt = b.last ? Math.min(0.05, (now - b.last) / 1000) : 1 / 60;
    b.last = now;
    const target = on.current ? 1 : 0;
    b.gather += (target - b.gather) * (1 - Math.exp(-dt / (target ? 0.45 : 0.35)));
    if (b.gather < 0.002) return (b.t = 0), null;
    b.t += dt;
    const ph = (2 * Math.PI * b.t) / 3.2;
    return { gather: b.gather, offset: 0.3 * Math.sin(ph), stretch: 0.25 * Math.abs(Math.cos(ph)), heldLevel: 0.45 };
  }, []);
  const error = state === "error";
  const { mic, remote } = liveStreams();
  const stream = state === "speaking" ? remote : state === "listening" && !muted ? mic : null;
  const dark = document.body.classList.contains("rd-dark");
  return (
    <VoiceBeam
      type="mobile"
      className="rd-livefs-glow"
      theme={error || dark ? "dark" : "light"}
      stream={stream}
      level={error ? 0.42 : (state === "connecting" || state === "asking") && still ? 0.35 : 0}
      motion={motion}
      active={state !== "ended"}
      idle={error ? 0 : muted && state === "listening" ? 0.22 : undefined}
      {...(error ? { colors: GLOW_RED, hueRange: 0, bandStrength: 0, coreLight: 0, saturation: 2, strength: 1 } : {})}
      aria-hidden="true"
    >
      <div className="rd-livefs-glow-host" />
    </VoiceBeam>
  );
}

const liveLabel = (s: LiveState, speaking: boolean) =>
  s.phase === "connecting"
    ? "Verbindet …"
    : s.phase === "error"
      ? (s.error ?? "Fehler")
      : s.phase === "ended"
        ? "Gespräch beendet"
        : speaking
          ? "Jeff spricht"
          : s.phase === "asking"
            ? "Jeff denkt nach …"
            : s.muted
              ? "Stumm"
              : "Hört zu";

/** Why sharing did not work, under the call's head; the call goes on. */
function ShareNoteLine({ note }: { note: LiveState["shareNote"] }) {
  if (!note) return null;
  return (
    <div className="rd-live-n">
      <span>{note.text}</span>
      {note.settings && (
        <button type="button" className="rd-live-x" onClick={() => void shell()?.screenSettings?.()}>
          Einstellungen öffnen
        </button>
      )}
      <button type="button" className="rd-live-x ico" aria-label="Hinweis schließen" onClick={clearShareNote}>
        <Icon name="x" size={12} />
      </button>
    </div>
  );
}

/** The one sign of the running call, on every page (index.tsx): a slim bar in the page's flow, so it covers nothing;
 *  fullscreen on a phone or touch screen until Alex makes it small there. `onOpen` opens the call's session. */
export function CallBar({ onOpen }: { onOpen: (session: string) => void }) {
  const s = useLive();
  // The bar is the only way to hang up: should the app's page ever go away under it (a crash), the call ends with it.
  useEffect(() => stopLive, []);
  // The Mac app: without a call the shell hears so (and that this page listens); with one, Call below says how it stands.
  useEffect(() => {
    if (!s) void shell()?.call?.(null);
  }, [!s]);
  useEffect(() => {
    if (!shell()?.call) return;
    const f = (e: Event) => callOrder(String((e as CustomEvent).detail));
    window.addEventListener("jeff-call", f);
    return () => window.removeEventListener("jeff-call", f);
  }, []);
  return s && <Call s={s} onOpen={onOpen} />;
}

function Call({ s, onOpen }: { s: LiveState; onOpen: (session: string) => void }) {
  const touch = useMedia("(max-width: 640px), (pointer: coarse)");
  const [small, setSmall] = useState(false);
  const [words, setWords] = useState(false);
  const full = touch && !small;
  const muted = s.muted;
  const { ref, speaking } = useLiveLevels(s.phase, muted);
  const over = !inCall(s);
  const last = useRef<HTMLDivElement>(null);
  useEffect(() => void last.current?.scrollTo(0, last.current.scrollHeight), [s.lines, words]);
  const state: VizState = speaking && !over ? "speaking" : s.phase;
  // env(safe-area-inset-*) is only non-zero with viewport-fit=cover; set it while the fullscreen call is
  // open (not app-wide, so nothing else moves under the notch) and put the old value back after.
  useEffect(() => {
    const m = full ? document.querySelector<HTMLMetaElement>('meta[name="viewport"]') : null;
    if (!m || /viewport-fit/.test(m.content)) return;
    const was = m.content;
    m.content = `${was}, viewport-fit=cover`;
    return () => void (m.content = was);
  }, [full]);
  const label = liveLabel(s, speaking);
  const sharing = s.share === "on";
  // The Mac app's floating panel shows the same (app/callpanel.cjs).
  useEffect(() => void shell()?.call?.({ on: !over, error: s.phase === "error", label, viz: state, muted, share: s.share }), [over, s.phase, label, state, muted, s.share]);
  if (full) {
    const root = document.querySelector(".rd-root");
    const view = (
      <div className={cx("rd-livefs", s.phase)} role="dialog" aria-modal="true" aria-label="Anruf mit Jeff">
        <LiveGlow state={state} muted={muted} />
        <div className="rd-livefs-top">
          {sharing ? "Anruf mit Jeff · Bildschirm wird geteilt" : "Anruf mit Jeff"}
          {!over && (
            <button type="button" className="rd-livefs-min" onClick={() => setSmall(true)} aria-label="Anruf klein anzeigen">
              <Icon name="down" size={20} />
            </button>
          )}
        </div>
        <div className="rd-livefs-mid">
          <p className="rd-livefs-l" role="status" aria-live="polite">
            {label}
          </p>
          <ShareNoteLine note={s.shareNote} />
        </div>
        <div className="rd-livefs-t">
          {s.lines.slice(-4).map((l, k) => (
            <p key={k} className={l.who}>
              <b>{l.who === "du" ? "Du" : "Jeff"}</b>
              <span>{l.text}</span>
            </p>
          ))}
        </div>
        <div className="rd-livefs-bar">
          {over ? (
            <button type="button" className="rd-livefs-btn" onClick={() => stopLive()} aria-label="Schließen">
              <Icon name="x" size={24} />
            </button>
          ) : (
            <>
              <button type="button" className={cx("rd-livefs-btn", muted && "on")} onClick={toggleMute} aria-pressed={muted} aria-label={muted ? "Mikrofon an" : "Mikrofon stumm"}>
                <Icon name={muted ? "micOff" : "mic"} size={24} />
              </button>
              {s.share !== "none" && (
                <button type="button" className={cx("rd-livefs-btn", sharing && "on")} onClick={toggleShare} aria-label={sharing ? "Bildschirm nicht mehr teilen" : "Bildschirm teilen"}>
                  <Icon name="share" size={24} />
                </button>
              )}
              <button type="button" className="rd-livefs-btn end" onClick={() => stopLive()} aria-label="Auflegen">
                <Icon name="phone" size={28} style={{ transform: "rotate(135deg)" }} />
              </button>
            </>
          )}
        </div>
      </div>
    );
    return root ? createPortal(view, root) : view;
  }
  return (
    <section className={cx("rd-live", s.phase, sharing && "sharing")} aria-label="Anruf mit Jeff">
      <div className="rd-live-h">
        <LiveBars state={state} barsRef={ref} />
        <span className="rd-live-l" role="status" aria-live="polite">
          {label}
        </span>
        {s.session && (
          <button type="button" className="rd-live-x ico" onClick={() => onOpen(s.session!)} aria-label="Gespräch öffnen" data-tip="Gespräch öffnen">
            <Icon name="talk" size={16} />
          </button>
        )}
        {s.lines.length > 0 && (
          <button type="button" className={cx("rd-live-x", "ico", "words", words && "on")} onClick={() => setWords(!words)} aria-expanded={words} aria-label="Mitschrift" data-tip={words ? "Mitschrift zuklappen" : "Mitschrift"}>
            <Icon name="down" size={16} />
          </button>
        )}
        <span className="rd-sp" />
        {over ? (
          <button type="button" className="rd-live-x" onClick={stopLive}>
            Schließen
          </button>
        ) : (
          <>
            {s.share !== "none" && (
              <button type="button" className={cx("rd-live-x", "share", sharing && "on")} onClick={toggleShare} aria-label={sharing ? "Bildschirm nicht mehr teilen" : "Bildschirm teilen"} data-tip={sharing ? "Bildschirm nicht mehr teilen" : undefined}>
                <Icon name="share" size={16} />
                <span>{sharing ? "Teilt Bildschirm" : "Bildschirm teilen"}</span>
                {sharing && <Icon name="x" size={12} />}
              </button>
            )}
            <button type="button" className={cx("rd-live-x", "ico", "mute", muted && "on")} onClick={toggleMute} aria-pressed={muted} aria-label="Stumm" data-tip={muted ? "Mikrofon an" : "Stumm"}>
              <Icon name={muted ? "micOff" : "mic"} size={16} />
            </button>
            <button type="button" className="rd-live-x ico end" onClick={stopLive} aria-label="Auflegen" data-tip="Auflegen">
              <Icon name="phone" size={16} style={{ transform: "rotate(135deg)" }} />
            </button>
          </>
        )}
      </div>
      <ShareNoteLine note={s.shareNote} />
      {words && s.lines.length > 0 && (
        <div className="rd-live-t" ref={last} tabIndex={0} aria-label="Mitschrift">
          {s.lines.map((l, k) => (
            <p key={k} className={l.who}>
              <b>{l.who === "du" ? "Du" : "Jeff"}</b>
              <span>{l.text}</span>
            </p>
          ))}
        </div>
      )}
    </section>
  );
}

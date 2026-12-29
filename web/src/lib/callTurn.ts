// When Alex's words go to Jeff in a GPT Live call (29 Dec: one sentence with a pause to think arrived as two orders, and
// Jeff worked on the first half). GPT Live's session.delegation.created carries no words and says nothing about the end
// of a sentence (guides/live-delegation: "a transcript fragment is not a complete user turn", transcripts may come
// later), so the app keeps the words and decides:
// - A hand-off waits until Alex has really stopped: half a second after a finished sentence, a little longer without a
//   full stop, longest after a word that cannot end one ("und", "bei", a comma). Quiet time before the delegation counts,
//   so a finished order hardly waits. A second delegation meanwhile is the same hand-off.
// - What he says right after a hand-off is an addition (`more`): it goes into the running task (phone.ts), also when the
//   voice model does not delegate it by itself.
// - Two hand-offs in one run of Jeff's may end with the same answer: it is said once.
// Pure, driven by `tick`; the server (watch) uses it too, the iPhone's twin is ios/Jeff/Core/CallTurn.swift.

export type HandOff = {
  key: number;
  /** The delegation it answers (the last one, when several came for it); null: the voice model made none. */
  id: string | null;
  text: string;
  /** Goes on where the last hand-off stopped. */
  more: boolean;
};
export type TurnOut = {
  go: (h: HandOff) => void;
  /** A delegation without new words: nothing goes out (never the same order twice). `working`: Jeff has them already. */
  same: (id: string, working: boolean) => void;
};

/** Late transcripts of words spoken before the delegation. */
export const FLOOR_MS = 400;
export const DONE_MS = 500;
export const OPEN_MS = 1200;
export const DANGLING_MS = 2500;
/** He talks on and on: then what is there goes. */
export const CAP_MS = 20_000;
/** A delegation, but no words yet. */
const EMPTY_MS = 1500;
const EMPTY_IDLE_MS = 3000;
/** Speech this soon after the last word before a hand-off goes on with it. */
const MORE_MS = 4000;
const NOISE_MS = 4000;

// Not the words that end German verbs ("mach das Licht an", "hör auf", "schau nach").
const LAST = new Set(
  "und oder aber sondern denn weil dass ob wenn als also dann damit bevor nachdem sodass sowie bei mit von zum zur für in im am bis gegen ohne der den dem des ein eine einen einem einer eines mein meine meinen dein deine deinen ihre ich du er wir ähm äh öhm hm and or but because that if when with for to the a of so then".split(" "),
);
const lastWord = (t: string) => (/([\p{L}]+)[^\p{L}\p{N}]*$/u.exec(t)?.[1] ?? "").toLowerCase();
const ended = (t: string) => /[.?!…]["“”»)]*\s*$/u.test(t);
/** The words cannot be the end of a sentence. */
export const dangling = (t: string) => !ended(t) && (/[,;:–-]\s*$/.test(t) || LAST.has(lastWord(t)));
/** How long Alex has to be quiet after these words. */
export const waitFor = (t: string) => (dangling(t) ? DANGLING_MS : ended(t) ? DONE_MS : OPEN_MS);
const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export class CallTurn {
  private out: TurnOut;
  private buf = "";
  private wordAt = -Infinity;
  private bufAt = 0;
  private soundAt = -Infinity;
  private micSince: number | null = null;
  private micLast = -Infinity;
  private hold: { id: string; at: number } | null = null;
  private last: { text: string; wordAt: number } | null = null;
  private replied = false;
  private n = 0;
  private open = new Map<number, number>();
  private given: { text: string; at: number }[] = [];

  constructor(out: TurnOut) {
    this.out = out;
  }

  /** The caller measures the microphone and ticks closely. */
  get holding() {
    return this.hold !== null || (this.open.size > 0 && !!this.buf.trim());
  }
  /** Jeff works on a hand-off, or one is about to go. */
  get busy() {
    return this.hold !== null || this.open.size > 0;
  }

  get count() {
    return this.open.size + (this.hold ? 1 : 0);
  }

  heard(delta: string, now: number) {
    if (!delta) return;
    if (!this.buf.trim()) (this.bufAt = now), (this.replied = false);
    this.buf += delta;
    this.wordAt = now;
  }

  /** The voice speaks: words before that were for it, unless it delegates them. */
  spoke(now: number) {
    if (now > this.wordAt) this.replied = true;
  }

  /** true: a hand-off begins; false: the delegation belongs to one that has not gone out yet. */
  delegated(id: string, now: number): boolean {
    const fresh = !this.hold;
    this.hold = { id, at: this.hold?.at ?? now };
    return fresh;
  }

  tick(now: number, mic = false) {
    if (mic) {
      this.micSince ??= now;
      this.micLast = now;
      // Louder for long without a word: the room, not Alex.
      if (now - Math.max(this.micSince, this.wordAt) < NOISE_MS) this.soundAt = now;
    } else if (now - this.micLast > 600) this.micSince = null;
    const text = this.buf.trim();
    const quiet = now - Math.max(this.wordAt, this.soundAt);
    if (this.hold) {
      const held = now - this.hold.at;
      if (!text) return void (held >= (this.open.size ? EMPTY_MS : EMPTY_IDLE_MS) && this.empty());
      if ((held >= FLOOR_MS && quiet >= waitFor(text)) || held >= CAP_MS) this.go(this.hold.id, now);
    } else if (text && this.open.size && !this.replied && this.goesOn(text) && quiet >= DANGLING_MS) this.go(null, now);
  }

  /** The answer to a hand-off came: whether the voice still has to say it. */
  answered(key: number, text: string, now: number): boolean {
    const at = this.open.get(key) ?? now;
    this.open.delete(key);
    const t = norm(text);
    // Given since this one went out: the two ran as one.
    if (this.given.some((g) => g.at >= at && g.text.includes(t))) return false;
    this.given = [...this.given, { text: t, at: now }].slice(-10);
    return true;
  }

  /** Alex hung up (or the line broke): a finished order still goes, half a sentence never does. */
  close(now: number) {
    const text = this.buf.trim();
    if (this.hold && text && !dangling(text) && (ended(text) || now - Math.max(this.wordAt, this.soundAt) >= DONE_MS)) this.go(this.hold.id, now);
    this.hold = null;
    this.buf = "";
  }

  private goesOn(text: string) {
    if (!this.last) return false;
    if (/^[,;.…)]/.test(text)) return true;
    return this.bufAt - this.last.wordAt < MORE_MS && (/^\p{Ll}/u.test(text) || !ended(this.last.text));
  }

  private empty() {
    const id = this.hold!.id;
    this.hold = null;
    this.out.same(id, this.open.size > 0);
  }

  private go(id: string | null, now: number) {
    const text = this.buf.trim();
    const more = this.open.size > 0 && this.goesOn(text);
    this.last = { text, wordAt: this.wordAt };
    this.buf = "";
    this.hold = null;
    const key = ++this.n;
    this.open.set(key, now);
    this.out.go({ key, id, text: text.replace(/^[,;.…)\s]+/, "") || text, more });
  }
}

/** What the voice gets instead of Jeff's answer: silent, except AGAIN, which it says. */
export const WORKING = "Daran arbeitet Jeff schon, seine Antwort kommt noch.";
export const SAME = "Dazu gibt es keine eigene Antwort: Was Jeff eben gemeldet hat, gilt auch dafür. Wiederhole es nicht.";
export const AGAIN = "Dazu sind bei mir keine neuen Worte angekommen. Sag es bitte noch einmal.";

/** Goes hidden with words that reach Jeff while he works (phone.ts, server/voice/add.ts). */
export const MORE_HINT = "[Jeff-App: gesprochen, während du arbeitest]\nDas hat Alex im Telefonat direkt nach seiner letzten Nachricht gesagt. Geht der Satz davor hier weiter, lies beides als einen Satz und passe die laufende Aufgabe an. Ist es ein eigener Auftrag, erledige ihn zusätzlich. Fang nichts doppelt an und antworte am Ende einmal für alles.";

// Sharing the screen in a GPT Live call: start, stop, ended, a cancelled picker, hanging up while it is open, the
// still for a delegation (only while sharing, never in the way of the question).
import { test } from "node:test";
import assert from "node:assert/strict";
import { liveShare, refusalNote, takesVideo, type ShareNote } from "./liveShare.ts";

class FakeTrack {
  readyState: "live" | "ended" = "live";
  private fns: (() => void)[] = [];
  stop() {
    this.readyState = "ended"; // as in the browser: stop() fires no "ended"
  }
  addEventListener(_t: string, f: any) {
    this.fns.push(f);
  }
  end() {
    this.readyState = "ended";
    this.fns.forEach((f) => f());
  }
}
const tick = () => new Promise((ok) => setTimeout(ok));
const deferred = <T,>() => {
  let ok!: (v: T) => void, bad!: (e: unknown) => void;
  return { p: new Promise<T>((a, b) => ((ok = a), (bad = b))), ok, bad };
};

function setup(over: Record<string, unknown> = {}) {
  const log: string[] = [];
  const line: (FakeTrack | null)[] = [];
  const tracks: FakeTrack[] = [];
  let note: ShareNote | null = null;
  const s = liveShare<any>({
    pick: async () => (tracks.push(new FakeTrack()), tracks.at(-1)),
    attach: async (t: FakeTrack | null) => void line.push(t),
    grab: async () => new Blob(["bild"]),
    tell: (on: boolean) => void log.push(on ? "an" : "aus"),
    show: (x: string, n: ShareNote | null) => ((note = n), void log.push(x)),
    refusal: () => null,
    ...over,
  });
  return { s, log, line, tracks, note: () => note };
}

test("a call starts without a picture and nothing is asked before the click", async () => {
  const { s, line, tracks } = setup();
  await s.toggle(); // before session.started
  assert.equal(s.state(), "none");
  s.ready();
  assert.equal(s.state(), "off");
  assert.equal(await s.still(), null);
  assert.deepEqual([line, tracks], [[], []]);
});

test("start, stop, start again: the track is on the line, then off and stopped; the voice is told each time", async () => {
  const { s, log, line, tracks } = setup();
  s.ready();
  await s.toggle();
  assert.equal(s.state(), "on");
  assert.equal(line[0], tracks[0]);
  await s.toggle();
  assert.equal(s.state(), "off");
  assert.equal(line[1], null);
  assert.equal(tracks[0].readyState, "ended");
  await s.toggle();
  assert.equal(line[2], tracks[1]);
  assert.deepEqual(log, ["off", "picking", "on", "an", "off", "aus", "picking", "on", "an"]);
});

test("macOS ends the sharing (ended): off, line empty, the voice knows", async () => {
  const { s, log, line, tracks } = setup();
  s.ready();
  await s.toggle();
  tracks[0].end();
  await tick();
  assert.equal(s.state(), "off");
  assert.equal(line.at(-1), null);
  assert.equal(log.at(-1), "aus");
});

test("cancelled picker: off again, no word about it, the voice hears nothing", async () => {
  const { s, log, note } = setup({ pick: async () => Promise.reject(new Error("x")) });
  s.ready();
  await s.toggle();
  assert.deepEqual(log, ["off", "picking", "off"]);
  assert.equal(note(), null);
});

test("macOS refuses: the note shows, the next click tries again", async () => {
  const { s, note } = setup({ pick: async () => Promise.reject(new Error("x")), refusal: async () => ({ text: "Freigabe fehlt", settings: true }) });
  s.ready();
  await s.toggle();
  assert.equal(s.state(), "off");
  assert.equal(note()?.settings, true);
});

test("the picker never answers (macOS keeps a cancel to itself): a double click asks once, a later click asks again; the first one, coming late, is stopped", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const picks: ReturnType<typeof deferred<FakeTrack>>[] = [];
  const { s, line } = setup({ pick: () => (picks.push(deferred<FakeTrack>()), picks.at(-1)!.p) });
  s.ready();
  void s.toggle();
  void s.toggle();
  assert.equal(picks.length, 1);
  t.mock.timers.tick(2000);
  void s.toggle();
  assert.equal(picks.length, 2);
  const [late, now] = [new FakeTrack(), new FakeTrack()];
  picks[0].ok(late);
  picks[1].ok(now);
  await tick();
  assert.equal(late.readyState, "ended");
  assert.deepEqual(line, [now]);
  assert.equal(s.state(), "on");
});

test("what a refused picker means: a cancel says nothing, macOS' refusal shows the way, an old app asks for a restart", () => {
  const err = (name: string, message = "") => Object.assign(new Error(message), { name });
  assert.equal(refusalNote(err("NotAllowedError", "Permission denied"), 3000, "none", false), null);
  assert.match(refusalNote(err("NotAllowedError", "Permission denied by system"), 50, "none", false)!.text, /Systemeinstellungen/);
  assert.match(refusalNote(err("NotReadableError"), 3000, "none", false)!.text, /Gespräch läuft weiter/);
  assert.equal(refusalNote(err("NotReadableError"), 3000, "mac", true), null); // cancelled: the picker needs no permission
  assert.equal(refusalNote(err("NotReadableError"), 100, "mac", true)!.settings, true);
  assert.equal(refusalNote(err("NotAllowedError", "Permission denied by system"), 5000, "mac", true)!.settings, true);
  assert.equal(refusalNote(err("NotReadableError"), 100, "mac", false)!.settings, undefined);
  assert.match(refusalNote(err("NotSupportedError"), 5, "old", false)!.text, /neu starten/);
});

test("hung up while the picker is open: the track is stopped at once and never sent", async () => {
  const d = deferred<FakeTrack>();
  const { s, line, log } = setup({ pick: () => d.p });
  s.ready();
  const going = s.toggle();
  s.close();
  const t = new FakeTrack();
  d.ok(t);
  await going;
  assert.equal(t.readyState, "ended");
  assert.deepEqual(line, []);
  assert.deepEqual(log, ["off", "picking", "none"]);
});

test("hanging up while sharing stops the capture", async () => {
  const { s, tracks } = setup();
  s.ready();
  await s.toggle();
  s.close();
  assert.equal(tracks[0].readyState, "ended");
  assert.equal(await s.still(), null);
});

test("the line does not take the track: stopped, a note, the call goes on", async () => {
  const { s, tracks, note, log } = setup({ attach: async () => Promise.reject(new Error("x")) });
  s.ready();
  await s.toggle();
  assert.equal(s.state(), "off");
  assert.equal(tracks[0].readyState, "ended");
  assert.match(note()!.text, /Gespräch läuft weiter/);
  assert.ok(!log.includes("an"));
});

test("a delegation gets exactly one still while sharing, none before and after", async () => {
  let grabs = 0;
  const { s } = setup({ grab: async () => (grabs++, new Blob(["bild"])) });
  s.ready();
  assert.equal(await s.still(), null);
  await s.toggle();
  assert.equal((await s.still())?.size, 4);
  assert.equal(grabs, 1);
  await s.toggle();
  assert.equal(await s.still(), null);
  assert.equal(grabs, 1);
});

test("the still fails or never comes: null, so the question goes out", async () => {
  const a = setup({ grab: async () => Promise.reject(new Error("x")) });
  a.s.ready();
  await a.s.toggle();
  assert.equal(await a.s.still(), null);
  const b = setup({ grab: () => new Promise(() => {}) });
  b.s.ready();
  await b.s.toggle();
  const t0 = Date.now();
  assert.equal(await b.s.still(), null);
  assert.ok(Date.now() - t0 < 4000);
});

test("the answer takes video only with an active H.264 line", () => {
  const sdp = (m: string) => `v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n${m}`;
  assert.equal(takesVideo(sdp("m=video 9 UDP/TLS/RTP/SAVPF 108\r\na=rtpmap:108 H264/90000\r\na=recvonly\r\n")), true);
  assert.equal(takesVideo(sdp("m=video 0 UDP/TLS/RTP/SAVPF 108\r\na=rtpmap:108 H264/90000\r\na=recvonly\r\n")), false);
  assert.equal(takesVideo(sdp("m=video 9 UDP/TLS/RTP/SAVPF 108\r\na=rtpmap:108 H264/90000\r\na=inactive\r\n")), false);
  assert.equal(takesVideo(sdp("m=video 9 UDP/TLS/RTP/SAVPF 96\r\na=rtpmap:96 VP8/90000\r\na=recvonly\r\n")), false);
  assert.equal(takesVideo(sdp("")), false);
});

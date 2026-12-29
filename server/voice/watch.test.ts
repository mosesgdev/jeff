import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, test } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { attachWatchVoice, liveCalls, watchReportLine, type CallSetup } from "./watch.ts";
import { FRAME_SAMPLES, Kind, Reorder, State, coder, decodeAudio, encodeAudio, frame, json, parse, peak } from "./watchWire.ts";

const sine = (n: number, amp: number, f = 440) => Int16Array.from({ length: n }, (_, i) => Math.round(amp * Math.sin((2 * Math.PI * f * i) / 16000)));
const pcmBytes = (p: Int16Array) => Buffer.from(p.buffer, p.byteOffset, p.byteLength);

describe("watch wire", () => {
  test("frames carry kind, call and payload", () => {
    const b = frame(Kind.line, 0xfffffff0, "Grüß dich");
    const f = parse(b)!;
    assert.equal(f.kind, Kind.line);
    assert.equal(f.call, 0xfffffff0);
    assert.equal(f.payload.toString("utf8"), "Grüß dich");
    assert.equal(parse(Buffer.from([0x41, 1, 0, 0, 0, 0])), null);
    assert.equal(parse(Buffer.from([0x4a, 1])), null);
  });

  test("ADPCM: 100 ms in 806 bytes, close to the original, each frame on its own", () => {
    const pcm = sine(FRAME_SAMPLES, 12000);
    const enc = encodeAudio(7, pcm);
    assert.equal(enc.length, 6 + FRAME_SAMPLES / 2);
    const dec = decodeAudio(enc)!;
    assert.equal(dec.seq, 7);
    assert.equal(dec.pcm.length, FRAME_SAMPLES);
    let err = 0,
      sig = 0;
    for (let i = 0; i < pcm.length; i++) (err += (pcm[i] - dec.pcm[i]) ** 2), (sig += pcm[i] ** 2);
    assert.ok(10 * Math.log10(sig / err) > 20, `SNR ${10 * Math.log10(sig / err)}`);
    assert.equal(peak(decodeAudio(encodeAudio(0, new Int16Array(FRAME_SAMPLES)))!.pcm), 0);
    // A header alone is 100 ms of silence.
    const quiet = decodeAudio(Buffer.from([5, 0, 0, 0, 0, 0]))!;
    assert.equal(quiet.seq, 5);
    assert.equal(quiet.pcm.length, FRAME_SAMPLES);
    assert.equal(peak(quiet.pcm), 0);
  });

  test("matches the Swift encoder byte for byte (fixed vector)", () => {
    // The same samples and bytes are asserted in ios/JeffTests/WatchTests.swift (CallWireTests).
    const c = coder();
    const enc = encodeAudio(1, Int16Array.from([0, 1000, -1000, 32767, -32768, 5, 5, 0]), c);
    assert.equal(enc.toString("hex"), "010000000000" + "707f2f80");
    // The next frame goes on from there (no restart at the smallest step) and says where it starts.
    const next = encodeAudio(2, Int16Array.from([3000, -3000, 100, -100]), c);
    assert.equal(next.toString("hex"), "020006001d00" + "f792");
    assert.deepEqual(Array.from(decodeAudio(next)!.pcm.slice(0, 1)).length, 1);
  });
});

/** A stand-in for OpenAI's live endpoint: records what it gets, the test drives what it says. */
type Mock = { got: any[]; ws: WebSocket | null; say: (o: object) => void; status: number; closed: number };

let http: Server;
let openai: Server;
let mock: Mock;
let port = 0;
let setup: Partial<CallSetup> = {};

before(async () => {
  openai = createServer((_, res) => res.writeHead(404).end());
  const wss = new WebSocketServer({ noServer: true });
  openai.on("upgrade", (req, socket, head) => {
    if (mock.status !== 101) {
      socket.write(`HTTP/1.1 ${mock.status} No\r\n\r\n`);
      return socket.destroy();
    }
    assert.equal(req.headers.authorization, "Bearer sk-test");
    wss.handleUpgrade(req, socket, head, (ws) => {
      mock.ws = ws;
      ws.on("message", (d) => {
        const e = JSON.parse(d.toString());
        mock.got.push(e);
        if (e.type === "session.close") ws.send(JSON.stringify({ type: "session.closed", reason: "close_requested" }));
      });
      ws.on("close", () => mock.closed++);
    });
  });
  await new Promise<void>((ok) => openai.listen(0, "127.0.0.1", ok));
  const aiPort = (openai.address() as AddressInfo).port;
  http = createServer();
  await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
  port = (http.address() as AddressInfo).port;
  attachWatchVoice(http, port, () => ({
    key: () => "sk-test",
    instructions: () => "Sei Jeff.",
    model: "gpt-live-test",
    url: `ws://127.0.0.1:${aiPort}/`,
    log: () => {},
    ...setup,
  }));
});
after(() => {
  http.close();
  openai.close();
});
beforeEach(() => {
  setup = {};
  mock = { got: [], ws: null, status: 101, closed: 0, say: (o) => mock.ws!.send(JSON.stringify(o)) };
});

const until = async (ok: () => unknown, ms = 2000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 10));
  }
};

/** The iPhone's end: a socket that collects the frames for one call. */
async function phone(call = 42, headers: Record<string, string> = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/voice/watch`, { headers });
  const frames: ReturnType<typeof parse>[] = [];
  let closed = false;
  ws.on("message", (d) => frames.push(parse(d as Buffer)));
  ws.on("close", () => (closed = true));
  await new Promise((ok, no) => (ws.once("open", ok), ws.once("error", no)));
  ws.send(frame(Kind.start, call, "{}"));
  const of = (k: number) => frames.filter((f) => f?.kind === k);
  return { ws, frames, of, call, isClosed: () => closed, send: (k: number, p: Buffer | string = Buffer.alloc(0)) => ws.send(frame(k, call, p)) };
}

describe("reorder", () => {
  test("frames come out in order; a gap waits for its frame, then is skipped", () => {
    const r = new Reorder<number>(3);
    assert.deepEqual(r.push(10, 10), [10]);
    assert.deepEqual(r.push(12, 12), []);
    assert.deepEqual(r.push(11, 11), [11, 12]);
    assert.deepEqual(r.push(11, 11), []); // late: already out
    assert.deepEqual(r.push(14, 14), []);
    assert.deepEqual(r.push(15, 15), []);
    assert.deepEqual(r.push(16, 16), [14, 15, 16]); // 13 never came: skipped once three wait
    assert.deepEqual(r.push(13, 13), []);
    assert.deepEqual(r.push(18, 18), []);
    assert.deepEqual(r.flush(), [18]);
    assert.deepEqual(r.push(19, 19), [19]);
  });
  test("across the 16-bit wrap", () => {
    const r = new Reorder<number>(3);
    assert.deepEqual(r.push(65534, 1), [1]);
    assert.deepEqual(r.push(0, 3), []);
    assert.deepEqual(r.push(65535, 2), [2, 3]);
    assert.deepEqual(r.push(1, 4), [4]);
  });
});

describe("watch call bridge", () => {
  test("the iPhone names the session: the voice hears from the server's list how its Unter-Sessions stand", async () => {
    const at = Date.now() - 60_000;
    const ses = (id: string, title: string, state: string, parent: string | null) => ({ id, title, state, parent, stateAt: at, updatedAt: at });
    let list = [ses("hermes~c", "Chat", "running", null), ses("t3~a", "Navbar", "running", "hermes~c"), ses("t3~b", "Mockup", "running", "hermes~c"), ses("t3~x", "Fremd", "running", null)];
    const over: string[] = [];
    setup = { sessions: () => list, ended: (id) => over.push(id) };
    const p = await phone();
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    await until(() => p.of(Kind.state).some((f) => f!.payload[0] === State.listening));
    const of = (t: string) => mock.got.filter((e) => e.type === t);
    assert.equal(of("session.thinking.append").length, 0, "an app from before names none: as before");
    p.send(Kind.session, JSON.stringify({ id: "hermes~c" }));
    await until(() => of("session.thinking.append").length);
    const k = of("session.thinking.append")[0];
    assert.equal(k.delegation_id, null);
    assert.match(k.content, /Insgesamt 2: 2 laufen/);
    assert.ok(!k.content.includes("Fremd"));
    list = list.map((s) => (s.id === "t3~a" ? { ...s, state: "replied", stateAt: Date.now() } : s));
    await until(() => of("session.commentary.append").length, 8000);
    assert.equal(of("session.commentary.append")[0].content, "„Navbar“ hat geantwortet, geprüft ist das noch nicht.");
    // A refused word does not end the call, however OpenAI names it.
    mock.say({ type: "error", error: { client_event_id: "stand_1", message: "x" } });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(p.isClosed(), false);
    p.send(Kind.hangup);
    await until(() => p.isClosed());
    assert.deepEqual(over, ["hermes~c"], "the session hears once that its call is over");
    const n = mock.got.length;
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(mock.got.length, n);
  });

  test("starts GPT Live at 16 kHz with Jeff's instructions and passes sound both ways", async () => {
    const p = await phone();
    await until(() => mock.got.length);
    const start = mock.got[0];
    assert.equal(start.type, "session.start");
    assert.equal(start.session.model, "gpt-live-test");
    assert.equal(start.session.instructions, "Sei Jeff.");
    assert.deepEqual(start.session.audio.format, { type: "audio/pcm", rate: 16000 });
    assert.equal(start.session.delegation.type, "client");
    assert.equal(p.of(Kind.state)[0]!.payload[0], State.connecting);

    mock.say({ type: "session.started", session: { id: "live_1" } });
    await until(() => p.of(Kind.state).some((f) => f!.payload[0] === State.listening));

    // Out of order from the watch, in order to GPT Live.
    const c = coder();
    const f = [1000, 2000, 3000].map((amp, i) => encodeAudio(i, sine(FRAME_SAMPLES, amp), c));
    for (const i of [0, 2, 1]) p.send(Kind.audio, f[i]);
    await until(() => mock.got.filter((e) => e.type === "session.input_audio.append").length === 3);
    const sent = mock.got.filter((e) => e.type === "session.input_audio.append").map((e) => Buffer.from(e.audio, "base64"));
    assert.equal(sent[0].length, FRAME_SAMPLES * 2);
    const amp = (b: Buffer) => peak(new Int16Array(b.buffer, b.byteOffset, b.length / 2));
    assert.ok(amp(sent[0]) < amp(sent[1]) && amp(sent[1]) < amp(sent[2]), "in order");

    // Silence is not sent to the watch, speech is, in 100 ms ADPCM frames; a half frame waits for the rest.
    mock.say({ type: "session.output_audio.delta", delta: pcmBytes(new Int16Array(FRAME_SAMPLES)).toString("base64") });
    mock.say({ type: "session.output_audio.delta", delta: pcmBytes(sine(FRAME_SAMPLES * 1.5, 9000)).toString("base64") });
    mock.say({ type: "session.output_transcript.delta", delta: " Hallo" });
    await until(() => p.of(Kind.line).length);
    assert.equal(p.of(Kind.voice).length, 1);
    assert.equal(decodeAudio(p.of(Kind.voice)[0]!.payload)!.pcm.length, FRAME_SAMPLES);
    assert.equal(p.of(Kind.line)[0]!.payload.toString(), " Hallo");
    mock.say({ type: "session.output_audio.delta", delta: pcmBytes(sine(FRAME_SAMPLES / 2, 9000)).toString("base64") });
    await until(() => p.of(Kind.voice).length === 2);
    // A pause inside his turn goes out (up to 800 ms), longer silence does not.
    mock.say({ type: "session.output_audio.delta", delta: pcmBytes(new Int16Array(FRAME_SAMPLES * 12)).toString("base64") });
    mock.say({ type: "session.output_transcript.delta", delta: " da" });
    await until(() => p.of(Kind.line).length === 2);
    assert.equal(p.of(Kind.voice).length, 2 + 8);
    assert.ok(p.of(Kind.voice).slice(2).every((f) => f!.payload.length === 6), "pauses go as silence markers");
    p.ws.close();
    await until(() => mock.closed);
  });

  test("a delegation goes to the iPhone with what Alex said; Jeff's answer goes back as commentary", async () => {
    const p = await phone();
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    mock.say({ type: "session.input_transcript.delta", delta: " Was steht" });
    mock.say({ type: "session.input_transcript.delta", delta: " heute an?" });
    mock.say({ type: "session.delegation.created", delegation: { id: "item_1", type: "delegation", target: "client" } });
    await until(() => p.of(Kind.delegate).length);
    assert.deepEqual(JSON.parse(p.of(Kind.delegate)[0]!.payload.toString()), { id: "item_1", text: "Was steht heute an?" });
    assert.equal(p.of(Kind.state).at(-1)!.payload[0], State.thinking);

    p.send(Kind.answer, JSON.stringify({ id: "nope", text: "x" }));
    p.send(Kind.answer, JSON.stringify({ id: "item_1", text: "Zwei Termine." }));
    await until(() => mock.got.some((e) => e.type === "session.commentary.append"));
    const c = mock.got.filter((e) => e.type === "session.commentary.append");
    assert.equal(c.length, 1);
    assert.equal(c[0].delegation_id, "item_1");
    assert.equal(c[0].content, "Zwei Termine.");
    assert.equal(p.of(Kind.state).at(-1)!.payload[0], State.listening);
    p.ws.close();
  });

  test("no answer from the iPhone in time: the voice says Jeff needs longer", async () => {
    setup = { askMs: 50 };
    const p = await phone();
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    mock.say({ type: "session.input_transcript.delta", delta: "Was läuft?" });
    mock.say({ type: "session.delegation.created", delegation: { id: "item_2" } });
    await until(() => mock.got.some((e) => e.type === "session.commentary.append"));
    assert.match(mock.got.find((e) => e.type === "session.commentary.append").content, /länger/);
    p.ws.close();
  });

  test("a pause to think: one delegation frame; an addition is marked; hanging up sends a finished order, never half a sentence", async () => {
    const p = await phone();
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    const frames = () => p.of(Kind.delegate).map((f: any) => JSON.parse(f.payload.toString()));
    mock.say({ type: "session.input_transcript.delta", delta: "Starte eine Session und" });
    mock.say({ type: "session.delegation.created", delegation: { id: "a" } });
    await new Promise((r) => setTimeout(r, 900));
    assert.equal(frames().length, 0);
    mock.say({ type: "session.input_transcript.delta", delta: " prüf die Uhr." });
    mock.say({ type: "session.delegation.created", delegation: { id: "b" } });
    await until(() => frames().length === 1);
    assert.deepEqual(frames()[0], { id: "b", text: "Starte eine Session und prüf die Uhr." });
    mock.say({ type: "session.input_transcript.delta", delta: "aber nur auf Deutsch." });
    mock.say({ type: "session.delegation.created", delegation: { id: "c" } });
    await until(() => frames().length === 2);
    assert.deepEqual(frames()[1], { id: "c", text: "aber nur auf Deutsch.", more: true });
    mock.say({ type: "session.input_transcript.delta", delta: "Und schreib Daniel." });
    mock.say({ type: "session.delegation.created", delegation: { id: "d" } });
    await new Promise((r) => setTimeout(r, 60));
    p.send(Kind.hangup);
    await until(() => frames().length === 3);
    const q = await phone(43);
    await until(() => mock.ws);
    await new Promise((r) => setTimeout(r, 50));
    mock.say({ type: "session.started" });
    mock.say({ type: "session.input_transcript.delta", delta: "Lösch bitte die" });
    mock.say({ type: "session.delegation.created", delegation: { id: "e" } });
    await new Promise((r) => setTimeout(r, 60));
    q.send(Kind.hangup);
    await until(() => q.of(Kind.ended).length);
    assert.equal(q.of(Kind.delegate).length, 0);
  });

  test("mute and unmute reach GPT Live", async () => {
    const p = await phone();
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    p.send(Kind.mute, Buffer.from([1]));
    p.send(Kind.mute, Buffer.from([0]));
    await until(() => mock.got.filter((e) => e.type.startsWith("session.input_audio.")).length === 2);
    assert.deepEqual(
      mock.got.filter((e) => e.type.startsWith("session.input_audio.")).map((e) => e.type),
      ["session.input_audio.mute", "session.input_audio.unmute"],
    );
    p.ws.close();
  });

  test("hang up: GPT Live is closed and nothing keeps running; the link's counts go in the log", async () => {
    const lines: string[] = [];
    setup = { log: (l) => lines.push(l) };
    const p = await phone();
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    await until(() => liveCalls() === 1);
    p.send(Kind.ping, '{"frames":3}');
    p.send(Kind.hangup, '{"frames":40,"dropped":2}');
    await until(() => mock.got.some((e) => e.type === "session.close"));
    await until(() => mock.closed && p.isClosed());
    assert.equal(liveCalls(), 0);
    assert.ok(p.of(Kind.ended).length === 1);
    const end = lines.find((l) => l.includes("ended after"))!;
    assert.match(end, /watch→iphone \{"frames":40,"dropped":2\}/);
    assert.match(end, /iphone→watch \{"frames":3\}/);
    assert.match(end, /\(by Uhr: aufgelegt\)/);
  });

  test("the end log names who ended the call and how much voice went to the watch", async () => {
    const lines: string[] = [];
    setup = { log: (l) => lines.push(l) };
    const p = await phone();
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    mock.say({ type: "session.output_audio.delta", delta: pcmBytes(sine(FRAME_SAMPLES * 2, 8000)).toString("base64") });
    await until(() => p.of(Kind.voice).length === 2);
    p.send(Kind.hangup, JSON.stringify({ by: "watch", why: "abgestürzt?\n<x>", link: { frames: 9, dropped: 0 } }));
    await until(() => lines.some((l) => l.includes("ended after")));
    const end = lines.find((l) => l.includes("ended after"))!;
    assert.match(end, /\(by Uhr: abgestürzt\?x\)|\(by Uhr: abgestürztx\)/);
    assert.match(end, /to the watch 2 voice frames \(2 with sound\)/);
    assert.match(end, /watch→iphone \{"frames":9,"dropped":0\}/);
  });

  test("a cut drops the rest of Jeff's turn and names the seq where his voice is new again", async () => {
    const p = await phone();
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    const loud = () => pcmBytes(sine(FRAME_SAMPLES, 8000)).toString("base64");
    const quiet = () => pcmBytes(new Int16Array(FRAME_SAMPLES)).toString("base64");
    for (let i = 0; i < 3; i++) mock.say({ type: "session.output_audio.delta", delta: loud() });
    await until(() => p.of(Kind.voice).length === 3);
    p.send(Kind.cut);
    await until(() => p.of(Kind.cutAt).length === 1);
    assert.equal(p.of(Kind.cutAt)[0]!.payload.readUInt16LE(0), 3);
    // The rest of the turn (sound, a short pause, words) does not go out.
    for (let i = 0; i < 4; i++) mock.say({ type: "session.output_audio.delta", delta: i === 2 ? quiet() : loud() });
    mock.say({ type: "session.output_transcript.delta", delta: "und weiter" });
    // His turn ends (silence beyond the hangover), the next one is heard again, from seq 3 on.
    for (let i = 0; i < 9; i++) mock.say({ type: "session.output_audio.delta", delta: quiet() });
    mock.say({ type: "session.output_audio.delta", delta: loud() });
    mock.say({ type: "session.output_transcript.delta", delta: "Neu" });
    await until(() => p.of(Kind.voice).length === 4);
    assert.equal(decodeAudio(p.of(Kind.voice)[3]!.payload)!.seq, 3);
    await until(() => p.of(Kind.line).length >= 1);
    assert.deepEqual(p.of(Kind.line).map((f) => f!.payload.toString()), ["Neu"]);
    p.ws.close();
  });

  test("the iPhone hangs up for a watch that went away: the log says so", async () => {
    const lines: string[] = [];
    setup = { log: (l) => lines.push(l) };
    const p = await phone();
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    p.send(Kind.hangup, JSON.stringify({ by: "iphone", why: "Uhr weg" }));
    await until(() => lines.some((l) => l.includes("ended after")));
    assert.match(lines.find((l) => l.includes("ended after"))!, /\(by iPhone: Uhr weg\)/);
  });

  test("the iPhone goes away without a word: the call ends", async () => {
    const lines: string[] = [];
    setup = { log: (l) => lines.push(l) };
    const p = await phone();
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    p.ws.terminate();
    await until(() => mock.got.some((e) => e.type === "session.close"));
    await until(() => liveCalls() === 0);
    assert.match(lines.find((l) => l.includes("ended after"))!, /\(by iPhone-Socket (zu|Fehler)\)/);
  });

  test("no frame from the watch (not even a ping) for the idle time: ended", async () => {
    setup = { idleMs: 150 };
    const p = await phone();
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    await until(() => p.isClosed(), 3000);
    assert.match(p.of(Kind.ended)[0]!.payload.toString(), /nicht mehr verbunden/);
    assert.ok(mock.got.some((e) => e.type === "session.close"));
  });

  test("pings keep a quiet call open; the hard limit ends it anyway", async () => {
    setup = { idleMs: 200, maxMs: 600 };
    const p = await phone();
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    const ping = setInterval(() => p.send(Kind.ping), 50);
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(p.isClosed(), false);
    await until(() => p.isClosed(), 2000);
    clearInterval(ping);
    assert.match(p.of(Kind.ended)[0]!.payload.toString(), /Minuten beendet/);
    assert.equal(liveCalls(), 0);
  });

  test("a new call ends the one before (one at a time)", async () => {
    const a = await phone(1);
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    const first = mock.ws!;
    const b = await phone(2);
    await until(() => a.isClosed());
    assert.match(a.of(Kind.ended)[0]!.payload.toString(), /neues Gespräch/);
    await until(() => first.readyState === WebSocket.CLOSED);
    assert.equal(b.isClosed(), false);
    b.ws.close();
  });

  test("frames of another call are ignored", async () => {
    const p = await phone(5);
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    p.ws.send(frame(Kind.hangup, 6));
    p.ws.send(frame(Kind.audio, 5, encodeAudio(0, sine(FRAME_SAMPLES, 100))));
    await until(() => mock.got.some((e) => e.type === "session.input_audio.append"));
    assert.equal(liveCalls(), 1);
    p.ws.close();
  });

  test("OpenAI refuses the key: the watch hears why, the call is over", async () => {
    mock.status = 401;
    const p = await phone();
    await until(() => p.of(Kind.failed).length);
    assert.match(p.of(Kind.failed)[0]!.payload.toString(), /Schlüssel/);
    await until(() => p.isClosed());
    assert.equal(liveCalls(), 0);
  });

  test("an error from GPT Live ends the call with its message", async () => {
    const p = await phone();
    await until(() => mock.ws);
    mock.say({ type: "session.started" });
    mock.say({ type: "error", error: { message: "Kaputt", code: "server_error" } });
    await until(() => p.of(Kind.failed).length);
    assert.equal(p.of(Kind.failed)[0]!.payload.toString(), "GPT Live: Kaputt");
    await until(() => liveCalls() === 0);
  });

  test("browsers (with an Origin) and a socket without start are refused", async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/voice/watch`, { headers: { Origin: "http://evil.example" } });
    const code = await new Promise<number>((ok) => ws.on("unexpected-response", (_q, r) => ok(r.statusCode!)));
    assert.equal(code, 403);
    const w2 = new WebSocket(`ws://127.0.0.1:${port}/api/voice/watch`);
    await new Promise((ok) => w2.once("open", ok));
    w2.send(json(Kind.answer, 1, {}));
    const c = await new Promise<number>((ok) => w2.on("close", (c) => ok(c)));
    assert.equal(c, 1008);
  });
});

describe("watch report", () => {
  test("one log line with plain values, flattened and short; nonsense refused", () => {
    const line = watchReportLine(42, JSON.stringify({ end: "abgestürzt", last: "play\nstart", exception: "x".repeat(400), voice: { got: 30, played: 0 } }))!;
    assert.match(line, /^\[watch-call 42\] watch report \{"end":"abgestürzt","last":"play start","exception":"x{160}","voice":\{"got":30,"played":0\}\}$/);
    assert.equal(watchReportLine(0, "{}"), null);
    assert.equal(watchReportLine("7", "{}"), null);
    assert.equal(watchReportLine(7, "nicht json"), null);
    assert.equal(watchReportLine(7, "[1,2]"), null);
    assert.ok(watchReportLine(7, JSON.stringify({ a: "y".repeat(5000), b: "y".repeat(5000) }))!.length < 2500);
  });
});

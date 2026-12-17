// Notification rules, dedupe and throttle (server/notify), and the APNs token and payload.
import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { itemEvent, sessionEvent, summarize, type NotifyEvent } from "./rules.ts";
import { Notifier } from "./engine.ts";
import { payload, providerToken, deadToken } from "./apns.ts";
import type { SessionRecord } from "../sessions/types.ts";

const NOW = 1_800_000_000_000;
const ses = (p: Partial<SessionRecord>): SessionRecord => ({ id: "hermes~a", harness: "hermes", native: "a", area: "acme", title: "Release", state: "running", stateAt: NOW - 1000, createdAt: 0, updatedAt: NOW - 1000, ...p });
const area = (id: string) => ({ acme: "Acme" })[id];

test("waiting → need, with the Bereich as subtitle and what to do", () => {
  const ev = sessionEvent(ses({ state: "waiting", preview: "Freigabe: git push" }), area, NOW)!;
  assert.equal(ev.kind, "need");
  assert.equal(ev.id, `need:hermes~a:${NOW - 1000}`);
  assert.equal(ev.area, "Acme");
  assert.match(ev.body, /^Freigabe nötig: git push/);
  assert.deepEqual(ev.target, { session: "hermes~a" });
  assert.match(sessionEvent(ses({ state: "waiting", ask: { question: "Welcher Branch?", options: [] } }), area, NOW)!.body, /Beantworte die Frage: Welcher Branch\?/);
});

test("an answer with choices is a question (need), a plain answer is done", () => {
  const ask = { question: "A oder B?", options: [{ label: "A" }, { label: "B" }] };
  assert.equal(sessionEvent(ses({ state: "replied", ask }), area, NOW)!.kind, "need");
  const done = sessionEvent(ses({ state: "replied", preview: "Alles grün." }), area, NOW)!;
  assert.equal(done.kind, "done");
  assert.match(done.body, /Fertig.*Alles grün/);
});

test("an opened answer, a closed or archived session, running and side questions: nothing", () => {
  assert.equal(sessionEvent(ses({ state: "replied", seenAt: NOW }), area, NOW), null);
  assert.equal(sessionEvent(ses({ state: "replied", closedAt: NOW }), area, NOW), null);
  assert.equal(sessionEvent(ses({ state: "waiting", archived: true }), area, NOW), null);
  assert.equal(sessionEvent(ses({ state: "running" }), area, NOW), null);
  assert.equal(sessionEvent(ses({ state: "waiting", side: true, parent: "p" }), area, NOW), null);
  assert.equal(sessionEvent(ses({ state: "replied", heldByWorkers: true }), area, NOW), null);
});

test("failed: fresh and not closed; a worker's failure and answer go to its orchestrator", () => {
  assert.equal(sessionEvent(ses({ state: "failed" }), area, NOW)!.kind, "failed");
  assert.equal(sessionEvent(ses({ state: "failed", stateAt: NOW - 3 * 86_400_000 }), area, NOW), null);
  assert.equal(sessionEvent(ses({ state: "failed", parent: "p" }), area, NOW), null);
  assert.equal(sessionEvent(ses({ state: "replied", parent: "p" }), area, NOW), null);
  // A worker's decision is Alex's; a /branch copy is a session of its own.
  assert.equal(sessionEvent(ses({ state: "waiting", parent: "p" }), area, NOW)!.kind, "need");
  assert.equal(sessionEvent(ses({ state: "replied", parent: "p", branch: true }), area, NOW)!.kind, "done");
});

const ev = (id: string, kind: NotifyEvent["kind"] = "need", session = id): NotifyEvent => ({ id, kind, title: `T ${id}`, area: "Acme", body: "b", target: kind === "item" ? { item: id } : { session }, at: NOW });

function harness(o: Partial<ConstructorParameters<typeof Notifier>[0]> = {}) {
  let now = NOW;
  const timers: { fn: () => void; at: number }[] = [];
  const out: ReturnType<typeof summarize>[] = [];
  const n = new Notifier({
    now: () => now,
    deliver: (x) => out.push(x),
    setTimer: (fn, ms) => {
      const t = { fn, at: now + ms };
      timers.push(t);
      return t;
    },
    clearTimer: (t) => timers.splice(timers.indexOf(t as never), 1),
    ...o,
  });
  const advance = (ms: number) => {
    now += ms;
    for (const t of [...timers].filter((t) => t.at <= now)) (timers.splice(timers.indexOf(t), 1), t.fn());
  };
  return { n, out, advance };
}

test("dedupe: the same event id is told once, also after delivery", () => {
  const { n, out, advance } = harness();
  assert.equal(n.offer(ev("a")), "queued");
  assert.equal(n.offer(ev("a")), "dup");
  advance(3000);
  assert.equal(out.length, 1);
  assert.equal(n.offer(ev("a")), "dup");
  advance(60_000);
  assert.equal(out.length, 1);
});

test("a burst becomes one summary; later events wait for the throttle window", () => {
  const { n, out, advance } = harness();
  n.offer(ev("a"));
  n.offer(ev("b"));
  n.offer(ev("c"));
  advance(2500);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.title, "3 Sessions brauchen dich");
  assert.equal(out[0]!.count, 3);
  assert.deepEqual(out[0]!.target, {});
  n.offer(ev("d"));
  advance(5000);
  assert.equal(out.length, 1, "throttled");
  n.offer(ev("e", "done"));
  advance(30_000);
  assert.equal(out.length, 2);
  assert.match(out[1]!.title, /1 braucht dich · 1 fertig/);
});

test("a single event keeps its own text and target", () => {
  const { n, out, advance } = harness();
  n.offer(ev("a"));
  advance(2500);
  assert.deepEqual(out[0], { id: "a", title: "T a", subtitle: "Acme", body: "b", target: { session: "a" }, kinds: ["need"], count: 1 });
});

test("a newer event of the same session replaces the waiting one", () => {
  const { n, out, advance } = harness();
  n.offer(ev("need:s:1", "need", "s"));
  n.offer(ev("done:s:2", "done", "s"));
  advance(2500);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.id, "done:s:2");
});

test("open in front or moved on: dropped, and not told later either", () => {
  const { n, out, advance } = harness({ isOpen: (e) => e.target.session === "a", stillValid: (e) => e.id !== "b" });
  n.offer(ev("a"));
  n.offer(ev("b"));
  n.offer(ev("c"));
  advance(2500);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.id, "c");
  assert.equal(n.offer(ev("a")), "dup");
});

test("remember: what is there at start is not news", () => {
  const { n, out, advance } = harness();
  n.remember(["a"]);
  assert.equal(n.offer(ev("a")), "dup");
  advance(5000);
  assert.equal(out.length, 0);
});

test("items: summary text and target", () => {
  const it = itemEvent({ id: "mail:b:1", title: "Rechnung von Anna", area: "acme" }, area, NOW);
  assert.deepEqual(it.target, { item: "mail:b:1" });
  assert.equal(it.area, "Acme");
  const s = summarize([it, { ...it, id: "item:x", target: { item: "x" } }])!;
  assert.equal(s.title, "2 neue Einträge im Eingang");
  assert.deepEqual(s.target, {});
});

test("two events of one session in a summary open that session", () => {
  const s = summarize([ev("a", "need", "s"), ev("b", "item", "s"), ev("c", "done", "s")].filter((e) => e.target.session))!;
  assert.deepEqual(s.target, { session: "s" });
});

test("APNs: ES256 provider token verifies, payload carries ids, sound and badge", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  const jwt = providerToken(pem, "KEY123", "TEAM", NOW);
  const [h, c, sig] = jwt.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(h, "base64url").toString()), { alg: "ES256", kid: "KEY123" });
  assert.deepEqual(JSON.parse(Buffer.from(c, "base64url").toString()), { iss: "TEAM", iat: NOW / 1000 });
  assert.ok(verify("sha256", Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url")));
  const p = payload({ id: "a", title: "Release", subtitle: "Acme", body: "Freigabe nötig", target: { session: "hermes~a" }, kinds: ["need"], count: 1 }, 3) as any;
  assert.deepEqual(p.aps.alert, { title: "Release", subtitle: "Acme", body: "Freigabe nötig" });
  assert.equal(p.aps.sound, "default");
  assert.equal(p.aps.badge, 3);
  assert.equal(p.sessionId, "hermes~a");
  assert.equal(p.itemId, undefined);
  assert.deepEqual(payload(null, 0), { aps: { badge: 0 } });
  assert.ok(deadToken({ token: "x", status: 410 }));
  assert.ok(!deadToken({ token: "x", status: 429 }));
});

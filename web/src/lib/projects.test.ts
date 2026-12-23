// The project list in an open window after a setting changed (Alex, 23 Dec: "Das Umstellen funktioniert nicht"):
// the server's answer goes straight into what is shown, a load that started before the change never wins, two quick
// changes end on the second, and a reconnect of the live stream loads everything again. Fake server and live stream.
import { test } from "node:test";
import assert from "node:assert/strict";

const si = setInterval;
(globalThis as any).setInterval = (f: () => void, ms: number) => si(f, ms).unref(); // live.ts' watchdogs must not keep the test alive

let stream: { onmessage: ((m: { data: string }) => void) | null; onopen: (() => void) | null } | null = null;
(globalThis as any).EventSource = class {
  static CLOSED = 2;
  readyState = 1;
  onmessage = null;
  onopen = null;
  onerror = null;
  constructor() {
    stream = this as never;
  }
  close() {}
};
const live = (e: object) => stream!.onmessage!({ data: JSON.stringify(e) });

// The server: one project whose coordinator flag Alex switches; a list read sees the value at the moment it is read
// and its answer can be held back.
let coordinator = false;
const held: (() => void)[] = [];
let hold = false;
const project = () => ({ id: "website", area: "muster", name: "Website", path: "mosesgdev/projekte/muster/website", aliases: [], people: [], updated: 1, closed: null, coordinator });
const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
let saves: Promise<void> = Promise.resolve();
(globalThis as any).fetch = async (url: string, init?: { body?: string }) => {
  if (url.startsWith("/api/projects/settings")) {
    const o = JSON.parse(init!.body!);
    // One writer at a time, like editInOps' queue; the change is published before the answer (setSettings).
    const mine = saves.then(async () => {
      await new Promise((r) => setTimeout(r, 20));
      coordinator = o.coordinator;
      live({ t: "projects.changed", area: "muster" });
    });
    saves = mine;
    await mine;
    return answer(project());
  }
  if (url.startsWith("/api/projects?")) {
    const body = { projects: [project()], vault: "muster", vaultWant: "" };
    if (hold) await new Promise<void>((r) => held.push(r));
    return answer(body);
  }
  return { ok: false, status: 404, json: async () => ({}) };
};

const { projectsNow, saveProjectSettings, onProjects } = await import("./projects.ts");
const shown = () => projectsNow("muster")?.projects[0]?.coordinator;
const arrived = () => new Promise<void>((r) => { const off = onProjects(() => (off(), r())); });
const tick = () => new Promise((r) => setTimeout(r, 30));

test("first load", async () => {
  assert.equal(projectsNow("muster"), null);
  await arrived();
  assert.equal(shown(), false);
});

test("after the answer the new value shows at once, and a load begun before the change cannot bring the old one back", async () => {
  hold = true;
  live({ t: "projects.changed", area: "muster" }); // something else changed: a load starts and reads "off"
  projectsNow("muster");
  await tick();
  assert.equal(held.length, 1);
  await saveProjectSettings("muster", "website", { coordinator: true });
  assert.equal(shown(), true, "the answer is shown, not the old list");
  held.shift()!(); // the old read (coordinator off) arrives late
  await tick();
  assert.equal(shown(), true, "the late old read is dropped");
  hold = false;
  held.splice(0).forEach((r) => r());
  await tick();
  assert.equal(shown(), true);
});

test("two quick changes end on the second", async () => {
  await Promise.all([saveProjectSettings("muster", "website", { coordinator: false }), saveProjectSettings("muster", "website", { coordinator: true })]);
  await tick();
  assert.equal(shown(), true);
  assert.equal(coordinator, true);
});

test("changed while the live stream was cut (no event): the reconnect loads it again", async () => {
  coordinator = false; // another device switched it off; this window heard nothing
  assert.equal(shown(), true);
  live({ t: "hello" }); // reconnected
  assert.equal(shown(), true, "the last list stays while the new one loads (nothing blinks away)");
  projectsNow("muster"); // what a component does on the bump
  await tick();
  assert.equal(shown(), false);
});

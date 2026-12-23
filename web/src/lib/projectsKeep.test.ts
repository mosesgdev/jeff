// A page loaded fresh knows the projects from the last visit at once (Alex, 23 Dec: on loading, the plain column
// stood for seconds before the coordinator's): the list is kept on the device and shown until the new one arrives.
import { test } from "node:test";
import assert from "node:assert/strict";

const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
const si = setInterval;
(globalThis as any).setInterval = (f: () => void, ms: number) => si(f, ms).unref();
(globalThis as any).EventSource = class {
  static CLOSED = 2;
  close() {}
};
store.set("jeff.projects.muster", JSON.stringify({ projects: [{ id: "shop", area: "muster", name: "Shop", path: "x", aliases: [], people: [], updated: 1, closed: null, coordinator: true }], vault: "muster", vaultWant: "" }));
let answer: (v: unknown) => void = () => {};
(globalThis as any).fetch = () => new Promise((r) => (answer = r));

const { projectsNow, onProjects } = await import("./projects.ts");

test("before the server answers: the kept list; after it: the new one, kept again", async () => {
  assert.equal(projectsNow("muster")?.projects[0].coordinator, true);
  const arrived = new Promise<void>((r) => onProjects(r));
  answer({ ok: true, status: 200, json: async () => ({ projects: [{ id: "shop", area: "muster", name: "Shop", path: "x", aliases: [], people: [], updated: 2, closed: null, coordinator: false }], vault: "muster", vaultWant: "" }) });
  await arrived;
  assert.equal(projectsNow("muster")?.projects[0].coordinator, false);
  assert.equal(JSON.parse(store.get("jeff.projects.muster")!).projects[0].coordinator, false);
});

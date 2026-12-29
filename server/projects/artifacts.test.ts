// A project's artifacts (Alex, 23 Dec): from the answers of every session of the project that is not archived (the
// coordinator and its Unter-Sessions included), each once, newest first, with its session; a session is read again
// only after it changed. Fake harness, made-up links.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(), "jeff-art-"));
writeFileSync(join(root, "jeff.json"), JSON.stringify({ user: { name: "Alex" }, agent: { name: "Jeff" }, hermes: { baseUrl: "http://127.0.0.1:1", apiKeyEnv: "X" }, areas: [{ id: "muster", label: "Muster" }] }));
process.env.JEFF_VAULTS = join(root, "vaults");
process.env.JEFF_CONFIG = join(root, "jeff.json");
process.env.JEFF_DATA = join(root, "data");

const { artifactsIn, projectArtifacts, sessionArtifacts, _reads } = await import("./artifacts.ts");
const { _testSeed, archiveSession } = await import("../sessions/index.ts");

const A = (id: string) => `https://claude.ai/artifact/${id}`;
const said: Record<string, { role: string; text: string }[]> = {
  koord: [{ role: "user", text: `Bitte ${A("useruser1")}` }, { role: "assistant", text: `Plan steht:\n::artifact{url="${A("planplan1")}" title="Plan" kind="document" updated="2026-12-20T10:00:00Z"}` }],
  kind: [{ role: "assistant", text: `Fertig.\n\n${A("berichtx1")}` }, { role: "assistant", text: `::artifact{url="${A("berichtx1")}" title="Bericht"}\n\n[Plan](${A("planplan1")})` }],
  enkel: [{ role: "assistant", text: `<${A("enkelenkel")}>` }],
  andere: [{ role: "assistant", text: A("fremdfremd") }],
  alt: [{ role: "assistant", text: A("archiviert") }],
  t3: [{ role: "assistant", text: `Siehe ${A("imtextnicht")} und\n${A("t3t3t3t3")}` }],
  kaputt: [],
};
let slow = "";
const fake = {
  id: "hermes",
  online: () => true,
  start: async () => ({ native: "x" }),
  send: async () => {},
  stop: async () => {},
  messages: async (native: string) => {
    if (native === slow) await new Promise((r) => setTimeout(r, 5000));
    if (native === "kaputt") throw new Error("nicht erreichbar");
    return said[native] ?? [];
  },
};
const now = Date.now();
const seed = (id: string, more: Record<string, unknown>) => _testSeed(fake as any, { id: `hermes~${id}`, harness: "hermes", native: id, area: "muster", title: `Session ${id}`, state: "replied", stateAt: now - 1000 * Object.keys(said).indexOf(id), createdAt: now - 99_000, updatedAt: now - 99_000, ...more } as any);
seed("koord", { coordinator: "shop", project: "shop", title: "Koordinator Shop" });
seed("kind", { parent: "hermes~koord", project: "shop", stateAt: now });
seed("enkel", { parent: "hermes~kind" }); // no project of its own: below one of the project's sessions
seed("andere", { project: "anderes" });
seed("alt", { project: "shop", archived: true });
seed("t3", { project: "shop", stateAt: now - 50_000 });
seed("kaputt", { project: "shop" });

test("artifactsIn: ::artifact lines and link-only lines, once each, a later ::artifact gives the title", () => {
  const f = artifactsIn(said.kind.map((m) => m.text));
  assert.deepEqual(f.map((x) => [x.id, x.title]), [["berichtx1", "Bericht"], ["planplan1", "Plan"]]);
  assert.deepEqual(artifactsIn(said.t3.map((m) => m.text)).map((x) => x.id), ["t3t3t3t3"], "a link inside a sentence is not a card");
});

test("the project's artifacts: coordinator, Unter-Sessions and other sessions; not archived ones, not other projects; newest first", async () => {
  const list = await projectArtifacts("muster", "shop");
  // the plan came up last in the newest session (again, as a link): it counts from there
  assert.deepEqual(list.map((a) => a.id), ["planplan1", "berichtx1", "enkelenkel", "t3t3t3t3"]);
  const plan = list.find((a) => a.id === "planplan1")!;
  assert.equal(plan.title, "Plan");
  assert.equal(plan.kind, "document");
  assert.equal(list.find((a) => a.id === "berichtx1")!.sessionTitle, "Session kind");
  assert.ok(!list.some((a) => ["fremdfremd", "archiviert", "useruser1"].includes(a.id)));
});

test("one session's own artifacts: not its Unter-Sessions', also without project and Bereich, none is an empty list", async () => {
  assert.deepEqual((await sessionArtifacts("hermes~koord")).map((a) => a.id), ["planplan1"]);
  said.lose = [{ role: "assistant", text: A("losalt111") }, { role: "assistant", text: A("losneu222") }];
  seed("lose", { area: null });
  assert.deepEqual((await sessionArtifacts("hermes~lose")).map((a) => a.id), ["losneu222", "losalt111"], "newest first");
  said.leer = [{ role: "assistant", text: "Nichts veröffentlicht." }];
  seed("leer", { project: "anderes" });
  assert.deepEqual(await sessionArtifacts("hermes~leer"), []);
  assert.deepEqual(await sessionArtifacts("hermes~gibtsnicht"), []);
});

test("opened again: nothing is read again; a changed session only that one", async () => {
  const before = _reads();
  await projectArtifacts("muster", "shop");
  assert.equal(_reads() - before, 1, "only the one that could not be read before tries again");
  said.t3.push({ role: "assistant", text: A("neuneuneu") });
  seed("t3", { project: "shop", stateAt: now + 5000 });
  const list = await projectArtifacts("muster", "shop");
  assert.equal(_reads() - before, 3);
  assert.equal(list[0].id, "neuneuneu");
});

test("a slow harness does not hold the answer past the limit; what was found before stays", async () => {
  slow = "kind";
  seed("kind", { parent: "hermes~koord", project: "shop", stateAt: now + 9000 });
  const t = Date.now();
  const list = await projectArtifacts("muster", "shop", { timeout: 300 });
  assert.ok(Date.now() - t < 2000);
  assert.ok(list.some((a) => a.id === "berichtx1"), "kept from the last read");
  slow = "";
});

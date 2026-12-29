// One-time mark for calls from before `call` was stored (Alex, 29 Dec): only sessions that are provably calls. Proof is
// the app's own line about the open page, which only the phone writes into a call's first message (web/src/lib/place.ts,
// since 28 Dec), or the link to the session a call was started from (voiceFrom). A count of spoken messages is no
// proof: dictation counts too. Runs on mini1, beside the Jeff server. Nothing is sorted into a Bereich.
//
//   node scripts/backfill-calls.ts           dry run: reads only, prints the count, every find, and the unclear ones
//   node scripts/backfill-calls.ts --apply   marks them through the running server (needs Alex' yes); twice is harmless
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { config, DATA } from "../server/core/config.ts";
import { DEFAULT_PROFILE, hermesPython } from "../server/hermes/runtime.ts";
import { callProof } from "../server/sessions/callProof.ts";
import type { SessionRecord } from "../server/sessions/types.ts";

const all = Object.values((JSON.parse(readFileSync(join(DATA, "sessions.json"), "utf8")) as { sessions: Record<string, SessionRecord> }).sessions).filter((s) => s.harness === "hermes" && !s.call);
const first: Record<string, string> = {};
for (const profile of new Set(all.map((s) => s.profile || DEFAULT_PROFILE))) {
  const f = join(tmpdir(), `jeff-calls-${process.pid}-${profile}.json`);
  writeFileSync(f, JSON.stringify(all.filter((s) => (s.profile || DEFAULT_PROFILE) === profile).map((s) => s.native)));
  const r = await hermesPython("titles.py", ["read", f], profile, 120_000);
  if (r.error) throw new Error(`Hermes ${profile}: ${r.error}`);
  for (const [k, v] of Object.entries((r.sessions ?? {}) as Record<string, { first: string }>)) first[`${profile}/${k}`] = v.first;
}
const line = (s: SessionRecord, why: string) => `- ${new Date(s.createdAt).toLocaleString("de-AT", { timeZone: "Europe/Vienna" })} · ${s.area ?? "ohne Bereich"}/${s.project ?? "-"} · ${s.title} · ${why}`;
const found = all.map((s) => ({ s, why: callProof(s, first[`${s.profile || DEFAULT_PROFILE}/${s.native}`] ?? "") })).filter((x) => x.why).sort((a, b) => a.s.createdAt - b.s.createdAt);
const open = all.filter((s) => s.voice && !found.some((x) => x.s === s));
console.log(`${all.length} Hermes-Sessions ohne Anruf-Zeichen, ${found.length} davon sicher ein Anruf:`);
for (const { s, why } of found) console.log(line(s, why!));
console.log(`\nMit gesprochenen Nachrichten, aber nicht belegbar (bleiben, wie sie sind): ${open.length}`);
for (const s of open) console.log(line(s, `${s.voice} gesprochen`));
if (process.argv.includes("--apply")) {
  const r = await fetch(`http://127.0.0.1:${config().server?.port ?? 4410}/api/sessions/calls/backfill`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: found.map((x) => x.s.id) }) });
  if (!r.ok) throw new Error(`Jeff-Server: HTTP ${r.status}`);
  console.log("\nMarkiert:", JSON.stringify(await r.json()));
} else console.log("\nTrockenlauf: nichts geändert.");
process.exit(0);

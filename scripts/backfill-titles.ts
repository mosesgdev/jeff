// One-time title backfill: sessions whose title is only a placeholder (the prompt's first words, T3's
// 70-character snippet, a generic T3 title) get a short title from Hermes' title model. Real titles (Fokus
// dialog, jeff_start_session, a rename) stay. Runs on mini1, beside the Jeff server.
//
//   node scripts/backfill-titles.ts                 dry run: reads only, writes the plan (old -> new)
//   node scripts/backfill-titles.ts --apply [plan]  writes the plan: Hermes through its SessionDB
//                                                   (server/hermes/titles.py), Jeff through the running server
//
// Both writes check that the old title is still there and skip what is already done: a second run, or a
// session Alex renamed in the meantime, changes nothing. Nothing is applied without --apply.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { config, DATA } from "../server/core/config.ts";
import { DEFAULT_PROFILE, hermesPython } from "../server/hermes/runtime.ts";
import { isPlaceholder, modelTitle, rankOf } from "../server/sessions/titles.ts";
import type { SessionRecord } from "../server/sessions/types.ts";

type Item = { id: string; harness: string; old: string; title: string; hermes?: { profile: string; native: string; old: string } | null; why: string; first: string };

const args = process.argv.slice(2);
const PLAN = args.find((a) => a.endsWith(".json")) ?? join(DATA, "title-backfill-plan.json");

/** What Alex typed first: the words, without the attachment lines Jeff and Hermes add. */
const words = (t: string) =>
  t
    .split("\n")
    .filter((l) => !/^\s*(@image:|@file:|@folder:)/.test(l))
    .join("\n")
    .replace(/\n+--- (?:Context Warnings|Attached Context) ---\n[\s\S]*/, "")
    .trim();

async function pool<T, R>(xs: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < xs.length) { const k = i++; out[k] = await fn(xs[k]); } }));
  return out;
}

async function hermesRead(profile: string, ids: string[]): Promise<Record<string, { title: string | null; source: string | null; first: string }>> {
  const f = join(tmpdir(), `jeff-titles-${process.pid}-${profile}.json`);
  writeFileSync(f, JSON.stringify(ids));
  const r = await hermesPython("titles.py", ["read", f], profile, 120_000);
  if (r.error) throw new Error(r.error);
  return r.sessions ?? {};
}

async function t3First(harness: string, native: string): Promise<string> {
  const host = config().sessions?.t3?.find((h) => `t3-${h.id}` === harness);
  if (!host) return "";
  // Relative token files are relative to the Jeff checkout (DATA's parent), like the server reads them.
  const file = isAbsolute(host.tokenFile) ? host.tokenFile : join(dirname(DATA), host.tokenFile);
  const r = await fetch(`${host.url.replace(/\/$/, "")}/digest?id=${encodeURIComponent(native)}`, { headers: { Authorization: `Bearer ${readFileSync(file, "utf8").trim()}` }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!r?.ok) return "";
  const d: any = await r.json().catch(() => ({}));
  return String(d.first ?? "");
}

async function dryRun() {
  const sessions = Object.values((JSON.parse(readFileSync(join(DATA, "sessions.json"), "utf8")) as { sessions: Record<string, SessionRecord> }).sessions);
  // Only titles nobody chose: a model's or Alex's title (titleSource llm/user) is never looked at.
  const open = sessions.filter((s) => rankOf(s.titleSource) === 0);
  const hermes = open.filter((s) => s.harness === "hermes");
  const byProfile = new Map<string, SessionRecord[]>();
  for (const s of hermes) byProfile.set(s.profile || DEFAULT_PROFILE, [...(byProfile.get(s.profile || DEFAULT_PROFILE) ?? []), s]);
  const stored: Record<string, { title: string | null; source: string | null; first: string }> = {};
  for (const [profile, list] of byProfile) {
    const got = await hermesRead(profile, list.map((s) => s.native)).catch((e) => (console.warn(`hermes ${profile}: ${e.message}`), {}));
    for (const [k, v] of Object.entries(got)) stored[`${profile}/${k}`] = v;
  }
  const items: Item[] = [];
  const kept: { id: string; title: string; why: string }[] = [];
  const t3 = open.filter((s) => s.harness.startsWith("t3-"));
  const t3First_ = await pool(t3, 4, (s) => t3First(s.harness, s.native));
  for (const s of hermes) {
    const profile = s.profile || DEFAULT_PROFILE;
    const h = stored[`${profile}/${s.native}`];
    if (!h) { kept.push({ id: s.id, title: s.title, why: "nicht in Hermes" }); continue; }
    const first = words(h.first);
    if (!first) { kept.push({ id: s.id, title: s.title, why: "keine erste Nachricht" }); continue; }
    if (!isPlaceholder(s.title, first)) { kept.push({ id: s.id, title: s.title, why: "eigener Titel" }); continue; }
    // Hermes already named it (a session Jeff sent no title for): Jeff takes that one, no model call.
    const named = h.source === "llm" && h.title ? h.title : "";
    const hermesFix = h.title && h.source !== "llm" && isPlaceholder(h.title, first) ? { profile, native: s.native, old: h.title } : null;
    items.push({ id: s.id, harness: s.harness, old: s.title, title: named, hermes: hermesFix, why: named ? "Titel aus Hermes" : "Prompt-Anfang", first });
  }
  t3.forEach((s, i) => {
    const first = words(t3First_[i]);
    if (!first) return kept.push({ id: s.id, title: s.title, why: "T3 nicht erreichbar oder leer" });
    if (!isPlaceholder(s.title, first)) return kept.push({ id: s.id, title: s.title, why: "eigener Titel" });
    items.push({ id: s.id, harness: s.harness, old: s.title, title: "", hermes: null, why: "Prompt-Anfang/generisch", first });
  });
  await pool(items.filter((x) => !x.title), 3, async (x) => void (x.title = (await modelTitle(x.first)) ?? ""));
  const plan = items.filter((x) => x.title && x.title !== x.old);
  writeFileSync(PLAN, JSON.stringify(plan.map(({ first, ...x }) => x), null, 2));
  const cell = (t: string) => t.replace(/\|/g, "\\|").replace(/\s+/g, " ");
  console.log(`| Session | alt | neu |\n|---|---|---|`);
  for (const x of plan) console.log(`| ${x.harness} | ${cell(x.old)} | ${cell(x.title)}${x.hermes ? "" : x.harness === "hermes" ? " (Hermes hat schon einen Modell-Titel)" : ""} |`);
  const failed = items.filter((x) => !x.title).length;
  console.log(`\n${plan.length} umbenennen · ${kept.length} bleiben (${[...new Set(kept.map((k) => k.why))].map((w) => `${kept.filter((k) => k.why === w).length} ${w}`).join(", ")})${failed ? ` · ${failed} ohne Modell-Titel (bleiben)` : ""} · Plan: ${PLAN}`);
}

async function apply() {
  if (!existsSync(PLAN)) throw new Error(`kein Plan unter ${PLAN}: erst ohne --apply laufen lassen`);
  const plan = JSON.parse(readFileSync(PLAN, "utf8")) as Omit<Item, "first">[];
  const byProfile = new Map<string, { id: string; old: string; title: string }[]>();
  for (const x of plan) if (x.hermes) byProfile.set(x.hermes.profile, [...(byProfile.get(x.hermes.profile) ?? []), { id: x.hermes.native, old: x.hermes.old, title: x.title }]);
  for (const [profile, list] of byProfile) {
    const f = join(tmpdir(), `jeff-titles-apply-${process.pid}-${profile}.json`);
    writeFileSync(f, JSON.stringify(list));
    const r = await hermesPython("titles.py", ["apply", f], profile, 120_000);
    console.log(`Hermes ${profile}:`, JSON.stringify(r.results ?? r));
  }
  const port = config().server?.port ?? 4410;
  const r = await fetch(`http://127.0.0.1:${port}/api/sessions/titles/backfill`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan: plan.map(({ id, old, title }) => ({ id, old, title })) }) });
  if (!r.ok) throw new Error(`Jeff-Server: HTTP ${r.status} (läuft die neue Version?)`);
  console.log("Jeff:", JSON.stringify((await r.json()).results));
}

await (args.includes("--apply") ? apply() : dryRun());
process.exit(0);

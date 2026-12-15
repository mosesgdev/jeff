// Slash commands for Hermes sessions, shared by the page (its own gateway line, lib/hermes.ts) and the server
// (sends from the phone and new sessions, server/sessions/hermes.ts). Pure: the caller hands in its rpc.
//
// The same route Hermes Desktop takes (apps/desktop/.../use-prompt-actions/slash.ts): `slash.exec` first; a
// command that is a skill, a bundle or starts a turn answers a `command.dispatch` directive (or 4018, then
// `command.dispatch` itself). A few commands have their own RPC in Desktop and are refused by the slash worker
// (`unsupported_command`): /compress (/compact), /model and /stop. Jeff runs those like Desktop does.

export type Rpc = (method: string, params: Record<string, unknown>, timeoutMs?: number) => Promise<any>;

/** What a command came to: a calm line in the transcript (`note`), a turn to start (`send`: the model gets
 *  `message`, the transcript shows `display`), or text for the composer (`prefill`). `bad` notes are refusals
 *  and failures; nothing went to the model. */
export type SlashResult =
  | { kind: "note"; text: string; bad?: boolean; refresh?: boolean }
  | { kind: "send"; message: string; display: string; notice?: string }
  | { kind: "prefill"; message: string; notice?: string };

/** One menu row: `name` without the slash. */
export type SlashCommand = { name: string; desc: string; skill?: boolean; usage?: number };

/** `/name …` at the very start, the name without a second slash: `/usr/local` and `run /x` are prose. */
export const isSlash = (text: string) => /^\/[^\s/]+(?:\s|$)/.test(text);

/** `/name arg…` → lower-case name and the argument (interior kept as typed). */
export function parseSlash(text: string): { name: string; arg: string } {
  const m = /^(\S+)([\s\S]*)$/.exec(text.replace(/^\/+/, ""));
  return m ? { name: m[1].toLowerCase(), arg: m[2].trim() } : { name: "", arg: "" };
}

// Hermes' display commands Jeff has no place for (Desktop keeps them for its own UI: new chat, pickers,
// pets, wake word …) or that only make sense in a terminal or a messenger. They stay out of the menu.
const HIDDEN_SURFACES = new Set(["terminal", "messaging", "composer-voice", "settings"]);
const NOT_IN_JEFF = new Set(
  "new reset clear branch fork resume handoff palette pet hatch skin wake memory-graph journey learning browser timestamps ts export import rollback undo retry queue q btw bg help commands history save title".split(" "),
);

/** commands.catalog → the menu: Hermes' commands (registry, quick, plugin) first, then skills by use. */
export function menuFromCatalog(raw: any): SlashCommand[] {
  const meta: Record<string, any> = raw?.commands ?? {};
  const skills: Record<string, any> = raw?.skills ?? {};
  const seen = new Set<string>();
  const cmds: SlashCommand[] = [];
  const sk: SlashCommand[] = [];
  // The categories give the order of Hermes' own commands; the skills are only in `pairs`.
  const pairs: [string, string][] = [...(Array.isArray(raw?.categories) ? raw.categories.flatMap((c: any) => c?.pairs ?? []) : []), ...(Array.isArray(raw?.pairs) ? raw.pairs : [])];
  for (const [key, desc] of pairs) {
    if (typeof key !== "string" || !key.startsWith("/")) continue;
    const name = key.slice(1).toLowerCase();
    if (seen.has(name)) continue;
    seen.add(name);
    const m = meta[key];
    // /model is "hidden" in Desktop only because its picker sits in the status bar; Jeff runs it as a command.
    if (m && HIDDEN_SURFACES.has(String(m.desktop))) continue;
    if (m?.desktop === "hidden" && name !== "model") continue;
    if (NOT_IN_JEFF.has(name)) continue;
    const s = skills[key];
    const row: SlashCommand = { name, desc: plainDesc(String(desc ?? "")), ...(s ? { skill: true, usage: Number(s.usage) || 0 } : {}) };
    (s ? sk : cmds).push(row);
  }
  sk.sort((a, b) => (b.usage ?? 0) - (a.usage ?? 0) || a.name.localeCompare(b.name));
  return [...cmds, ...sk];
}

/** Hermes' descriptions end in "(usage: /x …)"; the menu shows the sentence, the usage stays in Hermes' help. */
const plainDesc = (d: string) => d.replace(/\s*\(usage:[\s\S]*\)\s*$/, "").replace(/\s+/g, " ").trim();

/** Rows for what is typed after `/`: name prefix first, then a word in the name, then the description. At
 *  most `limit`. Empty query = the list as given. */
export function filterCommands(list: SlashCommand[], query: string, limit = 50): SlashCommand[] {
  const q = query.toLowerCase().trim();
  if (!q) return list.slice(0, limit);
  const rank = (c: SlashCommand) => (c.name.startsWith(q) ? 0 : c.name.split(/[-_]/).some((w) => w.startsWith(q)) ? 1 : c.name.includes(q) ? 2 : c.desc.toLowerCase().includes(q) ? 3 : 9);
  return list
    .map((c, i) => ({ c, i, r: rank(c) }))
    .filter((x) => x.r < 9)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.c);
}

/** The query while the menu is open: the composer holds `/word` (no space yet, no line break). */
export const menuQuery = (value: string): string | null => (/^\/[^\s/]*$/.test(value) ? value.slice(1) : null);

/** Hermes' gateway errors come as "message (reason)" or just the reason. */
const reasonOf = (e: unknown) => String((e as Error)?.message ?? e);
const unsupported = (e: unknown) => /unsupported_command|not a quick\/plugin\/(bundle\/)?skill command|unknown command/i.test(reasonOf(e));

/** Directive from slash.exec / command.dispatch → result, following an alias once. */
async function directive(rpc: Rpc, rt: string, name: string, arg: string, typed: string, r: any, depth: number): Promise<SlashResult | null> {
  if (!r || typeof r !== "object" || typeof r.type !== "string") return null;
  switch (r.type) {
    case "exec":
    case "plugin":
      return { kind: "note", text: String(r.output ?? "").trim() || `/${name}: keine Ausgabe` };
    case "alias":
      if (typeof r.target !== "string" || depth > 2) return null;
      return run(rpc, rt, `/${r.target.replace(/^\/+/, "")}${arg ? ` ${arg}` : ""}`, depth + 1);
    case "prefill":
      return typeof r.message === "string" ? { kind: "prefill", message: r.message, ...(r.notice ? { notice: String(r.notice) } : {}) } : null;
    case "send":
    case "skill": {
      const message = typeof r.message === "string" ? r.message.trim() : "";
      if (!message) return { kind: "note", text: `/${name}: Hermes hat nichts zum Senden geliefert.`, bad: true };
      return { kind: "send", message, display: typed, ...(r.notice ? { notice: String(r.notice).trim() } : {}) };
    }
  }
  return null;
}

/** Runs `text` (starting with `/`) in the session `rt`. Never throws: a failure is a `bad` note. */
export function runSlash(rpc: Rpc, rt: string, text: string): Promise<SlashResult> {
  return run(rpc, rt, text.trim(), 0).catch((e) => ({ kind: "note" as const, text: `/${parseSlash(text).name}: ${reasonOf(e)}`, bad: true }));
}

async function run(rpc: Rpc, rt: string, typed: string, depth: number): Promise<SlashResult> {
  const { name, arg } = parseSlash(typed);
  if (!name) return { kind: "note", text: "Kein Befehl nach dem /.", bad: true };

  // Desktop's own RPCs for the commands the slash worker refuses.
  if (name === "compress" || name === "compact") return compress(rpc, rt, arg);
  if (name === "model") return model(rpc, rt, arg);
  if (name === "stop") {
    const r = await rpc("session.interrupt", { session_id: rt }, 30_000);
    return { kind: "note", text: r?.status === "interrupted" || r?.interrupted ? "Gestoppt." : "Es lief nichts." };
  }

  let execErr: unknown = null;
  try {
    const r = await rpc("slash.exec", { session_id: rt, command: typed.replace(/^\/+/, "") }, 120_000);
    const d = await directive(rpc, rt, name, arg, typed, r, depth);
    if (d) return d;
    const out = String(r?.output ?? "").trim() || `/${name}: keine Ausgabe`;
    return { kind: "note", text: r?.warning ? `${String(r.warning).trim()}\n${out}` : out };
  } catch (e) {
    execErr = e; // a skill answers 4018 here: command.dispatch has it
  }
  try {
    const d = await directive(rpc, rt, name, arg, typed, await rpc("command.dispatch", { session_id: rt, name, arg }, 120_000), depth);
    if (d) return d;
    return { kind: "note", text: `/${name}: Hermes hat unverständlich geantwortet.`, bad: true };
  } catch (e) {
    if (unsupported(e) && (unsupported(execErr) || !execErr)) return unknown(rpc, rt, name);
    return { kind: "note", text: `/${name} ging nicht: ${reasonOf(unsupported(e) && execErr ? execErr : e)}`, bad: true };
  }
}

/** Unknown to Hermes, or known but only for the terminal or a messenger: say which. */
async function unknown(rpc: Rpc, rt: string, name: string): Promise<SlashResult> {
  const cat = await rpc("commands.catalog", { session_id: rt }, 20_000).catch(() => null);
  const key = `/${name}`;
  const known = !!cat && (key in (cat.canon ?? {}) || key in (cat.skills ?? {}) || name in (cat.plugin_commands ?? {}));
  return { kind: "note", bad: true, text: known ? `/${name} gibt es nur im Hermes-Terminal, nicht in Jeff.` : `Unbekannter Befehl /${name}. Nichts gesendet.` };
}

async function compress(rpc: Rpc, rt: string, focus: string): Promise<SlashResult> {
  // LLM-bound: Hermes waits up to ~630 s on a busy compute host before it answers "pending".
  const r = await rpc("session.compress", { session_id: rt, ...(focus ? { focus_topic: focus } : {}) }, 660_000);
  if (r?.status === "pending") return { kind: "note", text: r.message || "Die Komprimierung läuft noch im Hintergrund." };
  const s = r?.summary;
  if (s?.headline) return { kind: "note", text: [s.headline, s.token_line, s.note].filter(Boolean).join("\n"), bad: r.status === "aborted" || s.aborted === true, refresh: true };
  const host = r?.host_ack?.output?.trim();
  if (host) return { kind: "note", text: host, refresh: true };
  const n = Number(r?.removed ?? 0);
  return { kind: "note", text: n > 0 ? `${n} Nachrichten zusammengefasst.` : "Nichts zu komprimieren.", refresh: n > 0 };
}

async function model(rpc: Rpc, rt: string, arg: string): Promise<SlashResult> {
  if (!arg) {
    const r = await rpc("slash.exec", { session_id: rt, command: "status" }, 60_000).catch(() => null);
    const line = String(r?.output ?? "").split("\n").find((l) => /model/i.test(l));
    const now = line?.replace(/[*`]/g, "").replace(/^\s*Model:\s*/i, "").trim();
    return { kind: "note", text: now ? `Modell: ${now}. Wechseln mit /model <Name>.` : "Wechseln mit /model <Name> [--provider <Anbieter>]." };
  }
  const confirm = /\s--confirm\b/.test(` ${arg}`);
  const words = arg.replace(/\s*--confirm\b/, "").trim();
  // Session only unless Alex says --global, like Desktop's picker for a session.
  const value = /--(global|session)\b/.test(words) ? words : `${words} --session`;
  const r = await rpc("config.set", { session_id: rt, key: "model", value, ...(confirm ? { confirm_expensive_model: true } : {}) }, 60_000);
  if (r?.confirm_required) return { kind: "note", text: `${String(r.confirm_message ?? "Teures Modell.").trim()} Bestätigen mit /model ${words} --confirm.`, bad: true };
  const shown = String(r?.value ?? words).replace(/\s*--session\b/, "");
  return { kind: "note", text: [`Modell gewechselt: ${shown}${r?.deferred ? " (ab dem nächsten Turn)" : ""}.`, r?.warning ? String(r.warning).trim() : ""].filter(Boolean).join("\n") };
}

/** A command's answer kept for the transcript (server/hermes/commands.ts): `turns` = Alex's turns before it. */
export type SlashNote = { text: string; bad?: boolean; cmd?: string; turns: number; at: number };

/** Notes woven into a transcript: each before the user turn that came after it. */
export function withNotes<T extends { role: string }>(msgs: T[], list: SlashNote[], skipUsers = 0): (T | { role: "note"; text: string; bad?: boolean; cmd?: string })[] {
  if (!list.length) return msgs;
  const out: (T | { role: "note"; text: string; bad?: boolean; cmd?: string })[] = [];
  const left = [...list].sort((a, b) => a.turns - b.turns || a.at - b.at).filter((n) => n.turns >= skipUsers);
  let users = skipUsers;
  for (const m of msgs) {
    if (m.role === "user") {
      while (left.length && left[0].turns <= users) out.push(asNote(left.shift()!));
      users++;
    }
    out.push(m);
  }
  for (const n of left) out.push(asNote(n));
  return out;
}
const asNote = (n: SlashNote) => ({ role: "note" as const, text: n.text, ...(n.bad ? { bad: true } : {}), ...(n.cmd ? { cmd: n.cmd } : {}) });

/** Command output as a calm line: no Markdown stars or backticks, no leading emoji. */
export const plainOutput = (t: string) =>
  t
    .split("\n")
    .map((l) => l.replace(/\*\*|__|`/g, "").replace(/^\s*[\p{Extended_Pictographic}\u{FE0F}\u{200D}]+\s*/u, ""))
    .join("\n")
    .trim();

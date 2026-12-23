// /ops as a Git repo (~/vaults/mosesgdev, mosesgdev/ops): what the agents filed into a Bereich's memory, and
// the write path for clients without a clone (the iPhone app, cloud sessions).
//   GET  /api/ops/learned    new facts of the last days, one group per day (the Eingang's digest), plus the
//                            proposals waiting in memory/_inbox/.
//   POST /api/ops/fact       files one fact through the repo's own scripts/ops-write (pull, secret check,
//                            one commit, push). The same script every agent uses, so the rules are the same.
//   POST /api/ops/revert     takes one fact back: a new commit that removes it or restores the version
//                            before. History is never rewritten.
//   POST /api/ops/proposal   accepts a proposal (moves it into the memory) or drops it.
// A change in the repo (the sync job pulls every two minutes) is announced as ops.changed.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "../core/config.ts";
import { HttpError, need, route } from "../core/http.ts";
import { publish } from "../core/live.ts";
import { VAULTS, vaultOf } from "../context/index.ts";

const REPO = () => join(VAULTS(), "mosesgdev");
const DAYS = 7;
/** A commit with more fact files than this is an import, not something learned. */
const BULK = 12;
const FACT = /^projekte\/([a-z0-9][a-z0-9-]*)\/(memory|claude-memory)\/([^/_][^/]*)\.md$/;
const NOT_FACTS = new Set(["MEMORY", "README", "AGENTS", "CLAUDE"]);

function git(args: string[], timeout = 60_000): Promise<string> {
  return new Promise((ok, bad) =>
    execFile("git", ["-C", REPO(), ...args], { timeout, maxBuffer: 16 * 1024 * 1024 }, (e, so, se) => (e ? bad(new Error(String(se || so || e.message).trim().slice(0, 300))) : ok(so))),
  );
}

/** Flat front matter of a note (nested maps flattened, like scripts/ops.py does). */
export function frontMatter(text: string): Record<string, string> {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  const out: Record<string, string> = {};
  if (!m) return out;
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^\s*([A-Za-z_][\w-]*):\s*(.+)$/);
    if (kv && !(kv[1] in out)) out[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

export type Fact = {
  /** Path under ~/vaults (what /api/vault/note takes). */
  path: string;
  /** The Bereich's folder in the vault and, when one maps to it, its id in Jeff. */
  bereich: string;
  area: string | null;
  title: string;
  description: string;
  type: string;
  /** Who wrote it (owner in the front matter, else the commit's writer). */
  writer: string;
  source: string;
  commit: string;
  at: number;
  /** Changed an existing fact (taking it back restores the version before). */
  update: boolean;
};
export type Day = { day: string; at: number; facts: Fact[] };
export type Proposal = { path: string; bereich: string; area: string | null; title: string; description: string; writer: string; source: string; text: string; at: number };

const TYPES = /^(reference|decision|feedback|project|person|fix|handoff)_/;
const titleOf = (stem: string, fm: Record<string, string>) => fm.title ?? stem.replace(TYPES, "").replace(/[-_]/g, " ");
const dayOf = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Jeff's Bereich for a vault folder (projekte/<folder>). */
function areaOf(folder: string): string | null {
  for (const a of config().areas) if (vaultOf(a.id).dir === `mosesgdev/projekte/${folder}`) return a.id;
  return null;
}

type Change = { commit: string; at: number; writer: string; status: string; file: string; bereich: string; stem: string };

/** Parses `git log --name-status` in the format `changes` asks for: fact files added or changed, newest first. */
export function parseLog(out: string): Change[] {
  const list: Change[] = [];
  for (const block of out.split("\x1e").slice(1)) {
    const [head, files = ""] = block.split("\x1d");
    const [commit, ct, body = ""] = head.split("\x1f");
    const writer = body.match(/^Writer:\s*([\w-]+)/m)?.[1] ?? "";
    const facts = files
      .split("\n")
      .map((l) => l.split("\t"))
      .filter((p) => p.length >= 2 && /^[AM]/.test(p[0]))
      .map((p) => ({ status: p[0][0], file: p[p.length - 1], m: p[p.length - 1].match(FACT) }))
      .filter((x) => x.m && !NOT_FACTS.has(x.m[3]));
    if (!facts.length || facts.length > BULK) continue;
    for (const f of facts) list.push({ commit, at: Number(ct) * 1000, writer, status: f.status, file: f.file, bereich: f.m![1], stem: f.m![3] });
  }
  return list;
}

async function changes(): Promise<Change[]> {
  if (!existsSync(join(REPO(), ".git"))) return [];
  return parseLog(await git(["log", `--since=${DAYS}.days`, "--no-merges", "--name-status", "--format=%x1e%H%x1f%ct%x1f%b%x1d", "--", "projekte"]));
}

async function learned(): Promise<Day[]> {
  const seen = new Set<string>();
  const days = new Map<string, Day>();
  for (const c of await changes()) {
    if (seen.has(c.file)) continue; // the newest change of a fact stands for it
    seen.add(c.file);
    const abs = join(REPO(), c.file);
    if (!existsSync(abs)) continue; // taken back since
    const fm = frontMatter(readFileSync(abs, "utf8"));
    const day = dayOf(c.at);
    const d = days.get(day) ?? { day, at: c.at, facts: [] };
    d.at = Math.max(d.at, c.at);
    d.facts.push({ path: `mosesgdev/${c.file}`, bereich: c.bereich, area: areaOf(c.bereich), title: titleOf(c.stem, fm), description: fm.description ?? "", type: fm.type ?? c.stem.match(TYPES)?.[1] ?? "", writer: fm.owner ?? c.writer, source: fm.source ?? "", commit: c.commit, at: c.at, update: c.status === "M" });
    days.set(day, d);
  }
  return [...days.values()].sort((a, b) => b.at - a.at);
}

function proposals(): Proposal[] {
  const root = join(REPO(), "projekte");
  const out: Proposal[] = [];
  if (!existsSync(root)) return out;
  for (const b of readdirSync(root)) {
    for (const sub of ["memory", "claude-memory"]) {
      const dir = join(root, b, sub, "_inbox");
      if (!existsSync(dir)) continue;
      for (const n of readdirSync(dir).filter((n) => /\.md$/i.test(n) && !n.startsWith("."))) {
        const raw = readFileSync(join(dir, n), "utf8");
        const fm = frontMatter(raw);
        out.push({ path: `mosesgdev/projekte/${b}/${sub}/_inbox/${n}`, bereich: b, area: areaOf(b), title: titleOf(n.replace(/\.md$/i, ""), fm), description: fm.description ?? "", writer: fm.owner ?? "", source: fm.source ?? "", text: raw.replace(/^---\n[\s\S]*?\n---\n/, "").trim().slice(0, 4000), at: statSync(join(dir, n)).mtimeMs });
      }
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

// One writer at a time from this server (the sync job also commits in this clone).
let chain: Promise<unknown> = Promise.resolve();
const queued = <T>(fn: () => Promise<T>): Promise<T> => {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
};
const changed = () => publish({ t: "ops.changed" });

/** The clone's writer lock (a directory in .git), shared with scripts/ops-sync and scripts/ops-write. */
async function locked<T>(fn: () => Promise<T>): Promise<T> {
  const dir = join(REPO(), ".git", "ops-write.lock.d");
  for (let i = 0; ; i++) {
    try {
      mkdirSync(dir);
      break;
    } catch {
      if (i >= 60) throw new HttpError(503, "/ops ist gerade beschäftigt. Versuch es gleich noch einmal.");
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  try {
    return await fn();
  } finally {
    try {
      rmdirSync(dir);
    } catch {
      /* already gone */
    }
  }
}
// A pull that stops in a conflict is taken back, so the clone never stays mid-rebase (scripts/ops-sync does the same).
const pull = () => git(["pull", "--rebase", "--autostash", "-q", "origin", "main"]).catch(() => git(["rebase", "--abort"]).catch(() => {}));

const commit = (message: string, why: string) => git(["commit", "-q", "-m", message, "-m", `Writer: alex@jeff\nSource: ${why}`]);

async function push() {
  for (let i = 0; i < 3; i++) {
    try {
      await git(["push", "-q", "origin", "main"]);
      return;
    } catch {
      await pull();
    }
  }
  // Committed here; scripts/ops-sync pushes it on its next round.
}

async function commitAndPush(message: string, why: string) {
  await commit(message, why);
  await push();
}

/** Writes new files into the /ops repo in one commit (pull first, then push), under the clone's writer lock.
 *  Only for files that do not exist yet: `rel` is relative to the repo (e.g. projekte/<bereich>/<projekt>/context.md). */
export function addToOps(files: { rel: string; text: string }[], message: string, why: string): Promise<void> {
  return queued(() =>
    locked(async () => {
      if (!existsSync(join(REPO(), ".git"))) throw new HttpError(503, "/ops ist auf diesem Rechner kein Git-Repo.");
      await pull();
      for (const f of files) {
        if (f.rel.split("/").includes("..") || f.rel.startsWith("/")) throw new HttpError(400, "bad path");
        const abs = join(REPO(), f.rel);
        if (existsSync(abs)) throw new HttpError(409, "Das gibt es schon.");
        mkdirSync(join(abs, ".."), { recursive: true });
        writeFileSync(abs, f.text);
        await git(["add", "--", f.rel]);
      }
      await commitAndPush(message, why);
      changed();
    }),
  );
}

/** Changes one existing file in the /ops repo in one commit (pull first, then push), under the clone's writer lock.
 *  `edit` gets the current text and returns the new one; the same text means nothing to commit.
 *  `pushLater` (small settings, Alex waits on a switch): no pull first and the promise settles as soon as the commit
 *  is made here; the push follows inside the same lock, so the next writer still waits for it. A push that fails
 *  leaves the commit here and scripts/ops-sync pushes it on its next round (every 2 min). */
export function editInOps(rel: string, edit: (text: string) => string, message: string, why: string, opts: { pushLater?: boolean } = {}): Promise<void> {
  let committed = () => {};
  const early = new Promise<void>((r) => (committed = r));
  const done = queued(() =>
    locked(async () => {
      if (!existsSync(join(REPO(), ".git"))) throw new HttpError(503, "/ops ist auf diesem Rechner kein Git-Repo.");
      if (rel.split("/").includes("..") || rel.startsWith("/")) throw new HttpError(400, "bad path");
      if (!opts.pushLater) await pull();
      const abs = join(REPO(), rel);
      if (!existsSync(abs)) throw new HttpError(404, "Die Datei gibt es nicht mehr.");
      const before = readFileSync(abs, "utf8");
      const after = edit(before);
      if (after === before) return;
      writeFileSync(abs, after);
      await git(["add", "--", rel]);
      if (!opts.pushLater) {
        await commitAndPush(message, why);
        changed();
        return;
      }
      try {
        await commit(message, why);
      } catch (e) {
        await git(["checkout", "HEAD", "--", rel]).catch(() => {}); // nothing half-written stays behind
        throw e;
      }
      changed();
      committed();
      await push();
    }),
  );
  return opts.pushLater ? Promise.race([early, done]) : done;
}

/** Drops the line that links a fact file from its MEMORY.md. */
async function unlist(dirRel: string, name: string) {
  const idx = join(REPO(), dirRel, "MEMORY.md");
  if (!existsSync(idx)) return;
  const text = readFileSync(idx, "utf8");
  const next = text.split("\n").filter((l) => !l.includes(`(${name})`)).join("\n");
  if (next === text) return;
  writeFileSync(idx, next);
  await git(["add", "--", `${dirRel}/MEMORY.md`]);
}

const relOf = (path: string) => {
  const rel = path.replace(/^mosesgdev\//, "");
  if (rel.split("/").includes("..") || !/^projekte\/[a-z0-9][a-z0-9-]*\/(memory|claude-memory)\/(_inbox\/)?[^/]+\.md$/.test(rel)) throw new HttpError(400, "not a fact");
  return rel;
};

async function revert(path: string, commit: string) {
  const rel = relOf(path);
  await pull();
  const c = (await changes()).find((x) => x.file === rel && x.commit === commit);
  if (!c || !existsSync(join(REPO(), rel))) throw new HttpError(404, "Diesen Eintrag gibt es so nicht mehr.");
  const dir = rel.replace(/\/[^/]+$/, "");
  if (c.status === "A") {
    await git(["rm", "-q", "-f", "--", rel]);
    await unlist(dir, rel.split("/").pop()!);
  } else await git(["checkout", `${commit}^`, "--", rel]);
  await commitAndPush(`${c.bereich}: revert ${c.stem}`, `revert of ${commit.slice(0, 7)} in Jeff's Eingang`);
}

async function decide(path: string, accept: boolean) {
  const rel = relOf(path);
  await pull();
  if (!rel.includes("/_inbox/") || !existsSync(join(REPO(), rel))) throw new HttpError(404, "Diesen Vorschlag gibt es nicht mehr.");
  const bereich = rel.split("/")[1];
  const stem = rel.split("/").pop()!.replace(/\.md$/, "");
  await git(["add", "--", rel]); // a proposal the sync job has not committed yet
  if (accept) {
    const to = rel.replace("/_inbox/", "/");
    if (existsSync(join(REPO(), to))) throw new HttpError(409, "Einen Fakt mit diesem Namen gibt es schon.");
    await git(["mv", "--", rel, to]);
    // The index gets the new fact in the same commit.
    await run(["reindex"]);
    await git(["add", "--", to.replace(/\/[^/]+$/, "/MEMORY.md"), "index.md"]).catch(() => {});
  } else await git(["rm", "-q", "-f", "--", rel]);
  await commitAndPush(`${bereich}: ${accept ? "accept" : "drop"} proposal ${stem}`, "Alex in Jeff's Eingang");
}

/** scripts/ops.py of the repo, the one tool every agent writes with. */
function run(args: string[]): Promise<string> {
  const script = join(REPO(), "scripts", "ops.py");
  if (!existsSync(script)) return Promise.reject(new HttpError(503, "/ops ist auf diesem Rechner kein Git-Repo mit scripts/ops.py."));
  return new Promise((ok, bad) =>
    execFile("/usr/bin/python3", [script, ...args], { timeout: 90_000, maxBuffer: 4 * 1024 * 1024 }, (e, so, se) => (e ? bad(new HttpError(400, String(se || so || e.message).trim().slice(0, 300))) : ok(so.trim()))),
  );
}

const slugOf = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
const TYPE_LIST = ["reference", "decision", "feedback", "project", "person", "fix", "handoff"];
const OWNERS = ["jeff", "hermes", "t3", "claude-code", "codex", "alex", "worker"];

async function file(b: any) {
  // `bereich` is a Bereich id of Jeff or the folder name in the vault.
  const given = need(b.bereich, "bereich");
  const dir = vaultOf(given).dir;
  const folder = dir?.startsWith("mosesgdev/projekte/") ? dir.slice("mosesgdev/projekte/".length) : given;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(folder) || !existsSync(join(REPO(), "projekte", folder))) throw new HttpError(400, `Den Bereich ${given} gibt es in /ops nicht.`);
  const text = need(b.text, "text").trim();
  const description = (typeof b.description === "string" && b.description.trim() ? b.description : text.split("\n")[0]).replace(/\s+/g, " ").trim().slice(0, 200);
  const type = TYPE_LIST.includes(b.type) ? b.type : "reference";
  const owner = OWNERS.includes(b.owner) ? b.owner : "jeff";
  const slug = slugOf(typeof b.slug === "string" && b.slug ? b.slug : description);
  if (slug.length < 3) throw new HttpError(400, "slug or description too short");
  const source = typeof b.source === "string" && b.source.trim() ? b.source.trim().slice(0, 200) : `alex:${dayOf(Date.now())}`;
  const args = ["write", "--bereich", folder, "--type", type, "--slug", slug, "--description", description, "--owner", owner, "--source", source, "--text", text];
  if (typeof b.expires === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.expires)) args.push("--expires", b.expires);
  if (b.share === "team") args.push("--share", "team");
  if (b.inbox) args.push("--inbox");
  if (b.update) args.push("--update");
  if (b.long) args.push("--long");
  const out = await run(args);
  return { ok: true, path: `mosesgdev/projekte/${folder}/memory/${b.inbox ? "_inbox/" : ""}${type}_${slug}.md`, pushed: !out.startsWith("committed locally"), note: out };
}

export function opsRoutes() {
  route("GET", "/api/ops/learned", async () => ({ days: await learned().catch((e) => (console.error("[ops] learned:", e?.message ?? e), [] as Day[])), proposals: proposals() }));
  route("POST", "/api/ops/fact", async (req) => {
    const b = await req.body();
    const r = await queued(() => file(b));
    changed();
    return r;
  });
  route("POST", "/api/ops/revert", async (req) => {
    const b = await req.body();
    await queued(() => locked(() => revert(need(b.path, "path"), need(b.commit, "commit"))));
    changed();
    return { ok: true };
  });
  route("POST", "/api/ops/proposal", async (req) => {
    const b = await req.body();
    await queued(() => locked(() => decide(need(b.path, "path"), b.accept === true)));
    changed();
    return { ok: true };
  });

  // The sync job moves HEAD; proposals arrive as files. Either one tells open pages to reload the digest.
  let last = "";
  const tick = async () => {
    const head = await git(["rev-parse", "HEAD"], 10_000).catch(() => "");
    const mark = head.trim() + "|" + proposals().map((p) => p.path).join(",");
    if (last && mark !== last) changed();
    last = mark;
  };
  void tick();
  setInterval(tick, 60_000).unref();
}

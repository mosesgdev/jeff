// T3 agent: lets the Jeff server on mini1 run T3 Code sessions on Alex' MacBook, where T3 and the
// repositories are. Runs on the MacBook (launchd dev.mosesgdev.jeff.t3-agent, see scripts/install-t3-agent.sh),
// listens on 127.0.0.1:4322 only; scripts/t3-tunnel.sh forwards it to mini1 (ssh -R) while the MacBook is
// awake. Every request needs the bearer token in ~/.config/t3-agent/token (mode 600; the same file is
// data/t3-agent-token on mini1).
//
//   GET  /sessions            every T3 thread { sessions, hosts }       (agent/http.ts over agent/t3.ts)
//   GET  /sessions/watch      SSE "list" when the list may have changed
//   GET  /sessions/events?id  SSE one thread: snapshot, then items
//   POST /sessions/send|approve|secret|stop
//   POST /sessions/start      { folder, worktree?, title, prompt } -> { id, link, model } (model: the one it ran
//                             with; a model T3 does not advertise falls back once to its newest Opus, agent/model.ts)
//   GET  /sessions/work?id    the thread's worktree: branch, changed files, the PR and its checks
//   GET  /sessions/repos      the git repositories under ~/projects (the repo picker)
//   GET  /sessions/usage      { accounts: { <account>: { at, session, week } } }: the Claude limits as running sessions
//                             reported them, else asked from the account, at most every 10 min (agent/usage.ts)
//   POST /sessions/upload?name  raw bytes of a file attached in Jeff -> { path } under ~/.t3/userdata/attachments/jeff
//   GET  /sessions/digest?id  what an Eingang card says: T3's last words and its open question with choices
//   GET  /sessions/artifacts?id  { v: 1, found }: every Claude artifact in all of the thread's answers, searched in
//                             full (web/src/lib/answerArtifacts.ts); only what was found, not the transcript
//                             (&turns=1: also its last turns, for a voice call started from the thread)
//   GET  /sessions/search?id&q=…&q=…  { v: 1, complete, messages, df, hits, recent }: the whole thread searched for terms
//                             (agent/search.ts); short cut-outs with role and time, read-only. At most 3 threads at once
//   GET  /sessions/file?path  a file a thread shows (T3 attachments, screenshots, documents for the viewer)
//
// A thread it started that fails on team-immo's rate limit is moved to team-make and resumed once (agent/fallback.ts).
//   WS   /term?id             a login shell on this MacBook in the thread's working folder (server/term/pty.ts)
//
// Port 4322 is Jeff's own (4321 stays free for an older agent).
import { execFile } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { WebSocketServer } from "ws";
import { serveSessions, type VaultCopy } from "../agent/http.ts";
import { serveTerminal } from "../server/term/pty.ts";
import { t3Adapter } from "../agent/t3.ts";
import { claudeProbe, Fallback, FALLBACK_ACCOUNT, withFallback } from "../agent/fallback.ts";
import { macProcs } from "../agent/claudeproc.ts";
import { usageReader } from "../agent/usage.ts";
import { startWithModel } from "../agent/model.ts";
import { sessionId, splitId, type SessionItem } from "../agent/types.ts";
import { limiter, searchEntries, type Entry } from "../agent/search.ts";
import { stripAppNote } from "../web/src/lib/appNote.ts";
import { artifactsOfItems, type Found } from "../web/src/lib/answerArtifacts.ts";

const PORT = Number(process.env.JEFF_T3_AGENT_PORT ?? 4322);
const T3 = process.env.T3_BIN ?? join(homedir(), ".t3/bin/t3");
const DIR = join(homedir(), ".config/t3-agent");
const TOKEN = readFileSync(join(DIR, "token"), "utf8").trim();
// The provider and model T3 starts a thread with (claudeAgent's login expired on 02.12.; claude-team-immo works).
const PROVIDER = process.env.T3_AGENT_PROVIDER ?? "claude-team-immo";
const MODEL = process.env.T3_AGENT_MODEL ?? "claude-opus-5-6";
const PATH = `${join(homedir(), ".local/bin")}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`;
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

function run(bin: string, args: string[], o: { input?: string; cwd?: string; timeout?: number; env?: NodeJS.ProcessEnv } = {}): Promise<string> {
  return new Promise((ok, no) => {
    const p = execFile(bin, args, { cwd: o.cwd, maxBuffer: 32 * 1024 * 1024, timeout: o.timeout ?? 120_000, env: { ...process.env, PATH, ...o.env } }, (err, stdout, stderr) =>
      err ? no(new Error(stderr.split("\n").filter((l) => l.trim() && !/trust settings|codesign/.test(l)).slice(-2).join(" ") || err.message)) : ok(stdout),
    );
    p.stdin?.end(o.input ?? "");
  });
}

const t3 = t3Adapter({ id: "t3", bin: T3, host: "MacBook" });
// A secret Alex saves in Jeff also goes into 1Password, Hermes vault, as a new entry under his own account
// (the 1Password app on this MacBook asks for Touch ID), not the agents' read-only service account. The item
// is a JSON template on stdin: the value never sits in argv, a file or this log. Existing entries are never changed.
const OP = "/opt/homebrew/bin/op";
// Account and vault come from the environment or ~/.config/t3-agent/jeff.env (KEY=VALUE lines, not in the repo).
// Without JEFF_OP_ACCOUNT, `op` uses its default account.
for (const line of (() => { try { return readFileSync(join(homedir(), ".config/t3-agent/jeff.env"), "utf8").split("\n"); } catch { return []; } })()) {
  const m = line.match(/^\s*(JEFF_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const OP_ACCOUNT = process.env.JEFF_OP_ACCOUNT ?? "";
const OP_VAULT = process.env.JEFF_OP_VAULT ?? "Hermes";
function vault(copy: VaultCopy, answer: { secret: string } | { values: Record<string, string> }): Promise<{ id: string }> {
  const notesPlain = [copy.note, `Abgelegt aus Jeff (T3-Secret-Karte), ${new Date().toLocaleString("de-AT")}`].filter(Boolean).join("\n\n");
  const item =
    "secret" in answer
      ? { title: copy.title, fields: [{ id: "notesPlain", type: "STRING", purpose: "NOTES", label: "notesPlain", value: notesPlain }, { id: "credential", type: "CONCEALED", label: "credential", value: answer.secret }] }
      : {
          title: copy.title,
          fields: [{ id: "notesPlain", type: "STRING", purpose: "NOTES", label: "notesPlain", value: notesPlain }, ...Object.entries(answer.values).map(([name, value]) => {
            const f = copy.fields?.find((x) => x.name === name);
            const label = f?.label ?? name;
            if (/^(user(name)?|e-?mail|login)$/i.test(name)) return { id: "username", type: "STRING", purpose: "USERNAME", label: "username", value };
            if (/^pass(word)?$/i.test(name)) return { id: "password", type: "CONCEALED", purpose: "PASSWORD", label: "password", value };
            return { id: name, type: f?.secret === false ? "STRING" : "CONCEALED", label, value };
          })],
        };
  const env: NodeJS.ProcessEnv = { ...process.env, PATH };
  delete env.OP_SERVICE_ACCOUNT_TOKEN; // Alex's account via the app, never the service account
  return new Promise((ok, no) => {
    // `op` reads a template only from a real pipe; Node gives a child a socket, hence `cat |`. Arguments stay
    // positional ("$@"); the value only travels on stdin.
    const args = ["item", "create", ...(OP_ACCOUNT ? ["--account", OP_ACCOUNT] : []), "--vault", OP_VAULT, "--category", "secret" in answer ? "API Credential" : "Login", "--format", "json", "-"];
    const p = execFile("/bin/sh", ["-c", `cat | exec "$0" "$@"`, OP, ...args], { env, timeout: 120_000, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      if (err) return no(new Error(`1Password: ${String(stderr).split("\n").filter((l) => l.trim()).slice(-1)[0] ?? err.message}`.slice(0, 300)));
      try {
        ok({ id: String(JSON.parse(stdout).id) });
      } catch {
        no(new Error("1Password hat keinen Eintrag zurückgegeben"));
      }
    });
    p.stdin?.end(JSON.stringify(item));
  });
}

// Rate limit on team-immo: switch the provider wrapper to team-make and resume the thread once (agent/fallback.ts).
// Back to team-immo at the reset time from the message, else when the hourly probe on team-immo answers.
// T3 keeps a thread's Claude process warm: before the resume its old process (team-immo token) is ended, and
// "beide Konten am Limit" needs proof that the failed run's process had team-make's token (agent/claudeproc.ts).
const fallback = new Fallback({ flag: join(homedir(), ".t3-immo-fallback"), state: join(DIR, "fallback.json"), provider: PROVIDER, probe: claudeProbe(run, homedir()), probeMake: claudeProbe(run, homedir(), FALLBACK_ACCOUNT), procs: macProcs({ home: homedir(), run, log }), log });
const guarded = withFallback(t3, fallback, log);
fallback.expire();
// Besides every list change: a failure seen while the socket was down, and the reset / hourly probe while all is quiet.
setTimeout(() => void guarded.check(), 10_000).unref();
setInterval(() => void guarded.check(), 5 * 60_000).unref();

const api = { adapters: [guarded.adapter], vault };

// ---- start ----
async function start(b: { folder?: string; worktree?: string; title?: string; prompt?: string }) {
  // "~/.t3/scratch" = T3's "No project": T3 makes the thread its own folder below it.
  if (b.folder === "~/.t3/scratch") b.folder = join(homedir(), ".t3/scratch");
  if (!b.folder || !existsSync(b.folder)) throw new Error(`Ordner nicht gefunden: ${b.folder}`);
  if (!b.prompt?.trim()) throw new Error("Ohne Auftrag startet keine T3-Session");
  const title = (b.title || b.prompt.split("\n").find((l) => l.trim()) || "Jeff").slice(0, 80);
  fallback.expire();
  const prompt = `${b.prompt}\n\n---\nStarted from the Jeff app. Alex reads this thread there and answers there; end each run with a short result or one clear question.`;
  // A model T3 does not offer (yet): once more with the newest Opus it names (agent/model.ts).
  const folder = b.folder;
  const { out, model } = await startWithModel(MODEL, (m) => run(T3, ["thread", "start", folder, "-", ...(b.worktree ? ["--worktree", b.worktree] : []), "--title", title, "--provider", PROVIDER, "--model", m, "--json"], { input: prompt, timeout: 180_000 }), log);
  const d = JSON.parse(out.slice(Math.max(0, out.indexOf("{"))));
  const native = d.threadId ?? d.thread?.threadId ?? d.id;
  if (!native) throw new Error("T3 hat keine Thread-Id zurückgegeben");
  fallback.markStarted(native);
  log("started", native, b.folder, b.worktree ?? "", model);
  return { id: sessionId("t3", native), link: d.link ?? d.thread?.link ?? null, model };
}

// ---- the work of a thread: its worktree's changes and PR ----
type Work = { cwd: string | null; branch: string | null; base: string | null; files: { path: string; add: number; del: number; status: string }[]; add: number; del: number; untracked: number; pr: { number: number; url: string; state: string; draft: boolean; checks: "pass" | "fail" | "pending" | null } | null; at: number };
const workCache = new Map<string, Work>();

async function baseRef(cwd: string): Promise<string | null> {
  for (const r of ["origin/dev", "origin/develop", "origin/main", "origin/master"]) {
    if (await run("git", ["rev-parse", "--verify", "-q", r], { cwd, timeout: 10_000 }).then(() => true, () => false)) return r;
  }
  return null;
}

/** The thread's items as they are now (one snapshot of follow). */
function snapshot(id: string): Promise<SessionItem[]> {
  return new Promise((ok) => {
    let off: (() => void) | null = null;
    const done = (items: SessionItem[]) => (clearTimeout(t), off?.(), ok(items));
    const t = setTimeout(() => done([]), 15_000);
    off = t3.follow(splitId(id)[1], (e) => e.type === "snapshot" && done(e.items));
  });
}

/** Where the agent really works: an agent often moves to another worktree than the one T3 gave it, so the
 *  repository that its recent commands and files name most wins over the thread's own folder. */
async function workingDir(id: string, fallback: string | null): Promise<string | null> {
  const items = (await snapshot(id)).filter((x): x is Extract<SessionItem, { kind: "tool" }> => x.kind === "tool").slice(-40);
  const count = new Map<string, number>();
  const tops = new Map<string, string | null>();
  for (const it of items) {
    for (const m of (it.input ?? "").matchAll(/(\/Users\/[^\s"'`;|&)]+)/g)) {
      let dir = m[1];
      while (dir.length > 1 && !existsSync(dir)) dir = dir.replace(/\/[^/]*$/, "");
      if (!dir.startsWith(homedir() + "/")) continue;
      if (existsSync(dir) && !statSync(dir).isDirectory()) dir = dir.replace(/\/[^/]*$/, "");
      if (!tops.has(dir)) tops.set(dir, (await run("git", ["rev-parse", "--show-toplevel"], { cwd: dir, timeout: 5000 }).catch(() => "")).trim() || null);
      const top = tops.get(dir);
      if (top) count.set(top, (count.get(top) ?? 0) + 1);
    }
  }
  const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return best ?? fallback;
}

/** Files that only record the agent's own hooks: not the work. */
const NOISE = /(^|\/)\.claude\/(hook-logs|logs)\//;

async function work(id: string): Promise<Work> {
  const hit = workCache.get(id);
  if (hit && Date.now() - hit.at < 15_000) return hit;
  const s = (await t3.list()).find((x) => x.id === id);
  if (!s) throw new Error("Session nicht gefunden");
  const cwd = await workingDir(id, s.cwd && existsSync(s.cwd) ? s.cwd : null);
  const w: Work = { cwd, branch: s.branch, base: null, files: [], add: 0, del: 0, untracked: 0, pr: null, at: Date.now() };
  if (cwd) {
    const git = (a: string[]) => run("git", a, { cwd, timeout: 15_000 }).catch(() => "");
    w.branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"])).trim() || w.branch;
    w.base = await baseRef(cwd);
    const from = w.base ? (await git(["merge-base", w.base, "HEAD"])).trim() : "";
    const status = new Map<string, string>();
    for (const l of (await git(["diff", "--name-status", ...(from ? [from] : ["HEAD"])])).split("\n").filter(Boolean)) {
      const [st, ...p] = l.split("\t");
      status.set(p[p.length - 1], st[0]);
    }
    for (const l of (await git(["diff", "--numstat", ...(from ? [from] : ["HEAD"])])).split("\n").filter(Boolean)) {
      const [a, d, ...p] = l.split("\t");
      const path = p.join("\t").replace(/^.*\{.* => (.*)\}.*$/, "$1");
      if (NOISE.test(path)) continue;
      const f = { path, add: Number(a) || 0, del: Number(d) || 0, status: status.get(path) ?? "M" };
      w.files.push(f);
      w.add += f.add;
      w.del += f.del;
    }
    w.untracked = (await git(["ls-files", "--others", "--exclude-standard"])).split("\n").filter(Boolean).length;
    if (w.branch && w.branch !== "HEAD" && !/^(main|master|dev|develop)$/.test(w.branch)) {
      const pr = await run("gh", ["pr", "view", w.branch, "--json", "number,url,state,isDraft,statusCheckRollup"], { cwd, timeout: 20_000 }).catch(() => "");
      if (pr) {
        try {
          const p = JSON.parse(pr);
          const rs = ((p.statusCheckRollup ?? []) as any[]).map((c) => String(c.conclusion || c.state || c.status || "").toUpperCase());
          const checks = !rs.length ? null : rs.some((r) => /FAIL|ERROR|CANCEL|TIMED_OUT/.test(r)) ? "fail" : rs.every((r) => /SUCCESS|NEUTRAL|SKIPPED/.test(r)) ? "pass" : "pending";
          w.pr = { number: p.number, url: p.url, state: p.state, draft: !!p.isDraft, checks };
        } catch {
          /* no PR */
        }
      }
    }
  }
  w.files.sort((a, b) => b.add + b.del - (a.add + a.del));
  w.files = w.files.slice(0, 60);
  workCache.set(id, w);
  return w;
}

// ---- repositories under ~/projects/<org>/<repo> (and the flat ~/projects/<repo> ones) ----
let repoCache: { at: number; list: { name: string; path: string; base: string | null }[] } | null = null;
async function repos() {
  if (repoCache && Date.now() - repoCache.at < 10 * 60_000) return repoCache.list;
  const root = join(homedir(), "projects");
  const list: { name: string; path: string; base: string | null }[] = [];
  for (const org of readdirSync(root)) {
    if (org.startsWith(".") || org.startsWith("_") || org === "worktrees") continue;
    const od = join(root, org);
    if (!statSync(od).isDirectory()) continue;
    if (existsSync(join(od, ".git"))) {
      // a repository not yet moved to ~/projects/<org>/<repo>
      list.push({ name: org, path: od, base: await baseRef(od) });
      continue;
    }
    for (const r of readdirSync(od)) {
      const p = join(od, r);
      try {
        if (r.startsWith(".") || r.startsWith("_") || r === "worktrees" || !statSync(join(p, ".git")).isDirectory()) continue;
      } catch {
        continue;
      }
      list.push({ name: `${org}/${basename(p)}`, path: p, base: await baseRef(p) });
    }
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  repoCache = { at: Date.now(), list };
  return list;
}

const usage = usageReader({ home: homedir(), run, log });

const readJson = async (req: IncomingMessage) => {
  let raw = "";
  for await (const c of req) raw += c;
  return raw ? JSON.parse(raw) : {};
};
// The files a thread may show (pictures, videos, documents for Jeff's viewer), and only from where T3 and its
// agents put them. HTML goes out as plain text: Jeff renders it sandboxed, never as a page on its origin.
const TEXT = "text/plain; charset=utf-8";
const MEDIA: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
  pdf: "application/pdf", md: "text/markdown; charset=utf-8", markdown: "text/markdown; charset=utf-8", csv: "text/csv; charset=utf-8", html: TEXT, htm: TEXT,
  ...Object.fromEntries(["txt", "log", "json", "jsonl", "yaml", "yml", "toml", "xml", "tsv", "sql", "sh", "py", "ts", "tsx", "js", "jsx", "swift", "css"].map((e) => [e, TEXT])),
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", zip: "application/zip",
};
const BLOCKED = /(^|\/)\.(env|ssh|git|aws|gnupg)(\/|$)|\.env(\.|$)|id_rsa|\.pem$|\.key$|auth\.json$|credentials/i;
const MEDIA_ROOTS = [join(homedir(), ".t3/"), join(homedir(), ".claude-accounts/"), join(homedir(), ".claude/projects/"), join(homedir(), "projects/")];
function mediaFile(path: string): { file: string; type: string; size: number } | null {
  if (!path.startsWith("/")) return null;
  let file: string;
  try {
    file = realpathSync(path);
  } catch {
    return null;
  }
  const type = MEDIA[file.split(".").pop()?.toLowerCase() ?? ""];
  if (!type || BLOCKED.test(file) || !MEDIA_ROOTS.some((r) => file.startsWith(r))) return null;
  const st = statSync(file);
  return st.isFile() ? { file, type, size: st.size } : null;
}

/** Every artifact in a thread's answers, in full (snapshot, then off); null when T3 gave no snapshot in time. */
function threadArtifacts(native: string): Promise<Found[] | null> {
  return new Promise((ok) => {
    let off: (() => void) | null = null;
    const done = (v: Found[] | null) => (clearTimeout(t), off?.(), ok(v));
    const t = setTimeout(() => done(null), 15_000);
    off = t3.follow(native, (e) => {
      if (e.type !== "snapshot") return;
      const found = artifactsOfItems(e.items);
      queueMicrotask(() => done(found));
    });
  });
}

/** What start() below every task adds for the thread. */
const START_NOTE = /\n+---\nStarted from the Jeff app\.[\s\S]*$/;
const oneOfThree = limiter(3);
/** The whole thread searched for terms: what was written in it, without the app's hidden notes, never tool output. */
async function searchThread(native: string, terms: string[]) {
  const { items, complete } = await oneOfThree(() => t3.transcript!(native));
  const entries: Entry[] = items.flatMap((x) => (x.kind === "user" || x.kind === "assistant" ? [{ role: x.kind, text: x.kind === "user" ? stripAppNote(x.text).replace(START_NOTE, "") : x.text, at: x.at || null }] : []));
  return { v: 1, complete, ...searchEntries(entries, terms, { hits: 6, recent: 3 }) };
}

/** One look at a thread's transcript: its last words and the question it waits on (snapshot, then off). */
function digest(native: string, withTurns = false): Promise<{ turns?: { role: "user" | "assistant"; text: string }[]; first: string | null; last: string | null; ask: { id?: string; question: string; options: { label: string; description?: string }[]; multi?: boolean } | null; asks: number; secret: { label: string; reason: string } | null }> {
  return new Promise((ok) => {
    let off: (() => void) | null = null;
    const done = (v: Awaited<ReturnType<typeof digest>>) => (clearTimeout(t), off?.(), ok(v));
    const t = setTimeout(() => done({ first: null, last: null, ask: null, asks: 0, secret: null }), 15_000);
    off = t3.follow(native, (e) => {
      if (e.type !== "snapshot") return;
      const items = e.items;
      const last = [...items].reverse().find((x): x is Extract<SessionItem, { kind: "user" | "assistant" | "thinking" }> => x.kind === "assistant" && !!x.text.trim());
      const q = [...items].reverse().find((x): x is Extract<SessionItem, { kind: "question" }> => x.kind === "question" && x.status === "pending");
      const p = q?.prompts?.[0] ?? (q ? { question: q.questions[0] ?? "", options: [] } : null);
      const sec = [...items].reverse().find((x): x is Extract<SessionItem, { kind: "secret" }> => x.kind === "secret" && x.status === "pending");
      const first = items.find((x): x is Extract<SessionItem, { kind: "user" | "assistant" | "thinking" }> => x.kind === "user" && !!x.text.trim());
      // The last turns, shortened (a voice call started from this thread gets them as context).
      const turns = !withTurns ? undefined : items.filter((x): x is Extract<SessionItem, { kind: "user" | "assistant" | "thinking" }> => (x.kind === "user" || x.kind === "assistant") && !!x.text.trim()).slice(-20).map((x) => ({ role: x.kind as "user" | "assistant", text: x.text.trim().slice(0, 1500) }));
      queueMicrotask(() => done({ turns, first: first?.text.trim().slice(0, 300) ?? null, last: last?.text.trim().slice(0, 2000) ?? null, ask: p, asks: q?.prompts?.length ?? q?.questions.length ?? 0, secret: sec ? { label: sec.label, reason: sec.reason.slice(0, 300) } : null }));
    });
  });
}

// A file Alex attached in Jeff for a T3 thread: kept where T3 keeps attachments, named so it never collides.
const UPLOAD_DIR = join(homedir(), ".t3/userdata/attachments/jeff");
const UPLOAD_MAX = 500 * 1024 * 1024;
async function saveUpload(req: IncomingMessage, name: string): Promise<{ path: string }> {
  mkdirSync(UPLOAD_DIR, { recursive: true, mode: 0o700 });
  const safe = (basename(name).replace(/[^\w.\- ]+/g, "_").replace(/^\.+/, "").slice(0, 120) || "datei").trim();
  const file = join(UPLOAD_DIR, `${new Date().toISOString().slice(0, 10)}-${randomBytes(4).toString("hex")}-${safe}`);
  let size = 0;
  const out = createWriteStream(file, { mode: 0o600 });
  try {
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > UPLOAD_MAX) throw new Error("Anhang ist größer als 500 MB");
      if (!out.write(c)) await new Promise((ok) => out.once("drain", ok));
    }
    await new Promise<void>((ok, no) => out.end((e?: Error | null) => (e ? no(e) : ok())));
  } catch (e) {
    out.destroy();
    rmSync(file, { force: true });
    throw e;
  }
  log("upload", file, size);
  return { path: file };
}

const authed = (h: string | undefined) => {
  const a = Buffer.from(h ?? ""),
    b = Buffer.from(`Bearer ${TOKEN}`);
  return a.length === b.length && timingSafeEqual(a, b);
};

const server = createServer(async (req, res) => {
  const reply = (code: number, body: unknown) => {
    res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };
  if (!authed(req.headers.authorization)) return reply(401, { error: "unauthorized" });
  const url = new URL(req.url ?? "/", "http://x");
  try {
    if (req.method === "POST" && url.pathname === "/sessions/start") return reply(200, await start(await readJson(req)));
    if (req.method === "GET" && url.pathname === "/sessions/work") {
      const id = url.searchParams.get("id") ?? "";
      if (splitId(id)[0] !== "t3") return reply(404, { error: "Session nicht gefunden" });
      return reply(200, await work(id));
    }
    if (req.method === "GET" && url.pathname === "/sessions/digest") {
      const id = url.searchParams.get("id") ?? "";
      if (splitId(id)[0] !== "t3") return reply(404, { error: "Session nicht gefunden" });
      return reply(200, await digest(splitId(id)[1], url.searchParams.get("turns") === "1"));
    }
    if (req.method === "GET" && url.pathname === "/sessions/artifacts") {
      const id = url.searchParams.get("id") ?? "";
      if (splitId(id)[0] !== "t3") return reply(404, { v: 1, error: "Session nicht gefunden" });
      const found = await threadArtifacts(splitId(id)[1]);
      return found ? reply(200, { v: 1, found }) : reply(504, { v: 1, error: "T3 hat den Verlauf nicht rechtzeitig gegeben" });
    }
    if (req.method === "GET" && url.pathname === "/sessions/search") {
      const id = url.searchParams.get("id") ?? "";
      if (splitId(id)[0] !== "t3") return reply(404, { v: 1, error: "Session nicht gefunden" });
      return reply(200, await searchThread(splitId(id)[1], url.searchParams.getAll("q").slice(0, 20).map((q) => q.slice(0, 200))));
    }
    if (req.method === "GET" && url.pathname === "/sessions/file") {
      const m = mediaFile(url.searchParams.get("path") ?? "");
      if (!m) return reply(404, { error: "Datei nicht gefunden" });
      res.writeHead(200, { "Content-Type": m.type, "Content-Length": m.size, "Cache-Control": "private, max-age=86400" });
      return void createReadStream(m.file).pipe(res);
    }
    if (req.method === "POST" && url.pathname === "/sessions/upload") return reply(200, await saveUpload(req, url.searchParams.get("name") ?? "datei"));
    if (req.method === "GET" && url.pathname === "/sessions/repos") return reply(200, { repos: await repos() });
    if (req.method === "GET" && url.pathname === "/sessions/usage") return reply(200, { accounts: await usage() });
    // Whether T3 still has a thread (a thread missing from the list may just be old; this asks T3 itself).
    if (req.method === "GET" && url.pathname === "/sessions/gone") {
      const id = url.searchParams.get("id") ?? "";
      if (splitId(id)[0] !== "t3") return reply(404, { error: "Session nicht gefunden" });
      const r = await run(T3, ["thread", "show", splitId(id)[1], "--json"], { timeout: 30_000 }).then(
        (out) => {
          const d = JSON.parse(out.slice(Math.max(0, out.indexOf("{"))));
          return { gone: false, archived: !!(d.thread ?? d).archived };
        },
        (e: Error) => ({ gone: /is no longer available/i.test(e.message), archived: false }),
      );
      return reply(200, r);
    }
    if (await serveSessions(api, "/sessions", req, res, readJson)) return;
    reply(404, { error: "not found" });
  } catch (e) {
    log("failed", url.pathname, (e as Error).message);
    if (!res.headersSent) reply(502, { error: (e as Error).message });
    else res.end();
  }
});

// The terminal beside a T3 session in Jeff: a shell here, in the folder the thread works in.
const terms = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
server.on("upgrade", async (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://x");
  const deny = (code: string) => (socket.write(`HTTP/1.1 ${code}\r\n\r\n`), socket.destroy());
  if (url.pathname !== "/term") return deny("404 Not Found");
  if (!authed(req.headers.authorization)) return deny("401 Unauthorized");
  const id = url.searchParams.get("id") ?? "";
  let cwd: string | null = null;
  let how = "Home";
  if (splitId(id)[0] === "t3") {
    const w = await work(id).catch(() => null);
    if (w?.cwd) (cwd = w.cwd), (how = "Arbeitsordner der T3-Session");
  }
  log("term", id || "-", cwd ?? "~");
  terms.handleUpgrade(req, socket, head, (ws) => serveTerminal(ws, { machine: "MacBook", cwd: cwd ?? homedir(), how }));
});
server.listen(PORT, "127.0.0.1", () => log(`jeff t3-agent on 127.0.0.1:${PORT}`));

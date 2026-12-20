// The terminal beside a session (WebSocket /api/term). "Smart": it opens on the machine the session runs
// on, in the folder it works in.
//   - A T3 session runs on the MacBook: the socket passes through to the T3 agent's /term there (bearer
//     token, over the reverse tunnel); the agent picks the thread's worktree (scripts/t3-agent.ts).
//   - A Hermes session runs here (mini1): a local shell. Its folder is the repository its recent terminal
//     commands worked in (Hermes' state.db), else Hermes' own cwd for it, else the Bereich's repository or
//     vault folder, else home.
//   - Without a session (?area=<id>): the Bereich's folder here.
//   GET /api/term/where?session=<id>|area=<id>   where it would open, for the pane's header before it connects
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import type { IncomingMessage, Server } from "node:http";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { config } from "../core/config.ts";
import { refuse, termOriginOk } from "../core/guard.ts";
import { HttpError, route } from "../core/http.ts";
import { stateDb, vaultOf } from "../context/index.ts";
import { DEFAULT_PROFILE } from "../hermes/runtime.ts";
import { byId } from "../sessions/index.ts";
import { T3Harness } from "../sessions/t3.ts";
import { pipeTerminal, serveTerminal, tilde, usableDir, type TermInfo } from "./pty.ts";

/** This machine's name as Alex knows it. */
export const MACHINE = process.env.JEFF_MACHINE ?? (/mini/i.test(hostname()) ? "Mini 1" : hostname().replace(/\.local$/, ""));

const gitTop = (dir: string) =>
  new Promise<string | null>((ok) => execFile("git", ["rev-parse", "--show-toplevel"], { cwd: dir, timeout: 4000 }, (err, out) => ok(err || !out.trim() ? null : realCase(out.trim()))));
/** The path as the disk spells it (a command may have typed ~/Projects for ~/projects). */
const realCase = (p: string) => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};

/** The repository a Hermes session's recent terminal commands worked in (most mentioned of the last 40). */
async function hermesWorkDir(native: string, profile: string): Promise<{ dir: string; how: string } | null> {
  const db = stateDb(profile);
  if (!db) return null;
  let rows: { tool_calls: string | null }[] = [];
  let own: string | null = null;
  try {
    // The session and its continuations after compression (children that are not subagents).
    const tree = `WITH RECURSIVE tree(id) AS (SELECT ? UNION SELECT s.id FROM sessions s JOIN tree t ON s.parent_session_id = t.id WHERE s.source != 'subagent')`;
    rows = db.prepare(`${tree} SELECT m.tool_calls FROM messages m WHERE m.session_id IN (SELECT id FROM tree) AND m.tool_calls IS NOT NULL ORDER BY m.id DESC LIMIT 40`).all(native) as typeof rows;
    const c = db.prepare(`${tree} SELECT s.cwd FROM sessions s WHERE s.id IN (SELECT id FROM tree) AND s.cwd IS NOT NULL ORDER BY s.started_at DESC LIMIT 1`).get(native) as { cwd?: string } | undefined;
    own = c?.cwd ?? null;
  } catch {
    /* schema differs: fall through */
  }
  const count = new Map<string, number>();
  const tops = new Map<string, string | null>();
  const home = homedir();
  for (const r of rows) {
    let calls: any[] = [];
    try {
      calls = JSON.parse(r.tool_calls ?? "[]");
    } catch {
      continue;
    }
    for (const c of calls) {
      let args: any = c?.function?.arguments ?? "";
      try {
        args = typeof args === "string" ? JSON.parse(args) : args;
      } catch {
        /* raw */
      }
      const text = typeof args === "string" ? args : [args?.command, args?.path, args?.file_path, args?.workdir, args?.cwd].filter((x) => typeof x === "string").join(" ");
      // Commands sent over ssh to another machine say nothing about folders here.
      if (/^\s*ssh\s/.test(text)) continue;
      for (const m of text.matchAll(/(?:^|[\s"'=(])((?:~|\/Users\/[^/\s"'`]+)(?:\/[^\s"'`;|&)<>]+)*)/g)) {
        let dir = m[1].replace(/^~(?=\/|$)/, home);
        if (!dir.startsWith(home + "/")) continue;
        while (dir.length > home.length && !usableDir(dir)) dir = dir.replace(/\/[^/]*$/, "");
        if (dir.length <= home.length) continue;
        if (!tops.has(dir)) tops.set(dir, await gitTop(dir));
        const top = tops.get(dir);
        if (top && top !== home) count.set(top, (count.get(top) ?? 0) + 1);
      }
    }
  }
  const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (best) return { dir: best, how: "Repo, in dem die Session zuletzt gearbeitet hat" };
  if (own && own !== home && usableDir(own)) return { dir: own, how: "Ordner der Session" };
  return null;
}

/** A Bereich's folder on this machine: its repository (if it is here too), else its vault folder. */
function areaDir(area: string | null | undefined): { dir: string; how: string } | null {
  if (!area) return null;
  const a = config().areas.find((x) => x.id === area);
  const repo = usableDir(a?.t3?.folder);
  if (repo) return { dir: repo, how: `Repo des Bereichs ${a!.label}` };
  const v = vaultOf(area).dir;
  const vault = v ? usableDir(join(process.env.JEFF_VAULTS ?? join(homedir(), "vaults"), v)) : null;
  if (vault) return { dir: vault, how: `Notizen des Bereichs ${a?.label ?? area}` };
  return null;
}

/** A path on another Mac, with its home as ~ (/Users/<name>/… there). */
export const remoteTilde = (p: string) => p.replace(/^\/Users\/[^/]+(?=\/|$)/, "~");

type Target = { kind: "local"; info: TermInfo } | { kind: "remote"; url: string; headers: Record<string, string>; machine: string };

async function targetOf(q: URLSearchParams): Promise<Target> {
  const sid = q.get("session");
  if (sid) {
    const { s, h } = byId(sid);
    if (h instanceof T3Harness) return { kind: "remote", ...h.termTarget(s.native) };
    const work = s.harness === "hermes" ? await hermesWorkDir(s.native, s.profile ?? DEFAULT_PROFILE) : null;
    const pick = work ?? areaDir(s.area) ?? { dir: homedir(), how: "Home" };
    return { kind: "local", info: { machine: MACHINE, cwd: pick.dir, how: pick.how } };
  }
  const area = q.get("area");
  if (area && !config().areas.some((a) => a.id === area)) throw new HttpError(400, "unbekannter Bereich");
  const pick = areaDir(area) ?? { dir: homedir(), how: "Home" };
  return { kind: "local", info: { machine: MACHINE, cwd: pick.dir, how: pick.how } };
}

export function termRoutes() {
  route("GET", "/api/term/where", async (req) => {
    const t = await targetOf(req.query);
    if (t.kind === "local") return { machine: t.info.machine, cwd: tilde(t.info.cwd), how: t.info.how };
    // A T3 session: the folder its terminal opens in is the thread's worktree, as the T3 agent reports it.
    const { s, h } = byId(req.query.get("session")!);
    const w = h instanceof T3Harness ? ((await Promise.race([h.work(s.native).catch(() => null), new Promise((ok) => setTimeout(ok, 8000, null))])) as { cwd?: string | null } | null) : null;
    return { machine: t.machine, cwd: w?.cwd ? remoteTilde(w.cwd) : null, how: "Arbeitsordner der T3-Session" };
  });
}

export function attachTerminal(server: Server, port: number) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  server.on("upgrade", async (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname !== "/api/term") return;
    const deny = (code: string) => (socket.write(`HTTP/1.1 ${code}\r\n\r\n`), socket.destroy());
    // A shell is the most powerful thing Jeff hands out: only the app page (or the iPhone app, no Origin), never a
    // foreign origin.
    if (!termOriginOk(req.headers.origin, port) || refuse(req, port)) return deny("403 Forbidden");
    let t: Target;
    try {
      t = await targetOf(url.searchParams);
    } catch (e) {
      return deny(e instanceof HttpError && e.status === 404 ? "404 Not Found" : "400 Bad Request");
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (t.kind === "local") serveTerminal(ws, t.info);
      else pipeTerminal(ws, t.url, t.headers, t.machine);
    });
  });
}

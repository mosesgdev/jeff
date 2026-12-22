// A Hermes session's background workers: the tracked background processes Hermes started for it (the
// terminal tool with background=true; Hermes keeps them in processes.json with the session as parent).
// They show in the session's side panel. Only batch workers keep the session running; a server it left
// behind (a dev or preview server) and a watcher (Wächter: it only waits for something) never do: see
// `classify` for the rule.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Worker = {
  id: string;
  command: string;
  startedAt: number;
  pid: number;
  /** A long-lived server (classify): shown as "Server läuft", never counts as work. */
  server?: boolean;
  /** The TCP port it listens on (lsof), else the one its command names. */
  port?: number;
  /** A watcher (classify): it only waits for something. Shown as "Wächter läuft im Hintergrund", never counts as work. */
  wait?: boolean;
};

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Every running tracked process, by the stored session it belongs to. */
export function workersByParent(homes = [join(homedir(), ".hermes")], read = (f: string) => readFileSync(f, "utf8"), isAlive = alive): Map<string, Worker[]> {
  const out = new Map<string, Worker[]>();
  for (const h of homes) {
    let rows: any[] = [];
    try {
      const d = JSON.parse(read(join(h, "processes.json")));
      rows = Array.isArray(d) ? d : Object.values(d ?? {});
    } catch {
      continue;
    }
    for (const r of rows) {
      const parent = String(r.parent_session_id || r.owner_task_id || "");
      const pid = Number(r.pid);
      if (!parent || !pid || r.exited === true || !isAlive(pid)) continue;
      const w: Worker = { id: String(r.session_id), command: String(r.command ?? ""), startedAt: Math.round(Number(r.started_at ?? 0) * 1000), pid };
      out.set(parent, [...(out.get(parent) ?? []), w]);
    }
  }
  return out;
}

/** A short name for a worker: the script it runs and its argument (`run_batch.sh 010`), else the command. */
export function workerLabel(command: string) {
  // A script fanned out with xargs: its name and how many run at once.
  const fan = /xargs\b[^|;&]*?-P\s*(\d+)[^|;&]*?(\S*?([\w.-]+\.(?:sh|py|ts|js|mjs)))\b/.exec(command);
  if (fan) return `${fan[3]} · ${fan[1]} parallel`;
  const first = command.split(/\n|;|&&|\|\|/).map((x) => x.trim().replace(/^time\s+/, "")).find((x) => x && !/^(cd|export|source|set|mkdir)\b/.test(x)) ?? command;
  const t = first.replace(/\s+/g, " ").trim();
  return t.length > 60 ? t.slice(0, 59) + "…" : t;
}

/** Progress a worker reports in its output: the last "12/91" or "12 von 91". */
export function progressIn(output: string): { done: number; total: number } | null {
  const all = [...output.matchAll(/(\d{1,5})\s*(?:\/|von|of)\s*(\d{1,5})\b/g)].map((m) => ({ done: +m[1], total: +m[2] })).filter((p) => p.total > 0 && p.done <= p.total);
  return all.length ? all[all.length - 1] : null;
}

/** A command that starts a dev or preview server: counts as one before it listens (its first seconds). An ssh
 *  tunnel (`ssh -N`, its port may listen on another machine) is long-lived the same way. */
const SERVE = /\b(?:http\.server|SimpleHTTPServer|vite\b(?!\s+build)|next\s+(?:dev|start)|astro\s+(?:dev|preview)|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|preview|serve|start)|npx\s+(?:serve|http-server|live-server)|http-server|live-server|php\s+-S|jekyll\s+serve|hugo\s+server|uvicorn|flask\s+run|rails\s+s(?:erver)?)\b|\b(?:auto)?ssh\b[^|;&]*\s-[A-Za-z]*N\b/;

/** The port a command names (`http.server 4480`, `--port 4480`, `-p 4480`, `PORT=4480`, `localhost:4480`,
 *  an ssh forward's `-L 4410:`). */
export function portIn(command: string): number | undefined {
  const m = /\s-[LR]\s*(?:[\w.]+:)?(\d{2,5}):/.exec(command) ?? /http\.server\s+(\d{2,5})\b/.exec(command) ?? /--port[=\s]+(\d{2,5})\b/.exec(command) ?? /(?:^|\s)-p\s*(\d{2,5})\b/.exec(command) ?? /\bPORT=(\d{2,5})\b/.exec(command) ?? /(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{2,5})\b/.exec(command) ?? /php\s+-S\s+\S*:(\d{2,5})\b/.exec(command);
  const n = m ? Number(m[1]) : NaN;
  return n > 0 && n < 65536 ? n : undefined;
}

/** Children by parent pid (one `ps`). */
function childTable() {
  const kids = new Map<number, number[]>();
  for (const line of (spawnSync("/bin/ps", ["-Ao", "pid=,ppid="], { encoding: "utf8" }).stdout ?? "").split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (pid && ppid) kids.set(ppid, [...(kids.get(ppid) ?? []), pid]);
  }
  return kids;
}

/** A pid and all its descendants. */
function tree(pid: number, kids = childTable()) {
  const out: number[] = [];
  const todo = [pid];
  while (todo.length) {
    const p = todo.pop()!;
    if (out.includes(p)) continue;
    out.push(p);
    todo.push(...(kids.get(p) ?? []));
  }
  return out;
}

/** For each root pid, the TCP ports it or any of its descendants listens on (one `ps` and one `lsof`). */
export function listeningPorts(roots: number[]): Map<number, number[]> {
  const out = new Map<number, number[]>();
  if (!roots.length) return out;
  const kids = childTable();
  const rootOf = new Map<number, number>();
  for (const r of roots) for (const p of tree(r, kids)) if (!rootOf.has(p)) rootOf.set(p, r);
  // lsof exits 1 when nothing listens; its output is still read.
  const ls = spawnSync("/usr/sbin/lsof", ["-nP", "-a", "-iTCP", "-sTCP:LISTEN", "-p", [...rootOf.keys()].join(","), "-Fpn"], { encoding: "utf8", timeout: 3000 }).stdout ?? "";
  let cur = 0;
  for (const line of ls.split("\n")) {
    if (line.startsWith("p")) cur = rootOf.get(Number(line.slice(1))) ?? 0;
    else if (line.startsWith("n") && cur) {
      const port = Number(/:(\d+)$/.exec(line)?.[1]);
      if (port && !(out.get(cur) ?? []).includes(port)) out.set(cur, [...(out.get(cur) ?? []), port].sort((a, b) => a - b));
    }
  }
  return out;
}

/** Server or batch, remembered per worker so a server never flips back while it runs. */
const known = new Map<string, { server: boolean; port?: number }>();
/** Watchers that printed progress (x/y): batches for as long as they run. */
const progressed = new Set<string>();

/** Marked as a watcher in its command: `JEFF_WAIT=1` (as a prefix, `export` or `env`). */
const WAIT_MARK = /(?:^|[\s;&|(])JEFF_WAIT=1(?![\w.])/;
/** A script whose own name says it only waits: `watch.sh`, `watch-….sh`, `wait-….sh`/`wait_….sh`, `…-when-idle.py` (sh, zsh,
 *  bash, py, ts, js, mjs). The whole file name must match: `--watch` flags, the `watch` command, `watchdog.sh`,
 *  `stopwatch.sh` or `pnpm run watch` are not watchers. */
const WAIT_SCRIPT = /(?:^|[\s/'"=])(?:watch(?:[-_][\w.-]+)?|wait[-_][\w.-]+|[\w.-]+[-_]when[-_]idle)\.(?:sh|zsh|bash|py|ts|js|mjs)(?=$|[\s'";&|)])/;
/** Whether a command names itself as a watcher (classify has the whole rule). */
export const waitsByName = (command: string) => WAIT_MARK.test(command) || WAIT_SCRIPT.test(command);

/** A watcher reported progress (x/y in its output, progressIn): from now on it is a batch. */
export function noteProgress(id: string) {
  progressed.add(id);
}

/** The watchers among classified workers, with their session: the ones whose output is checked for progress. */
export function waitCandidates(found: Map<string, Worker[]>): { parent: string; w: Worker }[] {
  return [...found].flatMap(([parent, ws]) => ws.filter((w) => w.wait).map((w) => ({ parent, w })));
}

/**
 * RULE (Alex, 21 Dec): a session's state follows only its agent's turn. A worker counts as work (keeps the
 * session "läuft") only while it is a batch job: a script that runs to its end and usually prints progress
 * ("fertig 12/91"). A worker is a SERVER, and never counts as work, when it or any of its child processes holds
 * a TCP port in LISTEN, or its command starts a known dev/preview server (http.server, vite, `pnpm dev`, …;
 * that covers the seconds before it listens; an `ssh -N` tunnel too). A server shows as a quiet "Server läuft · <port>" badge with its
 * own stop button instead. Once a server, always a server (no flapping when a port closes for a restart).
 *
 * RULE (Alex, 22 Dec): a WATCHER (Wächter) only waits for something (T3 to be idle, a deploy, a gateway to be
 * free) and never counts as work either: the session stays answered, with its normal neu/gelesen. A worker is a
 * watcher only when its command says so: the mark `JEFF_WAIT=1`, or a script whose whole file name says it waits
 * (`watch.sh`, `watch-*.sh`, `wait-*.sh`, `wait_*.sh`, `*-when-idle.py`; waitsByName). It stops being one for good once it
 * prints progress "x/y" (noteProgress; the server reads its output) and when it is a server (the server rule
 * comes first). In doubt it is a batch: a guess never lets a real job look finished. It shows as a quiet
 * "Wächter läuft im Hintergrund" badge with its own stop (it asks first).
 */
export function classify(found: Map<string, Worker[]>, ports = listeningPorts): Map<string, Worker[]> {
  const all = [...found.values()].flat();
  for (const id of [...known.keys()]) if (!all.some((w) => w.id === id)) known.delete(id);
  for (const id of [...progressed]) if (!all.some((w) => w.id === id)) progressed.delete(id);
  const ask = all.filter((w) => !known.get(w.id)?.server || known.get(w.id)?.port === undefined);
  const listening = ask.length ? ports(ask.map((w) => w.pid)) : new Map<number, number[]>();
  for (const w of ask) {
    const open = listening.get(w.pid) ?? [];
    const was = known.get(w.id);
    const server = !!was?.server || open.length > 0 || SERVE.test(w.command);
    known.set(w.id, { server, port: open[0] ?? was?.port ?? portIn(w.command) });
  }
  const out = new Map<string, Worker[]>();
  for (const [parent, ws] of found)
    out.set(
      parent,
      ws.map((w) => {
        const k = known.get(w.id)!;
        const wait = !k.server && !progressed.has(w.id) && waitsByName(w.command);
        return { ...w, server: k.server || undefined, port: k.server ? k.port : undefined, wait: wait || undefined };
      }),
    );
  return out;
}

/** Stops a worker: the shell Hermes started and everything it spawned (SIGTERM, SIGKILL after 2 s). */
export function killWorker(pid: number) {
  const all = tree(pid);
  const send = (sig: NodeJS.Signals) => {
    for (const p of all)
      try {
        if (alive(p)) process.kill(p, sig);
      } catch {
        /* gone */
      }
  };
  send("SIGTERM");
  setTimeout(() => send("SIGKILL"), 2000).unref?.();
}

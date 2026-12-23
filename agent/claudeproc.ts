// The Claude processes behind a T3 thread, and which account each one really runs on (rate-limit fallback,
// agent/fallback.ts). T3 keeps a thread's Claude process warm between turns, so a new turn after the switch to
// team-make still lands in the old process with team-immo's token. This finds that process (by the thread's
// Claude session id, from T3's provider log, which the process carries as --session-id / --resume), tells its
// account by the token in its environment (compared as a SHA-256 against ~/.config/claude-tokens/<abo>, never
// logged or kept) and can end it, so T3 starts a fresh one through the wrapper on the next turn.
import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";

export interface ClaudeProc {
  pid: number;
  /** The account its token belongs to, or null when the token is none of the known ones. */
  account: string | null;
}

export interface Procs {
  /** The Claude processes of one T3 thread (native id). */
  of(native: string): Promise<ClaudeProc[]>;
  kill(pid: number): void;
}

/** The accounts Jeff knows; no other token file is ever read. */
export const ACCOUNTS = ["team-immo", "team-make"];
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** The known accounts' tokens as SHA-256 → account. */
export function accountHashes(home: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const a of ACCOUNTS) {
    try {
      m.set(sha(readFileSync(join(home, ".config/claude-tokens", a), "utf8").replace(/\n+$/, "")), a);
    } catch {
      /* no token file for it */
    }
  }
  return m;
}

/** The account of a process, from the token in its environment (a `ps -E` command column). */
export function accountOf(command: string, hashes: Map<string, string>): string | null {
  const tok = command.match(/\bCLAUDE_CODE_OAUTH_TOKEN=(\S+)/)?.[1];
  return tok ? (hashes.get(sha(tok)) ?? null) : null;
}

/** T3's provider log of a thread: `mcp:abc` → events.mcp-abc.log. The last Claude session id in its tail. */
export function claudeSessionOf(native: string, logDir: string): string | null {
  const file = join(logDir, `events.${native.replace(/:/g, "-")}.log`);
  try {
    const size = statSync(file).size;
    const len = Math.min(size, 512 * 1024);
    const buf = Buffer.alloc(len);
    const fd = openSync(file, "r");
    try {
      readSync(fd, buf, 0, len, size - len);
    } finally {
      closeSync(fd);
    }
    const all = [...buf.toString("utf8").matchAll(/"session_id":"([0-9a-f-]{36})"/g)];
    return all.length ? all[all.length - 1][1] : null;
  } catch {
    return null;
  }
}

/** Parses `ps -E -axww -o pid=,command=`: the `claude …` processes whose arguments name the session, with the
 *  account their environment's token belongs to. */
export function parsePs(out: string, session: string, hashes: Map<string, string>): ClaudeProc[] {
  const procs: ClaudeProc[] = [];
  for (const line of out.split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(claude\s.*)$/);
    if (!m || !(m[2].includes(`--session-id=${session}`) || m[2].includes(`--resume=${session}`))) continue;
    procs.push({ pid: Number(m[1]), account: accountOf(m[2], hashes) });
  }
  return procs;
}

export function macProcs(o: { home: string; run: (bin: string, args: string[], o: { timeout?: number }) => Promise<string>; log?: (...a: unknown[]) => void }): Procs {
  const logDir = join(o.home, ".t3/userdata/logs/provider");
  return {
    async of(native) {
      const session = claudeSessionOf(native, logDir);
      if (!session) return [];
      const out = await o.run("/bin/ps", ["-E", "-axww", "-o", "pid=,command="], { timeout: 15_000 });
      return parsePs(out, session, accountHashes(o.home));
    },
    kill(pid) {
      try {
        process.kill(pid, "SIGTERM");
        o.log?.("fallback", "alten Claude-Prozess beendet", pid);
      } catch {
        /* already gone */
      }
    },
  };
}

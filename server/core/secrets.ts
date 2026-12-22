// The keys Jeff needs, read from 1Password (agent-op) by this process itself, all at once
// and in the background: the server answers right away, and a slow 1Password (it can take half a minute)
// no longer keeps the app on "server antwortet nicht". The values live only in this process's env; never
// in a file, argv or a log. A key that is already in the env (tests, a manual start) is kept.
import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { config } from "./config.ts";

/** Env var -> secret reference (op://vault/item/field), from `secrets` in config/jeff.json, e.g.
 *  JEFF_BUZZ_KEY (Jeff's Buzz key, reads), JEFF_BUZZ_USER_KEY (the user's own key, signs what they write),
 *  JEFF_OPENAI_KEY (GPT Live). The references are not secrets, but they stay out of the repo. */
const KEYS = (): Record<string, string> => config().secrets ?? {};
const AGENT_OP = process.env.JEFF_AGENT_OP ?? join(homedir(), ".local/bin/agent-op");

/** The HOME the 1Password CLI runs with. `op` looks for the desktop app's settings in
 *  ~/Library/Group Containers/2BUA8C4S2C.com.1password on every call; macOS guards that folder (data of other
 *  apps), and under launchd the open() blocks forever waiting for a consent nobody can give (21 Dec: every read
 *  hung until the timeout). A HOME of its own has no such folder; it only links `.config/agent-op` (where
 *  agent-op finds its token file) to the real one, so no secret is written anywhere. */
export function opHome(home = homedir(), dir = join(home, ".cache/jeff/op-home")) {
  const link = join(dir, ".config/agent-op");
  mkdirSync(join(dir, ".config"), { recursive: true });
  const exists = (() => {
    try {
      return lstatSync(link), true;
    } catch {
      return false;
    }
  })();
  if (!exists && existsSync(join(home, ".config/agent-op"))) symlinkSync(join(home, ".config/agent-op"), link);
  return dir;
}

/** Per try; a hung read used to block a pass for two minutes. The background retry covers a slow 1Password. */
export const READ_TIMEOUT_MS = 30_000;

const read = (ref: string) =>
  new Promise<string>((ok) => {
    let env = process.env;
    try {
      env = { ...process.env, HOME: opHome() };
    } catch {} // no own HOME (read-only disk): try with the real one
    // the reference (not a secret) is the only argument; the value comes back on stdout
    execFile(AGENT_OP, ["read", ref], { env, timeout: READ_TIMEOUT_MS, maxBuffer: 1 << 20 }, (err, out) => ok(err ? "" : String(out).trim()));
  });

/** One pass: loads every missing key in parallel; returns the names it loaded and those still missing. */
async function loadOnce(keys: Record<string, string>, reader: (ref: string) => Promise<string>) {
  const loaded: string[] = [];
  const missing: string[] = [];
  await Promise.all(
    Object.entries(keys)
      .filter(([env]) => !(process.env[env] ?? "").trim())
      .map(async ([env, ref]) => {
        const v = await reader(ref);
        if (v) (process.env[env] = v), loaded.push(env);
        else missing.push(env);
      }),
  );
  return { loaded, missing };
}

/** Retry waits after a failed pass, in ms: right after a reboot 1Password (keychain, network) is often not
 *  ready yet, and the server used to start without keys until someone restarted it. The last wait repeats. */
export const RETRY_MS = [15_000, 30_000, 60_000, 120_000, 300_000];

/** Loads every missing key; resolves after the first pass (a failed key stays empty for now). Keys still
 *  missing are retried in the background until they load; `onLoaded` gets the names of each later success. */
export async function loadSecrets(opts: { onLoaded?: (names: string[]) => void; read?: (ref: string) => Promise<string>; keys?: Record<string, string>; retryMs?: number[] } = {}) {
  const { onLoaded, read: reader = read, keys = KEYS(), retryMs = RETRY_MS } = opts;
  const first = await loadOnce(keys, reader);
  if (!first.missing.length) return;
  console.warn(`[secrets] not loaded from 1Password: ${first.missing.join(", ")}; retrying in the background`);
  let attempt = 0;
  const retry = async () => {
    const r = await loadOnce(keys, reader);
    if (r.loaded.length) {
      console.log(`[secrets] loaded on retry: ${r.loaded.join(", ")}`);
      onLoaded?.(r.loaded);
    }
    if (r.missing.length) setTimeout(retry, retryMs[Math.min(++attempt, retryMs.length - 1)]).unref?.();
  };
  setTimeout(retry, retryMs[0]).unref?.();
}

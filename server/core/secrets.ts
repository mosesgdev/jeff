// The keys Jeff needs, read from 1Password (agent-op, the Hermes vault) by this process itself, all at once
// and in the background: the server answers right away, and a slow 1Password (it can take half a minute)
// no longer keeps the app on "server antwortet nicht". The values live only in this process's env; never
// in a file, argv or a log. A key that is already in the env (tests, a manual start) is kept.
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const KEYS: Record<string, string> = {
  JEFF_BUZZ_KEY: "op://Hermes/<item>/credential", // Jeff's Buzz key (reads)
  JEFF_BUZZ_USER_KEY: "op://Hermes/<item>/credential", // Alex's own key (signs what he writes)
  JEFF_OPENAI_KEY: "op://Hermes/<item>/credential", // GPT Live ("OpenAI API Key")
};
const AGENT_OP = join(homedir(), ".local/bin/agent-op");

const read = (ref: string) =>
  new Promise<string>((ok) =>
    // the reference (not a secret) is the only argument; the value comes back on stdout
    execFile(AGENT_OP, ["read", ref], { timeout: 120_000, maxBuffer: 1 << 20 }, (err, out) => ok(err ? "" : String(out).trim())),
  );

/** Loads every missing key in parallel; resolves when all are in (or failed: that key stays empty). */
export async function loadSecrets() {
  await Promise.all(
    Object.entries(KEYS)
      .filter(([env]) => !(process.env[env] ?? "").trim())
      .map(async ([env, ref]) => {
        const v = await read(ref);
        if (v) process.env[env] = v;
        else console.warn(`[secrets] ${env} not loaded from 1Password`);
      }),
  );
}

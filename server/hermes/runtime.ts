// Runs small Python helpers with Hermes' own interpreter and modules, and mints gateway tickets.
//
// `hermes --print-runtime-command` prints the exact argv Hermes uses to start itself:
// [python, -I, -c, "<bootstrap>; runpy.run_module('hermes_cli.main', ...)"]. We keep the bootstrap
// and swap the final module call for runpy.run_path(<our script>), so the helper sees the same
// sys.path, HERMES_HOME handling and package versions as Hermes itself.
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { config, ROOT } from "../core/config.ts";

const run = promisify(execFile);
export const DEFAULT_PROFILE = "default";

const hermesBin = () => process.env.HERMES_BIN ?? config().hermes.bin?.replace(/^~/, homedir()) ?? join(homedir(), ".local", "bin", "hermes");

let bootstrap: string[] | null = null;
async function commandFor(script: string, args: string[]): Promise<string[]> {
  if (!bootstrap) {
    const { stdout } = await run(hermesBin(), ["--print-runtime-command"], { timeout: 30_000 });
    bootstrap = JSON.parse(stdout.trim()) as string[];
  }
  const argv = bootstrap.slice();
  const code = argv.pop()!;
  const swapped = code.replace(/runpy\.run_module\(\s*'hermes_cli\.main'[^)]*\)/, `runpy.run_path(${JSON.stringify(script)}, run_name='__main__')`);
  if (swapped === code) {
    bootstrap = null;
    throw new Error("Hermes changed its runtime command; update server/hermes/runtime.ts");
  }
  return [...argv, swapped, ...args];
}

/** ~/.hermes/profiles/<name>, or null for the default profile. Throws for an unknown name. */
export function profileHome(profile: string): string | null {
  if (profile === DEFAULT_PROFILE) return null;
  if (!/^[\w.-]+$/.test(profile)) throw new Error(`bad profile name ${profile}`);
  const home = join(process.env.HERMES_ROOT ?? join(homedir(), ".hermes"), "profiles", profile);
  if (!existsSync(home)) throw new Error(`unknown Hermes profile ${profile}`);
  return home;
}

const found = new Map<string, string | undefined>();
/** The profile whose store holds this session; undefined when none does. For records from before Jeff kept the profile
 *  (sessions of a Buzz bot): asked without it, Hermes' default profile answers not_found. */
export function profileOf(native: string): string | undefined {
  if (found.has(native)) return found.get(native);
  const root = process.env.HERMES_ROOT ?? join(homedir(), ".hermes");
  let names: string[] = [];
  try {
    names = readdirSync(join(root, "profiles"));
  } catch {
    /* no profiles */
  }
  const has = (file: string) => {
    if (!existsSync(file)) return false;
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(file, { readOnly: true });
      return !!db.prepare("SELECT 1 FROM sessions WHERE id = ?").get(native);
    } catch {
      return false;
    } finally {
      db?.close();
    }
  };
  const p = has(join(root, "state.db")) ? DEFAULT_PROFILE : names.find((n) => has(join(root, "profiles", n, "state.db")));
  found.set(native, p);
  return p;
}

/** Runs server/hermes/<name> with Hermes' Python; returns its last stdout line parsed as JSON. */
export async function hermesPython(name: string, args: string[] = [], profile = DEFAULT_PROFILE, timeout = 60_000): Promise<any> {
  const home = profileHome(profile);
  const [bin, ...rest] = await commandFor(join(ROOT, "server", "hermes", name), args);
  const { stdout } = await run(bin, rest, { timeout, env: home ? { ...process.env, HERMES_HOME: home } : process.env });
  return JSON.parse(stdout.trim().split("\n").pop() || "{}");
}

export type GatewayTarget = { url: string; protocols: string[]; profile?: string };

/** URL, subprotocols and a fresh single-use ticket for one profile's live gateway. */
export async function gatewayTarget(profile = DEFAULT_PROFILE): Promise<GatewayTarget> {
  const home = profileHome(profile);
  const t = await hermesPython("ticket.py", home ? [home] : [], profile, 30_000);
  if (t.error || !t.url) {
    bootstrap = null; // Hermes may have updated: resolve the runtime again next time
    throw new Error(t.error ?? "Hermes gave no gateway URL");
  }
  return t;
}

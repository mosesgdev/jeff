// The two states the check compares: the files as they are here, and the state that is live on the Jeff server.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { inScope, type Files } from "./scan.ts";

const ROOT = join(import.meta.dirname, "../..");
const git = (...a: string[]) => execFileSync("git", a, { cwd: ROOT, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] }).toString();
const commit = (ref: string, cwd: string) => {
  const r = spawnSync("git", ["rev-parse", "-q", "--verify", `${ref}^{commit}`], { cwd });
  return r.status === 0 ? r.stdout.toString().trim() : null;
};

/** The files here, committed or not (new ones too). */
export function here(): Files {
  const list = git("ls-files", "-z", "-co", "--exclude-standard", "--", "web/src", "ios").split("\0").filter(inScope);
  return new Map([...new Set(list)].filter((f) => existsSync(join(ROOT, f))).map((f) => [f, readFileSync(join(ROOT, f), "utf8")]));
}

export function at(sha: string): Files {
  const list = git("ls-tree", "-r", "-z", "--name-only", sha, "--", "web/src", "ios").split("\0").filter(inScope);
  const out = execFileSync("git", ["cat-file", "--batch"], { cwd: ROOT, input: list.map((f) => `${sha}:${f}\n`).join(""), maxBuffer: 1 << 28 });
  const files: Files = new Map();
  let p = 0;
  for (const f of list) {
    const nl = out.indexOf(10, p);
    const size = Number(out.subarray(p, nl).toString().split(" ")[2]);
    files.set(f, out.subarray(nl + 1, nl + 1 + size).toString("utf8"));
    p = nl + 1 + size + 1;
  }
  return files;
}

/** The commit to compare with. In the deploy's gate (JEFF_GATE=1) only the one scripts/deploy-mini1.sh read from the
 *  host counts, and without it this throws: the gate never passes on a guess. Elsewhere it may fall back, and says so.
 *  `root`: the repository to look in (the tests bring their own, this one's remotes differ per machine). */
export function liveCommit(env: NodeJS.ProcessEnv = process.env, root = ROOT): { sha: string; from: string } {
  const given = env.JEFF_LIVE_COMMIT?.trim();
  const sha = given && /^[0-9a-f]{40}$/.test(given) ? commit(given, root) : null;
  if (sha) return { sha, from: "live laut Deploy" };
  if (env.JEFF_GATE) throw new Error(`Der Stand, der live ist, war nicht zu ermitteln (JEFF_LIVE_COMMIT=${given || "leer"}). Ohne ihn kein Deploy.`);
  // on the server's own machine the deploy log is at hand
  const log = env.JEFF_DEPLOY_LOG ?? join(homedir(), ".jeff-deploys.log");
  const last = existsSync(log) ? readFileSync(log, "utf8").match(/ live [0-9a-f]{40}/g)?.at(-1)?.slice(6) : undefined;
  const logged = last ? commit(last, root) : null;
  if (logged) return { sha: logged, from: "live laut Protokoll auf dieser Maschine" };
  const main = commit("origin/main", root);
  if (main) return { sha: main, from: "origin/main, NICHT der Live-Stand (den kennt nur die Deploy-Sperre)" };
  throw new Error("Kein Vergleichsstand: weder JEFF_LIVE_COMMIT noch origin/main.");
}

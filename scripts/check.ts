// The gate before a deploy (scripts/deploy-mini1.sh runs it in a clean checkout of exactly the commit it is about to
// push): typecheck, build, unit tests, then the browser tests known to be stable, the session head first. Any red or
// hanging one ends it with exit 1, and nothing goes live. There is no switch to skip it.
// The unit tests include the spacing rules (scripts/spacing): no new violation against the commit that is live, which the
// deploy hands over (JEFF_LIVE_COMMIT, JEFF_GATE=1); without it they are red there. By hand they compare with origin/main.
// Run by hand: node scripts/check.ts (needs Google Chrome; headless, no window).
//
// A browser test has 2 minutes. buzz (51 tests, a new page each) takes ~85 s on Mini 1 and longer beside others: it has
// its own limit and starts first, so it does not trail behind the rest. So does stand (60 long chats, five side by side).
import { spawn } from "node:child_process";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const BROWSER = ["buzz", "stand", "kopf", "wege", "pille", "markieren", "ziehen", "kalender", "quote", "fokus", "koordinator", "bereich", "navbar", "narrow", "sessionmenu", "slash", "tree", "plan", "widget", "avatar", "livecall", "telefon", "gespraech", "wegwerf"];
const MIN = 60_000;
const LIMIT: Record<string, number> = { buzz: 5 * MIN, stand: 4 * MIN };

type Job = { name: string; cmd: string[]; limit: number };
const base: Job[] = [
  { name: "typecheck", cmd: ["pnpm", "-s", "typecheck"], limit: 2 * MIN },
  { name: "build", cmd: ["pnpm", "-s", "build"], limit: 3 * MIN },
  { name: "test", cmd: ["pnpm", "-s", "test"], limit: 3 * MIN },
];
const browser: Job[] = BROWSER.map((n) => {
  const limit = LIMIT[n] ?? 2 * MIN;
  return { name: `${n}.browser`, cmd: ["node", "--test", "--test-force-exit", `--test-timeout=${limit - 20_000}`, `web/test/${n}.browser.test.ts`], limit };
});

/** Runs one check; its output only shows when it is red. A hanging one is ended with everything it started. */
function run(j: Job): Promise<boolean> {
  const t0 = Date.now();
  return new Promise((done) => {
    const p = spawn(j.cmd[0], j.cmd.slice(1), { cwd: ROOT, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let late = false;
    let over = false;
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    const kill = () => {
      try {
        process.kill(-p.pid!, "SIGKILL");
      } catch {
        /* already gone */
      }
    };
    const timer = setTimeout(() => ((late = true), kill()), j.limit);
    const end = (ok: boolean) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      kill(); // a browser or server it left behind
      console.log(`${ok ? "✔" : "✖"} ${j.name} (${((Date.now() - t0) / 1000).toFixed(1)} s)${late ? `, nach ${j.limit / 1000} s abgebrochen` : ""}`);
      if (!ok) console.log(out.split("\n").slice(-60).join("\n"));
      done(ok);
    };
    p.on("error", (e) => ((out += e.message), end(false)));
    p.on("close", (code) => end(code === 0 && !late));
  });
}

/** `n` at a time, so the browser tests keep their timing; stops starting new ones after the first red. */
async function all(jobs: Job[], n: number): Promise<boolean> {
  const rest = [...jobs];
  let ok = true;
  await Promise.all(Array.from({ length: n }, async () => {
    for (let j; ok && (j = rest.shift()); ) if (!(await run(j))) ok = false;
  }));
  return ok;
}

const ok = (await all(base, 3)) && (await all(browser, 3));
console.log(ok ? "Prüfungen grün." : "Prüfungen ROT.");
process.exit(ok ? 0 : 1);

// How much of the subscriptions is used, for the Mac launcher's strip (mac/, DESIGN.md "Mac-Launcher").
//   GET /api/usage   { accounts: UsageAccount[] } (model.ts): the cache at once, never waiting for a source.
// A request starts a refresh when the cache is older than EVERY; `usage.changed` tells the launcher when it is in.
// Sources: Codex through `hermes usage`; the Claude accounts through the T3 agent on the MacBook, which reads the limits
// running sessions report and asks an account itself (one tiny model call, at most every 10 minutes) when none did
// (agent/usage.ts). That call can start a five-hour window, so a refresh only ever follows a request here, never a timer,
// and the launcher asks only while it is open. No token comes here.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { config, ROOT, type T3Host } from "../core/config.ts";
import { route } from "../core/http.ts";
import { publish } from "../core/live.ts";
import { merge, parseCodex, parseReading, resetPassed, view, type UsageReading } from "./model.ts";

const EVERY = 4 * 60_000;
/** After a passed reset the source is asked sooner, but not on every request. */
const RETRY = 60_000;

const readings: Record<string, UsageReading | undefined> = {};
let triedAt = 0;
let running = false;

function codex(): Promise<UsageReading | null> {
  const bin = config().hermes.bin ?? join(homedir(), ".local/bin/hermes");
  return new Promise((ok) =>
    execFile(bin, ["usage", "--provider", "openai-codex", "--json"], { timeout: 45_000, maxBuffer: 1 << 20 }, (err, out) => {
      try {
        ok(err ? null : parseCodex(JSON.parse(out)));
      } catch {
        ok(null);
      }
    }),
  );
}

async function claude(host: T3Host): Promise<Record<string, unknown>> {
  try {
    const file = isAbsolute(host.tokenFile) ? host.tokenFile : join(ROOT, host.tokenFile);
    const r = await fetch(host.url.replace(/\/$/, "") + "/usage", { headers: { Authorization: `Bearer ${readFileSync(file, "utf8").trim()}` }, signal: AbortSignal.timeout(30_000) });
    return r.ok ? (((await r.json()) as any).accounts ?? {}) : {};
  } catch {
    return {}; // the MacBook sleeps: the numbers age out (model.ts STALE_MS)
  }
}

const take = (id: string, r: UsageReading | null) => {
  if (r) readings[id] = merge(readings[id], r);
};

async function refresh() {
  if (running) return;
  running = true;
  triedAt = Date.now();
  const before = JSON.stringify(view(readings));
  // Each source for itself: a slow one never holds the other's number back.
  const tell = () => JSON.stringify(view(readings)) !== before && publish({ t: "usage.changed" });
  try {
    await Promise.all([
      codex().then((r) => (take("codex", r), tell())),
      ...(config().sessions?.t3 ?? []).map((h) =>
        claude(h).then((a) => {
          for (const id of ["team-immo", "team-make"]) take(id, parseReading(a[id]));
          tell();
        }),
      ),
    ]);
  } finally {
    running = false;
  }
}

export function usageRoutes() {
  route("GET", "/api/usage", () => {
    const age = Date.now() - triedAt;
    if (age > EVERY || (age > RETRY && Object.values(readings).some((r) => resetPassed(r)))) void refresh();
    return { accounts: view(readings) };
  });
}

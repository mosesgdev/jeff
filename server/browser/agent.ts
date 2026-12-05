// Agents drive the browser in Jeff's window through this queue:
//   agent tool → POST /api/browser/agent (bearer token from data/browser-agent.token)
//   → queue → the window gets it on the live stream (browser.cmd)
//   → Electron runs it (app/browser.cjs; risky steps ask Alex first)
//   → the window posts the result to /api/browser/result → the tool gets its answer.
// No new port; the token file is readable only by processes on this machine that can read data/.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { dataPath } from "../core/config.ts";
import { HttpError, need, route } from "../core/http.ts";
import { liveClients, publish } from "../core/live.ts";

export const ACTIONS = ["tabs", "read", "shot", "navigate", "open", "click", "type", "press", "scroll", "wait", "close"] as const;
type Action = (typeof ACTIONS)[number];

const TOKEN_FILE = dataPath("browser-agent.token");
function token(): string {
  if (!existsSync(TOKEN_FILE)) writeFileSync(TOKEN_FILE, randomBytes(24).toString("hex") + "\n", { mode: 0o600 });
  return readFileSync(TOKEN_FILE, "utf8").trim();
}

export function isAgentRequest(req: IncomingMessage) {
  const got = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  const want = token();
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

const waiting = new Map<string, { resolve: (v: unknown) => void; timer: ReturnType<typeof setTimeout> }>();

export function browserRoutes() {
  // The agent side. Token instead of Origin: it is a local process, not a page.
  route("POST", "/api/browser/agent", async (req) => {
    if (!isAgentRequest(req)) throw new HttpError(401, "bad token");
    const b = await req.body();
    const action = need(b.action, "action") as Action;
    if (!ACTIONS.includes(action)) throw new HttpError(400, `unknown action ${action}`);
    if (!liveClients()) throw new HttpError(503, "Jeff's window is not open");
    const id = randomBytes(8).toString("hex");
    const result = new Promise((resolve) => {
      // Confirmed steps wait for Alex: allow a few minutes before giving up.
      const timer = setTimeout(() => (waiting.delete(id), resolve({ ok: false, error: "timed out (window closed or no answer)" })), 5 * 60_000);
      waiting.set(id, { resolve, timer });
    });
    publish({ t: "browser.cmd", id, action, args: b.args ?? {} });
    return result;
  });

  // The window side (same origin as the page, so the normal guard applies).
  route("POST", "/api/browser/result", async (req) => {
    const b = await req.body();
    const w = waiting.get(need(b.id, "id"));
    if (!w) return { ok: false };
    clearTimeout(w.timer);
    waiting.delete(b.id);
    w.resolve(b.result ?? { ok: false });
    return { ok: true };
  });
}

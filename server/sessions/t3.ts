// T3 Code as a session harness. T3 runs on the MacBook behind scripts/t3-agent.ts (bearer token,
// reached from mini1 over the reverse tunnel). Its surface: GET <base> (list), GET <base>/watch (SSE
// "something changed"), POST <base>/start|send|stop. State comes from the list after each change.
import { readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { ROOT, type T3Host } from "../core/config.ts";
import type { Harness, SessionRecord, SessionState, StartRequest } from "./types.ts";

const STATES = new Set<SessionState>(["idle", "running", "waiting", "done", "failed"]);
// T3's "done" means the turn ended; in Jeff that is "replied" (closing is Alex's call).
const inJeff = (s: SessionState): SessionState => (s === "done" ? "replied" : s);

export class T3Harness implements Harness {
  readonly id: string;
  private host: T3Host;
  private up = false;
  private known = new Set<string>();
  private update: ((native: string, patch: Partial<SessionRecord>) => void) | null = null;

  constructor(host: T3Host) {
    this.host = host;
    this.id = `t3-${host.id}`;
    void this.watch();
  }

  online() {
    return this.up;
  }

  private base() {
    return this.host.url.replace(/\/$/, "");
  }
  private headers(): Record<string, string> {
    const file = isAbsolute(this.host.tokenFile) ? this.host.tokenFile : join(ROOT, this.host.tokenFile);
    return { Authorization: `Bearer ${readFileSync(file, "utf8").trim()}` };
  }

  private async post(path: string, body: unknown) {
    const r = await fetch(this.base() + path, { method: "POST", headers: { ...this.headers(), "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(150_000) }).catch(() => null);
    if (!r) throw new Error(`${this.host.label} ist nicht erreichbar`);
    const d: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
    return d;
  }

  /** Follows <base>/watch; on every change re-reads the list and reports our sessions' states. */
  private async watch() {
    let wait = 1000;
    for (;;) {
      try {
        const r = await fetch(this.base() + "/watch", { headers: this.headers() });
        if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
        this.up = true;
        wait = 1000;
        await this.refresh();
        const dec = new TextDecoder();
        let buf = "";
        for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
          buf += dec.decode(chunk, { stream: true });
          if (buf.includes("\n\n")) {
            buf = buf.slice(buf.lastIndexOf("\n\n") + 2);
            await this.refresh();
          }
        }
      } catch {
        /* MacBook asleep or tunnel down */
      }
      this.up = false;
      await new Promise((res) => setTimeout(res, wait).unref?.());
      wait = Math.min(60_000, wait * 2);
    }
  }

  private async refresh() {
    if (!this.update || !this.known.size) return;
    const r = await fetch(this.base(), { headers: this.headers(), signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (!r?.ok) return;
    const d = (await r.json()) as { sessions: { id: string; state: string; preview?: string; title?: string }[] };
    for (const s of d.sessions) {
      if (!this.known.has(s.id)) continue;
      const state = inJeff(STATES.has(s.state as SessionState) ? (s.state as SessionState) : "idle");
      // The list only carries a shortened last line; it goes into the Buzz thread when a turn ends.
      this.update(s.id, { state, ...(s.preview ? { preview: s.preview.slice(0, 200) } : {}), ...(state === "replied" && s.preview ? { lastAnswer: s.preview } : {}) } as Partial<SessionRecord>);
    }
  }

  bind(update: (native: string, patch: Partial<SessionRecord>) => void, natives: string[]) {
    this.update = update;
    natives.forEach((n) => this.known.add(n));
  }

  async start(req: StartRequest, update: (native: string, patch: Partial<SessionRecord>) => void) {
    this.update = update;
    if (!req.folder) throw new Error("Eine T3-Session braucht einen Ordner");
    const d = await this.post("/start", { folder: req.folder, title: req.title, prompt: req.prompt, ...(req.worktree ? { worktree: req.worktree } : {}) });
    if (typeof d.id !== "string" || !d.id) throw new Error(`${this.host.label} hat keine Session-Id zurückgegeben`);
    this.known.add(d.id);
    return { native: d.id };
  }

  async send(native: string, text: string) {
    await this.post("/send", { id: native, text });
  }

  async stop(native: string) {
    await this.post("/stop", { id: native });
  }
}

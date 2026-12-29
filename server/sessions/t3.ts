// T3 Code as a session harness. T3 runs on the MacBook behind scripts/t3-agent.ts (bearer token,
// reached from mini1 over the reverse tunnel). Its surface: GET <base> (list), GET <base>/watch (SSE
// "something changed"), POST <base>/start|send|stop. State comes from the list after each change.
import type { Found } from "../../web/src/lib/answerArtifacts.ts";
import type { Searched } from "../../agent/search.ts";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { ROOT, type T3Host } from "../core/config.ts";
import type { SecretAnswer, SessionAct } from "../../agent/types.ts";
import { isPlaceholder } from "./titles.ts";
import { btwFrame } from "../../web/src/lib/btw.ts";
import { t3ErrorText } from "../../web/src/lib/t3answer.ts";
import { APP_NOTE, stripAppNote, stripAppNoteJson } from "../../web/src/lib/appNote.ts";
import type { Harness, SessionRecord, SessionState, StartRequest, Upload } from "./types.ts";

/** A T3 project folder, short: the repository's name; T3's scratch folder is "Kein Projekt". */
export function whereOf(path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  if (/\/\.t3\/scratch(\/|$)/.test(path)) return "Kein Projekt";
  const m = path.match(/\/projects\/[^/]+\/([^/]+)/) ?? path.match(/\/\.t3\/worktrees\/([^/]+)/);
  return m?.[1] ?? path.replace(/\/$/, "").split("/").pop();
}

/** T3's placeholder titles, which say nothing about the thread. */
const GENERIC = /^(side chat|new thread|neuer thread|untitled)$/i;

const STATES = new Set<SessionState>(["idle", "running", "waiting", "done", "failed"]);
// T3's "done" means the turn ended; in Jeff that is "replied" (closing is Alex's call).
const inJeff = (s: SessionState): SessionState => (s === "done" ? "replied" : s);

export class T3Harness implements Harness {
  readonly id: string;
  private host: T3Host;
  private up = false;
  private known = new Set<string>();
  private update: ((native: string, patch: Partial<SessionRecord>) => void) | null = null;
  /** A T3 thread Jeff did not start, in a Bereich's repo: Jeff takes it into that Bereich (T3 is where Alex
   *  works, Jeff is where he looks). Returns true when it was taken. */
  private adopt: ((native: string, s: { title: string; state: SessionState; preview?: string; folder: string; updatedAt: number }) => boolean) | null = null;
  private pending = new Map<string, { request: string; kind: "approval" | "question" | "secret" } | null>();

  constructor(host: T3Host) {
    this.host = host;
    this.id = `t3-${host.id}`;
    void this.watch();
  }

  online() {
    return this.up;
  }

  get label() {
    return this.host.label;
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
    if (!this.update) return;
    const r = await fetch(this.base(), { headers: this.headers(), signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (!r?.ok) return;
    const d = (await r.json()) as { sessions: { id: string; state: string; preview?: string; title?: string; updatedAt?: number; project?: { path: string } | null; pending?: { request: string; kind: "approval" | "question" | "secret" } | null; parent?: string; side?: boolean; settled?: boolean; fallback?: { at: number; text: string } }[] };
    for (const s of d.sessions) {
      // The project's context goes behind the app's note (server/projects/page.ts): never in a preview or title.
      if (s.preview) s.preview = stripAppNote(s.preview);
      const state = inJeff(STATES.has(s.state as SessionState) ? (s.state as SessionState) : "idle");
      if (!this.known.has(s.id)) {
        // Working ones and those of the last 12 hours, so an old T3 history never floods the Bereich.
        const recent = state === "running" || state === "waiting" || (s.updatedAt ?? 0) > Date.now() - 12 * 3600_000;
        if (recent && s.project?.path && this.adopt?.(s.id, { title: s.title || "T3-Session", state, preview: s.preview, folder: s.project.path, updatedAt: s.updatedAt ?? Date.now() })) {
          this.known.add(s.id);
          // A thread named after its first words gets a short name like a generic one.
          void this.nameSide(s.id, s.title ?? "");
        }
        continue;
      }
      this.pending.set(s.id, s.pending ?? null);
      if (s.title && GENERIC.test(s.title)) void this.nameSide(s.id, s.title);
      // T3's own title counts once it changes (renamed in T3, or T3 named it): the title Jeff started it
      // with, or one Jeff has given it since, is never taken back from T3's list.
      const own = s.title && !GENERIC.test(s.title) ? s.title : null;
      const seen = this.titles.get(s.id);
      this.titles.set(s.id, own);
      const renamed = own && seen !== undefined && own !== seen;
      // What the card says comes from the transcript (the list has no last line): once per new answer or question.
      const key = `${state}:${s.updatedAt ?? 0}`;
      if ((state === "replied" || state === "waiting") && this.digested.get(s.id) !== key) {
        this.digested.set(s.id, key);
        void this.digest(s.id);
      }
      // The list only carries a shortened last line.
      const patch = { state, ...(renamed ? { title: own, titleSource: "llm" } : {}), where: whereOf(s.project?.path), ...(s.side && s.parent ? { parent: `${this.id}~${s.parent}`, side: true } : {}), ...(s.settled ? { settled: true } : {}), ...(s.updatedAt ? { activeAt: s.updatedAt } : {}), ...(s.preview ? { preview: s.preview.slice(0, 200) } : {}), ...(state === "replied" && s.preview ? { lastAnswer: s.preview } : {}), fallback: s.fallback ?? undefined } as Partial<SessionRecord>;
      // T3 sends its whole list on every change anywhere: only a thread whose line differs goes on. An
      // unchanged line still goes once a minute, so a record Jeff changed meanwhile (markRunning) settles
      // back to what T3 says; update() drops it when nothing differs.
      const sig = JSON.stringify(patch);
      const last = this.sent.get(s.id);
      if (last?.sig === sig && Date.now() - last.at < 60_000) continue;
      this.sent.set(s.id, { sig, at: Date.now() });
      this.update(s.id, patch);
    }
    void this.sweep(new Set(d.sessions.map((x) => x.id)));
  }

  private digested = new Map<string, string>();
  /** What refresh() last reported per thread (the patch as JSON). */
  private sent = new Map<string, { sig: string; at: number }>();
  private goneChecked = new Map<string, number>();
  private named = new Set<string>();
  /** T3's title per thread as last seen in its list. */
  private titles = new Map<string, string | null>();
  /** A short title for a first message (Hermes' title model, set by the registry). */
  namer: ((text: string) => Promise<string | null>) | null = null;
  /** Whether Jeff's record already has a real title (a model's or Alex's): then nothing is renamed. */
  hasName: (native: string) => boolean = () => false;

  /** Jeff's T3 sessions whose thread is missing from the list: archived once T3 itself says the thread is
   *  deleted (missing alone can mean old). Each is asked at most once an hour. */
  private async sweep(listed: Set<string>) {
    for (const id of this.known) {
      if (listed.has(id) || Date.now() - (this.goneChecked.get(id) ?? 0) < 3600_000) continue;
      this.goneChecked.set(id, Date.now());
      const d = await this.get(`/gone?id=${encodeURIComponent(id)}`).catch(() => null);
      // Deleted in T3, or archived there (archived threads leave T3's list too): archived in Jeff as well.
      if (d?.gone || d?.archived) this.update?.(id, { archived: true } as Partial<SessionRecord>);
    }
  }

  /** T3 names a side chat just "Side chat" (and some threads by their first words): Jeff names it by what
   *  Alex asked in it instead, first with his words, then with a short model title. Once per thread. */
  private async nameSide(native: string, title: string) {
    if (this.named.has(native) || this.hasName(native)) return;
    this.named.add(native);
    const d = await this.get(`/digest?id=${encodeURIComponent(native)}`).catch(() => null);
    const q = stripAppNote(String(d?.first ?? "")).replace(/\s+/g, " ").trim();
    if (!q) return;
    const generic = !title || GENERIC.test(title);
    if (!generic && !isPlaceholder(title, q)) return;
    if (generic) this.update?.(native, { title: q.length > 70 ? q.slice(0, 70).replace(/\s\S*$/, "") + " …" : q, titleSource: "derived" });
    const named = await this.namer?.(q);
    if (named) this.update?.(native, { title: named, titleSource: "llm" });
  }
  private asks = new Map<string, string>();

  /** T3's last words, its open question and a status line (PR, checks) into the session record. */
  private async digest(native: string) {
    try {
      const d = (await this.get(`/digest?id=${encodeURIComponent(native)}`)) as { last: string | null; ask: SessionRecord["ask"]; asks: number; secret?: { label: string; reason: string } | null };
      let note: string | null = null;
      const w = await this.work(native).catch(() => null);
      const pr = w?.pr;
      if (pr) note = `PR #${pr.number} · ${pr.draft ? "Entwurf" : pr.state === "MERGED" ? "gemergt" : pr.state === "CLOSED" ? "geschlossen" : "offen"}${pr.checks ? ` · ${pr.checks === "pass" ? "Checks grün" : pr.checks === "fail" ? "Checks rot" : "Checks laufen"}` : ""}`;
      else if (w?.branch) note = `Branch ${w.branch}${w.files?.length ? ` · ${w.files.length} Dateien geändert` : ""}`;
      // T3 keys an answer by the question's id; an older agent sends none, then its text.
      if (d.ask?.question) this.asks.set(native, d.ask.id ?? d.ask.question);
      else this.asks.delete(native);
      // A secret card: the Eingang says what T3 needs; the value itself is typed only in the session's card.
      const secret = d.secret ? `Braucht ein Secret: ${d.secret.label}${d.secret.reason ? ` · ${d.secret.reason}` : ""}`.slice(0, 400) : null;
      this.update?.(native, { ...(secret ? { preview: secret } : d.last ? { preview: d.last, lastAnswer: d.last } : {}), ask: d.asks === 1 && !secret ? d.ask : null, note } as Partial<SessionRecord>);
    } catch (e) {
      console.warn(`[t3] digest ${native}: ${(e as Error).message}`);
    }
  }

  bind(update: (native: string, patch: Partial<SessionRecord>) => void, natives: string[], adopt?: T3Harness["adopt"]) {
    this.update = update;
    this.adopt = adopt ?? null;
    natives.forEach((n) => this.known.add(n));
  }

  async start(req: StartRequest, update: (native: string, patch: Partial<SessionRecord>) => void) {
    this.update = update;
    if (!req.folder) throw new Error("Eine T3-Session braucht einen Ordner");
    const d = await this.post("/start", { folder: req.folder, title: req.title, prompt: req.context ? req.prompt + APP_NOTE + req.context : req.prompt, ...(req.worktree ? { worktree: req.worktree } : {}) });
    if (typeof d.id !== "string" || !d.id) throw new Error(`${this.host.label} hat keine Session-Id zurückgegeben`);
    this.known.add(d.id);
    // The model it really runs with (the agent falls back once when T3 does not offer the asked one, agent/model.ts).
    return { native: d.id, ...(typeof d.model === "string" && d.model ? { model: d.model } : {}) };
  }

  /** /btw and /branch through T3's own fork (the agent dispatches `thread.fork`; `side` = a side chat, as T3's
   *  "Side chat" button makes it), then `prompt` as the new thread's first message. T3 copies the thread
   *  itself; the original gets nothing. */
  async branch(native: string, o: { title: string; prompt?: string; side: boolean; area: string | null; from?: string }, update: (native: string, patch: Partial<SessionRecord>) => void) {
    this.update = update;
    const d = await this.post("/fork", { id: native, side: o.side, title: o.title });
    const id = typeof d.id === "string" ? d.id : "";
    if (!id) throw new Error(`${this.host.label} hat keine Session-Id zurückgegeben`);
    this.known.add(id);
    // Jeff named it already (from the question): no "Side chat" renaming.
    this.named.add(id);
    if (o.prompt?.trim()) await this.post("/send", { id, text: o.side ? btwFrame(o.from ?? o.title, o.prompt.trim()) : o.prompt });
    return { native: id, copied: true };
  }

  /** Files go to the MacBook first (T3's CLI takes no attachments); the message then names where they are,
   *  and T3's agent reads them from there like any file. */
  async send(native: string, text: string, _area?: string | null, files: Upload[] = [], context?: string | null) {
    const paths: string[] = [];
    for (const f of files) {
      const body = f.path ? await readFile(f.path) : Buffer.from(f.data, "base64");
      const r = await fetch(`${this.base()}/upload?name=${encodeURIComponent(f.name)}`, { method: "POST", headers: { ...this.headers(), "Content-Type": "application/octet-stream" }, body, signal: AbortSignal.timeout(300_000) }).catch(() => null);
      if (!r) throw new Error(`${this.host.label} ist nicht erreichbar`);
      const d: any = await r.json().catch(() => ({}));
      if (!r.ok || typeof d.path !== "string") throw new Error(d.error ?? `Anhang ${f.name}: HTTP ${r.status}`);
      paths.push(d.path);
    }
    const words = text.trim() || "Schau dir die angehängten Dateien an.";
    const msg = (paths.length ? `${words}\n\nAngehängt (auf diesem Mac, lies sie direkt):\n${paths.map((p) => `- ${p}`).join("\n")}` : words) + (context ? APP_NOTE + context : "");
    await this.post("/send", { id: native, text: msg });
  }

  async stop(native: string) {
    await this.post("/stop", { id: native });
  }

  /** A secret card counts as an approval here: nothing (a Buzz reply, a chat message) may answer it but the card. */
  waitingFor(native: string) {
    const k = this.pending.get(native)?.kind ?? null;
    return k === "secret" ? "approval" : k;
  }

  /** An approval: "allow"/"deny" (or Erlauben/Ablehnen); T3's open question gets the choice or the words as
   *  its answer; otherwise the words go in as the next message. */
  async answer(native: string, a: { choice?: string; text?: string }) {
    const p = this.pending.get(native);
    if (p?.kind === "secret") throw new Error("T3 wartet auf ein Secret: bitte in der Session-Karte eingeben");
    if (p?.kind === "approval" && a.choice) return void (await this.post("/approve", { id: native, request: p.request, decision: /^(allow|erlauben|ja|once|always)/i.test(a.choice) ? "allow" : "deny" }));
    const q = this.asks.get(native);
    if (p?.kind === "question" && q && (a.choice || a.text)) return void (await this.respond(native, p.request, { [q]: (a.text || a.choice)! }));
    await this.post("/send", { id: native, text: a.text ?? a.choice ?? "" });
  }

  /** A T3 question answered from Jeff: question id (or, from older clients, its text) -> chosen label(s) or
   *  own words. The agent maps a text key to the id. */
  async respond(native: string, request: string, answers: Record<string, string>) {
    await this.post("/respond", { id: native, request, answers }).catch((e: Error) => {
      throw new Error(t3ErrorText(e.message));
    });
  }

  /** Withdraws a message still waiting in the thread's queue. */
  async unqueue(native: string, run: string) {
    await this.post("/unqueue", { id: native, run });
  }

  /** Keeps T3's own view in step with Jeff's (done = settled, archived, seen). */
  async act(native: string, a: SessionAct) {
    await this.post("/act", { id: native, ...a });
  }

  /** A T3 secret card answered from Jeff. The value only passes through (never stored or logged here). */
  async secret(native: string, item: string, answer: SecretAnswer, vault?: unknown): Promise<{ vault?: { id: string } | { error: string } }> {
    const d = await this.post("/secret", { id: native, item, answer, ...(vault ? { vault } : {}) });
    return d.vault ? { vault: d.vault } : {};
  }

  async approve(native: string, request: string, decision: "allow" | "deny") {
    await this.post("/approve", { id: native, request, decision });
  }

  /** The thread's worktree: branch, changed files, PR (from the agent, which runs git and gh there). */
  /** The thread's last turns (Alex and the agent), for a voice call started from it (server/voice). An agent
   *  older than this answers none. */
  async turns(native: string): Promise<{ role: "user" | "assistant"; text: string }[]> {
    const d = (await this.get(`/digest?id=${encodeURIComponent(native)}&turns=1`)) as { turns?: { role: "user" | "assistant"; text: string }[] };
    return Array.isArray(d.turns) ? d.turns.map((t) => (t.role === "user" ? { ...t, text: stripAppNote(t.text) } : t)) : [];
  }

  /** Every artifact in the thread's answers, searched in full by the agent (server/projects/artifacts.ts). An agent
   *  older than that way answers 404 "not found": then null, and the caller reads the last turns as before. */
  async artifacts(native: string): Promise<Found[] | null> {
    const r = await fetch(this.base() + `/artifacts?id=${encodeURIComponent(native)}`, { headers: this.headers(), signal: AbortSignal.timeout(40_000) }).catch(() => null);
    if (!r) throw new Error(`${this.host.label} ist nicht erreichbar`);
    const d: any = await r.json().catch(() => ({}));
    if (r.status === 404 && d.v === undefined) return null;
    if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
    return Array.isArray(d.found) ? d.found : null;
  }

  /** The whole thread searched for terms by the agent (agent/search.ts), read-only. An agent older than that way: null. */
  async search(native: string, terms: string[]): Promise<(Searched & { complete: boolean }) | null> {
    const q = new URLSearchParams([["id", native], ...terms.map((t) => ["q", t])]);
    const r = await fetch(this.base() + `/search?${q}`, { headers: this.headers(), signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (!r) throw new Error(`${this.host.label} ist nicht erreichbar`);
    const d: any = await r.json().catch(() => ({}));
    if (r.status === 404 && d.v === undefined) return null;
    if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
    return d;
  }

  async work(native: string) {
    return this.get(`/work?id=${encodeURIComponent(native)}`);
  }

  /** The repositories on that machine (for starting a session outside a Bereich). */
  async repos() {
    return this.get("/repos");
  }

  /** Where a terminal for this session opens: the agent's /term WebSocket on the machine T3 runs on. */
  termTarget(native: string) {
    const base = this.base().replace(/\/sessions$/, "").replace(/^http/, "ws");
    return { url: `${base}/term?id=${encodeURIComponent(native)}`, headers: this.headers(), machine: this.host.label };
  }

  private async get(path: string) {
    const r = await fetch(this.base() + path, { headers: this.headers(), signal: AbortSignal.timeout(40_000) }).catch(() => null);
    if (!r) throw new Error(`${this.host.label} ist nicht erreichbar`);
    const d: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
    return d;
  }

  /** A file a thread shows, read on that machine (the agent serves known types from T3's folders only). */
  async pipeFile(path: string, res: import("node:http").ServerResponse, download = false) {
    const r = await fetch(this.base() + `/file?path=${encodeURIComponent(path)}`, { headers: this.headers(), signal: AbortSignal.timeout(60_000) }).catch(() => null);
    if (!r) throw new Error(`${this.host.label} ist nicht erreichbar`);
    if (!r.ok || !r.body) {
      res.writeHead(r.status === 404 ? 404 : 502, { "Content-Type": "text/plain; charset=utf-8" });
      return void res.end("nicht gefunden");
    }
    const type = r.headers.get("content-type") ?? "application/octet-stream";
    const name = path.split("/").pop() || "datei";
    // Never a page on Jeff's origin: HTML and SVG only as downloads, everything inline sandboxed and unsniffed.
    const dl = download || /^(text\/html|image\/svg)/.test(type);
    const h: Record<string, string> = {
      "Content-Type": type,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `${dl ? "attachment" : "inline"}; filename="${name.replace(/[^\x20-\x7e]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    };
    if (!dl && type !== "application/pdf") h["Content-Security-Policy"] = "sandbox";
    const len = r.headers.get("content-length");
    if (len) h["Content-Length"] = len;
    res.writeHead(200, h);
    try {
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
    } catch {
      /* closed */
    }
    res.end();
  }

  /** Streams one thread's events (snapshot, then items) to the page as SSE, until either side closes. */
  async pipeEvents(native: string, req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) {
    const ac = new AbortController();
    req.on("close", () => ac.abort());
    const r = await fetch(this.base() + `/events?id=${encodeURIComponent(native)}`, { headers: this.headers(), signal: ac.signal }).catch(() => null);
    if (!r?.ok || !r.body) throw new Error(`${this.host.label} ist nicht erreichbar`);
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    // Line by line, so the app's note (the project's context) leaves every message before the page or the iPhone
    // sees it; a partial line waits for its end.
    const dec = new TextDecoder();
    let buf = "";
    try {
      for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
        buf += dec.decode(chunk, { stream: true });
        const end = buf.lastIndexOf("\n");
        if (end < 0) continue;
        res.write(stripAppNoteJson(buf.slice(0, end + 1)));
        buf = buf.slice(end + 1);
      }
      if (buf) res.write(stripAppNoteJson(buf));
    } catch {
      /* closed */
    }
    res.end();
  }
}

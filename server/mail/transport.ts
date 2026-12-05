// How Jeff reaches Gmail. One interface, so the transport can change (direct Google OAuth later)
// without touching sync, store or pages. The first implementation is the Gmail REST API through
// `composio proxy` (Composio only holds the login).
//
// Rules carried over from the predecessor's design:
//  - at most MAX_PARALLEL CLI processes at once; background sync waits behind clicks and never
//    takes the last free slot,
//  - big bodies go through a temp file (mode 600), never the command line,
//  - every mailbox is checked against its expected address before the first write; a mismatch
//    locks that box (a wrong Composio account must never archive someone else's mail).
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { config, type Mailbox } from "../core/config.ts";

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type CallOpts = { method?: Method; query?: Record<string, string | number | boolean | string[] | undefined>; body?: unknown; bg?: boolean };

export class GmailError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(`Gmail ${code}: ${message}`.slice(0, 300));
    this.code = code;
  }
}

export interface MailTransport {
  /** One Gmail REST call for a mailbox (path relative to gmail/v1/users/me/). */
  call(box: Mailbox, path: string, o?: CallOpts): Promise<any>;
}

// ---- a fair queue: clicks first, background never takes the last slot ----
const MAX_PARALLEL = 4;
let running = 0;
let runningBg = 0;
const waiting: { bg: boolean; go: () => void }[] = [];
function pump() {
  while (running < MAX_PARALLEL && waiting.length) {
    let i = waiting.findIndex((w) => !w.bg);
    if (i < 0) i = runningBg < MAX_PARALLEL - 1 ? 0 : -1;
    if (i < 0) return;
    const w = waiting.splice(i, 1)[0];
    running++;
    if (w.bg) runningBg++;
    w.go();
  }
}
export async function inSlot<T>(fn: () => Promise<T>, bg = false): Promise<T> {
  await new Promise<void>((go) => (waiting.push({ bg, go }), pump()));
  try {
    return await fn();
  } finally {
    running--;
    if (bg) runningBg--;
    pump();
  }
}
export const queueState = () => ({ running, runningBg, waiting: waiting.length });

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me/";
export function gmailUrl(path: string, query?: CallOpts["query"]) {
  const u = new URL(path.replace(/^\/+/, ""), GMAIL);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v === undefined) continue;
    for (const x of Array.isArray(v) ? v : [v]) u.searchParams.append(k, String(x));
  }
  return u.toString();
}

export class ComposioTransport implements MailTransport {
  private bin(): string {
    const own = config().mail.composioBin?.replace(/^~/, homedir());
    return own ?? process.env.COMPOSIO_BIN ?? [join(homedir(), ".local", "bin", "composio"), join(homedir(), ".composio", "composio")].find(existsSync) ?? "composio";
  }

  async call(box: Mailbox, path: string, o: CallOpts = {}) {
    const method = o.method ?? "GET";
    const args = ["proxy", gmailUrl(path, o.query), "-t", "gmail", "--account", box.account, "--skip-connection-check", "-X", method];
    let dir: string | null = null;
    if (o.body !== undefined) {
      dir = await mkdtemp(join(tmpdir(), "jeff-mail-"));
      const f = join(dir, "body.json");
      await writeFile(f, typeof o.body === "string" ? o.body : JSON.stringify(o.body), { mode: 0o600 });
      args.push("-H", "content-type: application/json", "-d", `@${f}`);
    }
    try {
      const out = await inSlot(
        () =>
          new Promise<string>((resolve, reject) => {
            const p = execFile(this.bin(), args, { timeout: 90_000, maxBuffer: 256 * 1024 * 1024 }, (e, so, se) => (e && !so ? reject(new Error(String(se || e.message).slice(0, 300))) : resolve(so)));
            p.stdin?.end(); // the CLI waits for stdin when it is an open pipe
          }),
        o.bg,
      );
      return await this.parse(out);
    } finally {
      if (dir) void rm(dir, { recursive: true, force: true });
    }
  }

  private async parse(out: string) {
    const i = out.search(/[{[]/);
    if (i < 0) {
      if (!out.trim()) return {}; // 204
      throw new Error(`composio proxy gave no JSON: ${out.trim().slice(0, 200)}`);
    }
    let d: any = JSON.parse(out.slice(i));
    if (d?.storedInFile && d.outputFilePath) d = JSON.parse(await readFile(d.outputFilePath, "utf8"));
    if (d?.error && typeof d.error === "object" && "code" in d.error) throw new GmailError(Number(d.error.code), String(d.error.message ?? ""));
    return d;
  }
}

// ---- mailboxes and the address check ----
let transport: MailTransport = new ComposioTransport();
export const setTransport = (t: MailTransport) => void (transport = t);
export const mailboxes = () => config().mail.mailboxes.filter((m) => m.mode !== "hidden");
export function mailbox(id: string) {
  const b = config().mail.mailboxes.find((m) => m.id === id);
  if (!b) throw new Error(`unknown mailbox ${id}`);
  return b;
}

export type BoxCheck = { ok: boolean; email: string | null; historyId: string | null; at: string; error?: string };
const checks = new Map<string, BoxCheck>();
export const boxCheck = (id: string) => checks.get(id) ?? null;

/** Asks Gmail which address this account really is; anything but the configured one locks the box. */
export async function verifyBox(id: string): Promise<BoxCheck> {
  const b = mailbox(id);
  let c: BoxCheck;
  try {
    const p = await transport.call(b, "profile");
    const email = String(p.emailAddress ?? "").toLowerCase() || null;
    c = { ok: email === b.email.toLowerCase(), email, historyId: p.historyId ? String(p.historyId) : null, at: new Date().toISOString() };
    if (!c.ok) c.error = `account ${b.account} is ${email}, expected ${b.email}`;
  } catch (e: any) {
    c = { ok: false, email: null, historyId: null, at: new Date().toISOString(), error: String(e.message ?? e).slice(0, 300) };
  }
  checks.set(id, c);
  return c;
}

/** The call every module uses. Writes only after the box passed verifyBox. */
export async function gmail(id: string, path: string, o: CallOpts = {}) {
  if ((o.method ?? "GET") !== "GET") {
    const c = boxCheck(id) ?? (await verifyBox(id));
    if (!c.ok) throw new Error(`mailbox ${id} locked: ${c.error}`);
  }
  return transport.call(mailbox(id), path, o);
}

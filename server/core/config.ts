// Jeff's one config file (config/jeff.json, example: config/jeff.example.json) and the .env loader.
// Secrets never live in the config: it names env vars (JEFF_*) or files, and only the server reads them.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const DATA = process.env.JEFF_DATA ?? join(ROOT, "data");

/** A Bereich: one room of work or life. Its Buzz channel is the team's room, read by Jeff; sessions are
 *  private and never post there. */
export type Area = {
  id: string; label: string; logo?: string; color?: string; buzz?: { community: string; channel: string };
  /** Mail from these domains (or addresses) belongs here, whichever mailbox it arrived in. */
  mail?: string[];
  /** Where a T3 session in this Bereich runs (host id from sessions.t3, a folder there, optionally a fresh
   *  worktree off a ref). The browser only ever names the Bereich. */
  t3?: { host: string; folder: string; worktree?: string };
  /** Its folder in the Obsidian vaults (/ops is the source of truth), relative to ~/vaults, e.g.
   *  "mosesgdev/projekte/acme". Default: mosesgdev/projekte/<id or label> when that exists. */
  vault?: string;
};
export type Community = { id: string; label: string; relay: string; logo?: string };
export type Mailbox = { id: string; label: string; email: string; account: string; area: string; mode: "live" | "bundle" | "hidden" };
export type T3Host = { id: string; label: string; url: string; tokenFile: string };

export type Door = { host: string; login: string; socket: string };

export interface JeffConfig {
  /** buzz: the user's own Buzz pubkey (hex or npub); its profile picture is the user's face in Jeff. */
  user: { name: string; buzz?: string };
  agent: { name: string; avatar?: string };
  server: {
    host: string;
    port: number;
    /** The tailnet door for the iPhone (Tailscale Serve on this machine, tailnet only). host: the node's
     *  MagicDNS name; owner: the only tailnet login let in; url: what the phone uses (default https://host).
     *  doors: further doors, each a tailscaled of its own in another tailnet: its MagicDNS name, the one login let
     *  in there, and the unix socket (absolute path) the server opens for it; Serve's target is `unix:<socket>`. */
    tailnet?: { host: string; owner: string; url?: string; doors?: Door[] };
  };
  hermes: {
    /** Hermes API server (REST: sessions, models), e.g. http://127.0.0.1:8642. */
    baseUrl: string;
    /** Env var holding the Hermes API server key. */
    apiKeyEnv: string;
    /** The Hermes launcher (its Python mints gateway tickets). Default ~/.local/bin/hermes. */
    bin?: string;
  };
  areas: Area[];
  buzz: {
    communities: Community[];
    /** Env var with Jeff's own key (nsec or hex). Jeff reads Buzz with it; it never signs what Alex types. */
    keyEnv: string;
    /** Env var with Alex's own Buzz key (the account in user.buzz). Everything Alex writes in Jeff's Buzz
     * pages is signed with it. Without it (or if it is not user.buzz's key) Jeff's Buzz pages cannot send. */
    userKeyEnv?: string;
  };
  mail: { mailboxes: Mailbox[]; composioBin?: string; syncMs?: number };
  sessions?: { t3?: T3Host[] };
  /** Google calendars (through Composio) whose next appointments show beside Jeff and their Bereich. */
  calendar?: {
    calendars: { id: string; account?: string; area?: string }[];
    /** Kalender → Planen: the calendar Jeff writes its focus blocks into (default: the first of `calendars`), and the
     *  working day the plan view shows as free time (hours, default 8–19). */
    plan?: { calendar?: string; account?: string; workFrom?: number; workTo?: number };
  };
  /** Meetings: the Recall transcripts in a vault's calls/ folder (read-only). vault: its folder under ~/vaults;
   *  area: the Bereich a meeting goes to when no project and no Bereich name matches; me: the names that are the
   *  user in transcripts (besides user.name). */
  meetings?: { vault: string; area?: string; me?: string[] };
  /** Env var -> secret reference the server loads at startup with agent-op (server/core/secrets.ts), e.g.
   *  { "JEFF_BUZZ_KEY": "op://<vault>/<item>/credential" }. A var already in the environment wins. */
  secrets?: Record<string, string>;
  /** The WhatsApp service on this machine (Alex's own number). Off with enabled: false. */
  whatsapp?: { url?: string; tokenFile?: string; enabled?: boolean; /** Directories whose files may be sent by path (default ~/.hermes/cache). */ sendDirs?: string[] };
  /** Jeff's reply drafts for Eingang cards (server/eingang/replies.ts). model: the Hermes model they are written
   *  with (default the cheap one in replies.ts); enabled: false switches them off. */
  drafts?: { enabled?: boolean; model?: string };
  /** Push to the iPhone (server/notify/apns.ts): APNs token auth. keyId/teamId from the Apple developer account,
   *  topic = the app's bundle id; the .p8 key's PEM only in env `keyEnv` (default JEFF_APNS_KEY, via `secrets`).
   *  enabled: false switches it off. Without the key push stays off. */
  push?: { apns?: { enabled?: boolean; keyId: string; teamId: string; topic: string; keyEnv?: string } };
}

/** .env next to the repo root, without overriding what the environment already has. */
export function loadDotEnv(file = join(ROOT, ".env")) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

let cached: JeffConfig | null = null;
export function config(): JeffConfig {
  if (cached) return cached;
  loadDotEnv();
  const file = process.env.JEFF_CONFIG ?? [join(ROOT, "config", "jeff.json"), join(ROOT, "config", "jeff.example.json")].find(existsSync)!;
  const c = JSON.parse(readFileSync(file, "utf8")) as JeffConfig;
  c.server ??= { host: "127.0.0.1", port: 4410 };
  if (process.env.JEFF_PORT) c.server.port = Number(process.env.JEFF_PORT);
  c.areas ??= [];
  c.buzz ??= { communities: [], keyEnv: "JEFF_BUZZ_KEY" };
  c.buzz.userKeyEnv ??= "JEFF_BUZZ_USER_KEY";
  c.mail ??= { mailboxes: [] };
  return (cached = c);
}

export function dataPath(...parts: string[]) {
  const p = join(DATA, ...parts);
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  return p;
}

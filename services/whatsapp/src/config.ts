// Runtime configuration and the on-disk state directory.
//
//   WA_DATA          state dir (default ~/.local/share/jeff-whatsapp, the directory server/wab.ts reads `token` from)
//   WA_HOST/WA_PORT  listen address (default 127.0.0.1:4320, what server/wab.ts's WAB_URL points at; WA_PORT=0 = ephemeral)
//   WA_HISTORY_DAYS  how far back the first history sync is ingested (default 14)
//   WA_LOG           pino level of the Baileys logger (default warn)
//   WA_SEND_DIRS     directories (":"-separated) whose files /send may send by path (default ~/.hermes/cache)
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Config {
  data: string;
  authDir: string;
  mediaDir: string;
  avatarDir: string;
  uploadDir: string;
  dbFile: string;
  tokenFile: string;
  host: string;
  port: number;
  historyDays: number;
  logLevel: string;
  /** Files under these directories can be sent by path (src/sendfile.ts). */
  sendDirs: string[];
}

const num = (v: string | undefined, dflt: number): number => {
  if (v === undefined || v.trim() === "") return dflt;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : dflt;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const data = env.WA_DATA?.trim() || join(homedir(), ".local", "share", "jeff-whatsapp");
  return {
    data,
    authDir: join(data, "auth"),
    mediaDir: join(data, "media"),
    avatarDir: join(data, "avatars"),
    uploadDir: join(data, "uploads"),
    dbFile: join(data, "wa.db"),
    tokenFile: join(data, "token"),
    host: env.WA_HOST?.trim() || "127.0.0.1",
    port: num(env.WA_PORT, 4320),
    historyDays: num(env.WA_HISTORY_DAYS, 14),
    logLevel: env.WA_LOG?.trim() || "warn",
    sendDirs: (env.WA_SEND_DIRS ?? join(homedir(), ".hermes", "cache"))
      .split(":")
      .map((d) => d.trim().replace(/^~(?=\/|$)/, homedir()))
      .filter((d) => d.startsWith("/")),
  };
}

/** Creates the state dirs (0700: the session keys in auth/ are full access to the WhatsApp account). */
export function ensureDirs(cfg: Config): void {
  for (const d of [cfg.data, cfg.authDir, cfg.mediaDir, cfg.avatarDir, cfg.uploadDir]) {
    mkdirSync(d, { recursive: true, mode: 0o700 });
    chmodSync(d, 0o700);
  }
}

/** The bearer token (32 random bytes as hex, mode 0600), generated on first start. */
export function ensureToken(cfg: Config): string {
  if (existsSync(cfg.tokenFile)) {
    const t = readFileSync(cfg.tokenFile, "utf8").trim();
    if (t) {
      chmodSync(cfg.tokenFile, 0o600);
      return t;
    }
  }
  const t = randomBytes(32).toString("hex");
  writeFileSync(cfg.tokenFile, t + "\n", { mode: 0o600 });
  chmodSync(cfg.tokenFile, 0o600);
  return t;
}

export const log = (msg: string): void => {
  console.error(`[wa] ${msg}`);
};

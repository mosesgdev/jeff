// Apple Push (APNs) for the iPhone app: HTTP/2 to Apple with token auth (a .p8 key, ES256 JWT). The key
// comes from the environment only (config push.apns.keyEnv, loaded from 1Password by server/core/secrets.ts);
// without config or key, push is off and nothing is sent (the rest of the notification path still works).
import { connect, type ClientHttp2Session } from "node:http2";
import { createPrivateKey, randomUUID, sign } from "node:crypto";
import type { Notice } from "./rules.ts";

export type ApnsConfig = { enabled?: boolean; keyId: string; teamId: string; topic: string; keyEnv?: string };
export type ApnsEnv = "sandbox" | "production";

const HOST: Record<ApnsEnv, string> = { production: "https://api.push.apple.com", sandbox: "https://api.sandbox.push.apple.com" };

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** The provider token: ES256 over header.claims, valid for up to an hour (Apple wants 20–60 min reuse). */
export function providerToken(keyPem: string, keyId: string, teamId: string, now = Date.now()): string {
  const head = b64url(JSON.stringify({ alg: "ES256", kid: keyId }));
  const claims = b64url(JSON.stringify({ iss: teamId, iat: Math.floor(now / 1000) }));
  const sig = sign("sha256", Buffer.from(`${head}.${claims}`), { key: createPrivateKey(keyPem), dsaEncoding: "ieee-p1363" });
  return `${head}.${claims}.${b64url(sig)}`;
}

/** The push body: alert with Bereich as subtitle, the default sound, the badge, and where a tap leads. */
export function payload(n: Notice | null, badge: number): Record<string, unknown> {
  if (!n) return { aps: { badge } };
  // Category: what the notice offers (ios/Jeff/Core/Push.swift registers them): text reply, or Freigeben/Ablehnen.
  const category = n.act?.approve ? "JEFF_APPROVAL" : n.act?.reply ? "JEFF_REPLY" : undefined;
  return {
    aps: {
      alert: { title: n.title, ...(n.subtitle ? { subtitle: n.subtitle } : {}), body: n.body },
      ...(n.sound ? { sound: "default" } : {}),
      badge,
      // One group per session in the Notification Center.
      "thread-id": n.target.session ?? (n.target.item ? "eingang" : "jeff"),
      "interruption-level": n.level,
      ...(category ? { category } : {}),
      // Wakes the iPhone app briefly (it may be suspended): it tells the Apple Watch when "braucht dich" comes or
      // goes, so the complication's hat follows (ios/Jeff/Core/WatchBridge.swift). No second notice.
      "content-available": 1,
    },
    ...(n.act?.reply ? { reply: n.act.reply } : {}),
    ...(n.target.session ? { sessionId: n.target.session } : {}),
    // The device removes it once the server no longer lists it as open (clearPayload, GET /api/notify/open).
    noticeId: n.id,
    ...(n.target.item ? { itemId: n.target.item } : {}),
    ...(n.target.view ? { view: n.target.view } : {}),
  };
}

/** A silent push: the notices still open; the iPhone removes every other notice of Jeff's (ios Core/Push.swift). */
export function clearPayload(open: string[]): Record<string, unknown> {
  return { aps: { "content-available": 1 }, open };
}

export type SendResult = { token: string; status: number; reason?: string };

/** One finished attempt, for the log: no token, no content. */
export type Attempt = { id: string; attempt: number; of: number; status: number; reason?: string; last: boolean };

export type SendOpts = {
  /** The body, built anew for each attempt: a late one carries the badge and open list of now, not of then. */
  body: () => Record<string, unknown>;
  collapse?: string;
  type?: "alert" | "background";
  onAttempt?: (a: Attempt) => void;
};

type Tuning = {
  hosts: Record<ApnsEnv, string>;
  /** One attempt, connecting included. */
  timeoutMs: number;
  /** Waits before the second, third ... attempt; its length limits the attempts. */
  retryMs: number[];
  /** A connection without an answer for this long is pinged before use (a NAT or Apple may have dropped it silently). */
  idleMs: number;
  pingMs: number;
};
const TUNING: Tuning = { hosts: HOST, timeoutMs: 10_000, retryMs: [500, 5_000], idleMs: 30_000, pingMs: 3_000 };

type Conn = { s: ClientHttp2Session; okAt: number; error?: string; check?: Promise<boolean> };

/** What went wrong, short; a cancelled stream says why its connection fell. */
const errText = (e: unknown): string => {
  const { code, message, cause } = e as { code?: string; message?: string; cause?: unknown };
  return cause ? errText(cause) : (code ?? message ?? "unbekannt");
};

export class Apns {
  private conns = new Map<ApnsEnv, Conn>();
  private jwt: { token: string; at: number } | null = null;
  private c: ApnsConfig;
  private t: Tuning;
  constructor(c: ApnsConfig, tuning: Partial<Tuning> = {}) {
    this.c = c;
    this.t = { ...TUNING, ...tuning };
  }

  private key(): string | null {
    const raw = process.env[this.c.keyEnv ?? "JEFF_APNS_KEY"]?.trim();
    if (!raw) return null;
    // A key stored as one line (the PEM's newlines lost) is put back into shape.
    return raw.includes("\n") ? raw : raw.replace(/(-----BEGIN PRIVATE KEY-----)\s*/, "$1\n").replace(/\s*(-----END PRIVATE KEY-----)/, "\n$1");
  }

  ready(): boolean {
    return this.c.enabled !== false && !!this.c.keyId && !!this.c.teamId && !!this.c.topic && !!this.key();
  }

  private auth(): string {
    const now = Date.now();
    if (!this.jwt || now - this.jwt.at > 40 * 60_000) this.jwt = { token: providerToken(this.key()!, this.c.keyId, this.c.teamId, now), at: now };
    return this.jwt.token;
  }

  /** Throws this connection away (not a newer one that already took its place). */
  private drop(env: ApnsEnv, c: Conn) {
    if (this.conns.get(env) === c) this.conns.delete(env);
    c.s.destroy();
  }

  close() {
    for (const [env, c] of this.conns) this.drop(env, c);
  }

  /** The open connection, pinged first when it was quiet for a while; else a new one. */
  private async conn(env: ApnsEnv): Promise<Conn> {
    const cur = this.conns.get(env);
    if (cur && !cur.s.closed && !cur.s.destroyed) {
      if (Date.now() - cur.okAt < this.t.idleMs) return cur;
      // Sends side by side share one ping.
      cur.check ??= this.ping(cur).finally(() => (cur.check = undefined));
      if (await cur.check) return cur;
      this.drop(env, cur);
      return this.conn(env); // one of the others may have opened the new one already
    }
    const c: Conn = { s: connect(this.t.hosts[env]), okAt: Date.now() };
    c.s.on("error", (e) => ((c.error = errText(e)), this.drop(env, c)));
    c.s.on("close", () => this.drop(env, c));
    c.s.unref();
    this.conns.set(env, c);
    return c;
  }

  private ping(c: Conn): Promise<boolean> {
    return new Promise((ok) => {
      const timer = setTimeout(() => ok(false), this.t.pingMs);
      const end = (alive: boolean) => {
        clearTimeout(timer);
        if (alive) c.okAt = Date.now();
        ok(alive);
      };
      try {
        c.s.ping((e) => end(!e));
      } catch {
        end(false);
      }
    });
  }

  /** Sends one push to one device. No answer from Apple (status 0) or a 5xx: again on a new connection, a limited
   *  number of times and always with the same apns-id. A 4xx is Apple's answer and final. */
  async send(token: string, env: ApnsEnv, o: SendOpts): Promise<SendResult> {
    const id = randomUUID();
    const of = this.t.retryMs.length + 1;
    for (let attempt = 1; ; attempt++) {
      const r = await this.once(token, env, id, o);
      const last = attempt >= of || (r.status !== 0 && r.status < 500);
      o.onAttempt?.({ id, attempt, of, status: r.status, reason: r.reason, last });
      if (last) return r;
      await new Promise((ok) => setTimeout(ok, this.t.retryMs[attempt - 1]));
    }
  }

  private async once(token: string, env: ApnsEnv, id: string, o: SendOpts): Promise<SendResult> {
    const c = await this.conn(env);
    return new Promise((ok) => {
      let status = 0;
      let data = "";
      let error: string | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let over = false;
      const end = () => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        let reason: string | undefined;
        try {
          reason = data ? (JSON.parse(data) as { reason?: string }).reason : undefined;
        } catch {
          /* no body */
        }
        // A status that came counts, whatever happened to the stream after it: Apple has decided.
        if (status) c.okAt = Date.now();
        else reason = c.error ?? error ?? "Verbindung ohne Antwort geschlossen";
        if (!status || status >= 500) this.drop(env, c);
        ok({ token, status, reason });
      };
      try {
        const body = o.body();
        const type = o.type ?? "alert";
        const req = c.s.request({
          ":method": "POST",
          ":path": `/3/device/${token}`,
          authorization: `bearer ${this.auth()}`,
          "apns-id": id,
          "apns-topic": this.c.topic,
          "apns-push-type": type,
          "apns-priority": type === "alert" && (body.aps as { alert?: unknown })?.alert ? "10" : "5",
          ...(o.collapse ? { "apns-collapse-id": o.collapse.slice(0, 64) } : {}),
        });
        timer = setTimeout(() => ((error = `Timeout nach ${this.t.timeoutMs} ms`), end()), this.t.timeoutMs);
        req.on("response", (h) => (status = Number(h[":status"] ?? 0)));
        req.on("data", (d) => (data += d));
        req.on("error", (e) => ((error ??= errText(e)), end()));
        req.on("close", end);
        req.end(JSON.stringify(body));
      } catch (e) {
        error = errText(e);
        end();
      }
    });
  }
}

/** A token Apple says is gone for good (uninstalled, other environment): drop it. */
export const deadToken = (r: SendResult) => r.status === 410 || (r.status === 400 && (r.reason === "BadDeviceToken" || r.reason === "DeviceTokenNotForTopic"));

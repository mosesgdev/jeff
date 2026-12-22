// Apple Push (APNs) for the iPhone app: HTTP/2 to Apple with token auth (a .p8 key, ES256 JWT). The key
// comes from the environment only (config push.apns.keyEnv, loaded from 1Password by server/core/secrets.ts);
// without config or key, push is off and nothing is sent (the rest of the notification path still works).
import { connect, type ClientHttp2Session } from "node:http2";
import { createPrivateKey, sign } from "node:crypto";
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

export class Apns {
  private sessions = new Map<ApnsEnv, ClientHttp2Session>();
  private jwt: { token: string; at: number } | null = null;
  private c: ApnsConfig;
  constructor(c: ApnsConfig) {
    this.c = c;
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

  private conn(env: ApnsEnv): ClientHttp2Session {
    const cur = this.sessions.get(env);
    if (cur && !cur.closed && !cur.destroyed) return cur;
    const s = connect(HOST[env]);
    s.on("error", () => this.sessions.delete(env));
    s.on("close", () => this.sessions.delete(env));
    s.unref();
    this.sessions.set(env, s);
    return s;
  }

  send(token: string, env: ApnsEnv, body: Record<string, unknown>, collapse?: string, type: "alert" | "background" = "alert"): Promise<SendResult> {
    return new Promise((ok) => {
      let req;
      try {
        req = this.conn(env).request({
          ":method": "POST",
          ":path": `/3/device/${token}`,
          authorization: `bearer ${this.auth()}`,
          "apns-topic": this.c.topic,
          "apns-push-type": type,
          "apns-priority": type === "alert" && (body.aps as { alert?: unknown })?.alert ? "10" : "5",
          ...(collapse ? { "apns-collapse-id": collapse.slice(0, 64) } : {}),
        });
      } catch (e) {
        return ok({ token, status: 0, reason: (e as Error).message });
      }
      let status = 0;
      let data = "";
      req.setTimeout(15_000, () => req.close());
      req.on("response", (h) => (status = Number(h[":status"] ?? 0)));
      req.on("data", (c) => (data += c));
      req.on("error", (e) => ok({ token, status: 0, reason: e.message }));
      req.on("close", () => {
        let reason: string | undefined;
        try {
          reason = data ? (JSON.parse(data) as { reason?: string }).reason : undefined;
        } catch {
          /* no body */
        }
        ok({ token, status, reason });
      });
      req.end(JSON.stringify(body));
    });
  }
}

/** A token Apple says is gone for good (uninstalled, other environment): drop it. */
export const deadToken = (r: SendResult) => r.status === 410 || (r.status === 400 && (r.reason === "BadDeviceToken" || r.reason === "DeviceTokenNotForTopic"));

// /api/gw: the page's live line to Hermes. One upstream gateway socket per page socket, dialed with
// a fresh ticket (runtime.ts). Frames pass through unchanged, so the page speaks Hermes' JSON-RPC
// itself (the protocol Hermes Desktop uses); the only change is the display note on prompt.submit.
// ?profile=<name> picks the Hermes profile, ?area=<id> the Bereich named in the note.
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { appOrigins, refuse } from "../core/guard.ts";
import { config } from "../core/config.ts";
import { DEFAULT_PROFILE, gatewayTarget, profileHome } from "./runtime.ts";
import { contextDue, withNote } from "./note.ts";

const sockets = new Set<WebSocket>();
export const bridgeCount = () => sockets.size;

export function attachHermesBridge(server: Server, port: number) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname !== "/api/gw") return; // other upgrade handlers may take it
    const deny = (code: string) => (socket.write(`HTTP/1.1 ${code}\r\n\r\n`), socket.destroy());
    // A WebSocket must come from the app page: Origin is required here, not just allowed.
    if (!appOrigins(port).has(req.headers.origin ?? "") || refuse(req, port)) return deny("403 Forbidden");
    const profile = url.searchParams.get("profile") || DEFAULT_PROFILE;
    try {
      profileHome(profile);
    } catch {
      return deny("400 Bad Request");
    }
    const area = url.searchParams.get("area") ?? undefined;
    if (area && !config().areas.some((a) => a.id === area)) return deny("400 Bad Request");
    wss.handleUpgrade(req, socket, head, (page) => pipe(page, profile, area));
  });
}

async function pipe(page: WebSocket, profile: string, area?: string) {
  sockets.add(page);
  page.on("close", () => sockets.delete(page));
  // The page may speak before the gateway answers: hold those frames.
  const early: string[] = [];
  const hold = (d: WebSocket.RawData) => early.push(d.toString());
  page.on("message", hold);

  let hermes: WebSocket;
  try {
    const t = await gatewayTarget(profile);
    hermes = new WebSocket(t.url, t.protocols, { maxPayload: 64 * 1024 * 1024, perMessageDeflate: false });
  } catch (e: any) {
    page.close(1011, String(e?.message ?? e).slice(0, 120));
    return;
  }
  // The project's context goes once with a session's first message (server/projects/page.ts). The page resumes a
  // session by its stored id and then submits with the runtime id the gateway gave back: remember which is which.
  const resuming = new Map<string, string>(); // request id → stored session id
  const stored = new Map<string, string>(); // runtime session id → stored session id
  const due = (text: string, sid: string) => contextDue(stored.get(sid) ?? sid, text);
  const send = (s: string) => {
    if (s.includes('"session.resume"')) {
      try {
        const j = JSON.parse(s);
        if (j?.method === "session.resume" && j.id != null && typeof j.params?.session_id === "string") resuming.set(String(j.id), j.params.session_id);
      } catch {
        /* not ours to judge */
      }
    }
    return hermes.readyState === WebSocket.OPEN && hermes.send(withNote(s, area, due));
  };
  const heard = (s: string) => {
    if (!resuming.size || !s.includes('"session_id"')) return;
    try {
      const j = JSON.parse(s);
      const asked = j?.id != null ? resuming.get(String(j.id)) : undefined;
      if (!asked) return;
      resuming.delete(String(j.id));
      const rt = j.result?.session_id;
      if (typeof rt === "string" && rt !== asked) stored.set(rt, asked);
    } catch {
      /* not JSON */
    }
  };
  hermes.on("open", () => {
    page.off("message", hold);
    early.splice(0).forEach(send);
    page.on("message", (d) => send(d.toString()));
  });
  hermes.on("message", (d) => {
    const s = d.toString();
    heard(s);
    if (page.readyState === WebSocket.OPEN) page.send(s);
  });

  const closeBoth = (code?: number, reason = "") => {
    const ok = code && code >= 1000 && code < 5000 && code !== 1005 && code !== 1006;
    if (page.readyState <= WebSocket.OPEN) page.close(ok ? code : 1011, reason.slice(0, 120));
    if (hermes.readyState <= WebSocket.OPEN) hermes.close();
  };
  hermes.on("close", (code, reason) => closeBoth(code, reason.toString()));
  hermes.on("error", (e) => closeBoth(1011, e.message));
  page.on("close", () => hermes.readyState <= WebSocket.OPEN && hermes.close());
  page.on("error", () => hermes.close());
}

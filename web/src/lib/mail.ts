// Mail from the server's local copy (server/mail). The Eingang list (needs-you) stays fresh through
// the live stream (mail.changed).
import type { Reply } from "./drafts.ts";
import { useEffect, useState } from "react";
import { get, post } from "./api.ts";
import { onLive } from "./live.ts";

export type MailThread = {
  box: string; id: string; subject: string; last_at: number; last_from: string; last_addr: string; snippet: string;
  /** The Bereich, from who wrote (area mail domains), else the mailbox. */
  area?: string | null;
  msg_count: number; unread: number; starred: number; in_inbox: number; has_attach: number; labels: string; last_is_me: number;
  /** Eingang only: Jeff's reply draft (lib/drafts.ts). */
  draft?: string; reply?: Reply;
};
export type MailMessage = {
  id: string; at: number; from_name: string; from_addr: string; to_addrs: string; cc_addrs: string; reply_to: string | null; subject: string;
  body_text: string; labels: string; is_me: number; auto: number; has_html: number;
  attachments: { part: string; name: string; mime: string; size: number; cid: string | null }[];
};
export type JeffNote = { kind: "summary" | "draft"; text: string; at: string; stale: boolean };
export type JeffNotes = { summary?: JeffNote; draft?: JeffNote; working: ("summary" | "draft")[] };
export type OutFile = { name: string; mime: string; data: string };
export type SendMail = {
  to: string; cc?: string; bcc?: string; subject?: string; body: string; files?: OutFile[];
  /** A formatted draft as HTML (richtext.ts draftOut); the server sends it beside the plain body. */
  html?: string;
  reply?: { thread: string; all?: boolean; quote?: boolean };
  forward?: { thread: string; message: string; files?: boolean };
};
export type MailBox = { id: string; label: string; email: string; area: string; mode: string; ready: boolean; error: string | null; counts: { inbox: number; unread: number } | null };

/** Mail that needs Alex (the server's one rule) plus how many others only arrived. */
export function useMailEingang() {
  const [state, setState] = useState<{ items: MailThread[]; quiet: number; loaded: boolean }>({ items: [], quiet: 0, loaded: false });
  useEffect(() => {
    let alive = true;
    const load = () => get<{ items: MailThread[]; quiet: number }>("/api/mail/eingang").then((d) => alive && setState({ ...d, loaded: true })).catch(() => alive && setState((s) => ({ ...s, loaded: true })));
    load();
    const off = [onLive("mail.changed", load), onLive("live.open", load), onLive("eingang.draft", load)];
    return () => ((alive = false), off.forEach((f) => f()));
  }, []);
  return state;
}

export const mailStatus = () => get<MailBox[]>("/api/mail/status");
export const mailThreads = (q: { folder?: string; box?: string; q?: string; before?: number; area?: string }) =>
  get<MailThread[]>("/api/mail/threads?" + new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])));
export const mailThread = (box: string, id: string) => get<{ thread: MailThread; messages: MailMessage[]; jeff: JeffNotes }>(`/api/mail/${encodeURIComponent(box)}/thread/${encodeURIComponent(id)}`);
export const mailHtmlUrl = (box: string, message: string) => `/api/mail/${encodeURIComponent(box)}/html/${encodeURIComponent(message)}`;
export const setLabels = (box: string, thread: string, add: string[], remove: string[]) => post(`/api/mail/${encodeURIComponent(box)}/thread/${encodeURIComponent(thread)}/labels`, { add, remove });
export const mailSend = (box: string, m: SendMail) => post<{ ok: true; id: string | null; thread: string | null }>(`/api/mail/${encodeURIComponent(box)}/send`, m);
export const mailAttUrl = (box: string, message: string, part: string, inline = false) => `/api/mail/${encodeURIComponent(box)}/att/${encodeURIComponent(message)}/${encodeURIComponent(part)}${inline ? "?inline=1" : ""}`;
/** Jeff writes a summary or a reply draft (text only; it never sends). */
export const mailJeff = (box: string, thread: string, kind: "summary" | "draft", o: { hint?: string; mode?: "one" | "all" } = {}) => post<JeffNotes>(`/api/mail/${encodeURIComponent(box)}/thread/${encodeURIComponent(thread)}/jeff`, { kind, ...o });
export const mailJeffDrop = async (box: string, thread: string, kind: "summary" | "draft") => {
  const r = await fetch(`/api/mail/${encodeURIComponent(box)}/thread/${encodeURIComponent(thread)}/jeff/${kind}`, { method: "DELETE" });
  return (await r.json()) as JeffNotes;
};
export const setSenderArea = (addr: string, area: string | null) => post<{ key: string; area: string | null }>("/api/mail/sender-area", { addr, area });
export const mailSync = (box?: string) => post<MailBox[]>("/api/mail/sync", { box });

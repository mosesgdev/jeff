// Mail from the server's local copy (server/mail). The Eingang list (needs-you) stays fresh through
// the live stream (mail.changed).
import { useEffect, useState } from "react";
import { get, post } from "./api.ts";
import { onLive } from "./live.ts";

export type MailThread = {
  box: string; id: string; subject: string; last_at: number; last_from: string; last_addr: string; snippet: string;
  /** The Bereich, from who wrote (area mail domains), else the mailbox. */
  area?: string | null;
  msg_count: number; unread: number; starred: number; in_inbox: number; has_attach: number; labels: string; last_is_me: number;
};
export type MailMessage = {
  id: string; at: number; from_name: string; from_addr: string; to_addrs: string; cc_addrs: string; reply_to: string | null; subject: string;
  body_text: string; labels: string; is_me: number; auto: number; has_html: number;
  attachments: { part: string; name: string; mime: string; size: number }[];
};
export type MailBox = { id: string; label: string; email: string; area: string; mode: string; ready: boolean; error: string | null; counts: { inbox: number; unread: number } | null };

/** Mail that needs Alex (the server's one rule) plus how many others only arrived. */
export function useMailEingang() {
  const [state, setState] = useState<{ items: MailThread[]; quiet: number; loaded: boolean }>({ items: [], quiet: 0, loaded: false });
  useEffect(() => {
    let alive = true;
    const load = () => get<{ items: MailThread[]; quiet: number }>("/api/mail/eingang").then((d) => alive && setState({ ...d, loaded: true })).catch(() => alive && setState((s) => ({ ...s, loaded: true })));
    load();
    const off = [onLive("mail.changed", load), onLive("live.open", load)];
    return () => ((alive = false), off.forEach((f) => f()));
  }, []);
  return state;
}

export const mailStatus = () => get<MailBox[]>("/api/mail/status");
export const mailThreads = (q: { folder?: string; box?: string; q?: string; before?: number }) =>
  get<MailThread[]>("/api/mail/threads?" + new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])));
export const mailThread = (box: string, id: string) => get<{ thread: MailThread; messages: MailMessage[] }>(`/api/mail/${encodeURIComponent(box)}/thread/${encodeURIComponent(id)}`);
export const mailHtmlUrl = (box: string, message: string) => `/api/mail/${encodeURIComponent(box)}/html/${encodeURIComponent(message)}`;
export const setLabels = (box: string, thread: string, add: string[], remove: string[]) => post(`/api/mail/${encodeURIComponent(box)}/thread/${encodeURIComponent(thread)}/labels`, { add, remove });
export const mailReply = (box: string, thread: string, r: { to: string; cc: string; body: string }) => post(`/api/mail/${encodeURIComponent(box)}/thread/${encodeURIComponent(thread)}/reply`, r);
export const mailSync = (box?: string) => post<MailBox[]>("/api/mail/sync", { box });

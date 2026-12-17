// WhatsApp from the Jeff server (server/whatsapp): the chat list arrives on the live stream (wa.chats),
// a chat's messages are fetched when it opens and again when the stream says that chat changed (wa.chat).
import type { Reply } from "./drafts.ts";
import { useEffect, useState, useSyncExternalStore } from "react";
import { get, post } from "./api.ts";
import { onLive } from "./live.ts";

export type WaLast = { body: string; fromMe: boolean; type: string; author: string | null };
/** The newest unread group message that @-mentions Alex (server/whatsapp). */
export type WaMention = { id: string; at: number; author: string | null; body: string };
export type WaChat = { id: string; name: string; group: boolean; pinned: boolean; archived?: boolean; muted?: boolean; unread: number; markedUnread?: boolean; at: number; last: WaLast | null; mention?: WaMention | null; /** Jeff's reply draft (lib/drafts.ts). */ draft?: string; reply?: Reply };
export type WaReaction = { emoji: string; n: number; mine: boolean; who: string[] };
export type WaMsg = { id: string; at: number; fromMe: boolean; type: string; body: string; hasMedia: boolean; filename: string | null; author: string | null; authorId: string | null; quoted: { body: string; author: string } | null; pending?: boolean; reactions?: WaReaction[] };
export type WaState = { state: "ready" | "starting" | "needs_link" | "disconnected" | "down" | "off"; me: { id: string; name: string } | null; chats: WaChat[]; pins: string[] };

export const waAvatar = (id: string) => `/api/wa/avatar?id=${encodeURIComponent(id)}`;
export const waMedia = (id: string) => `/api/wa/media?id=${encodeURIComponent(id)}`;
/** Open = WhatsApp's own state: unread, or marked unread on the phone. */
export const isOpen = (c: WaChat) => c.unread > 0 || !!c.markedUnread;

let state: WaState | null = null;
const fns = new Set<() => void>();
const set = (s: WaState) => ((state = s), fns.forEach((f) => f()));
let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  onLive("wa.chats", (e) => set({ state: e.state, me: e.me, chats: e.chats, pins: e.pins }));
  get<WaState>("/api/wa/chats").then(set, () => set({ state: "down", me: null, chats: state?.chats ?? [], pins: state?.pins ?? [] }));
}
export function refreshWa() {
  get<WaState>("/api/wa/chats").then(set, () => set({ state: "down", me: null, chats: state?.chats ?? [], pins: state?.pins ?? [] }));
}

export function useWa(): WaState | null {
  return useSyncExternalStore(
    (f) => (wire(), fns.add(f), () => void fns.delete(f)),
    () => state,
  );
}

const cache = new Map<string, WaMsg[]>();
/** Messages of one chat, reloaded when the server says that chat changed. */
export function useWaMessages(id: string) {
  const [msgs, setMsgs] = useState<WaMsg[] | null>(() => cache.get(id) ?? null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let t: ReturnType<typeof setTimeout> | null = null;
    const load = () =>
      get<{ messages: WaMsg[] }>(`/api/wa/messages?id=${encodeURIComponent(id)}&limit=60`).then(
        (d) => alive && (cache.set(id, d.messages), setMsgs(d.messages), setError(null)),
        (e) => alive && setError(String(e.message ?? e)),
      );
    load();
    const off = onLive("wa.chat", (e) => e.id === id && (t && clearTimeout(t), (t = setTimeout(load, 250))));
    return () => {
      alive = false;
      off();
      if (t) clearTimeout(t);
    };
  }, [id]);
  return { msgs, error };
}

export const waApi = {
  send: (id: string, text: string) => post("/api/wa/send", { id, text }),
  seen: (id: string) => post("/api/wa/seen", { id }),
  react: (msg: string, emoji: string) => post("/api/wa/react", { id: msg, emoji }),
  /** Jeff's own pins, shown at once, then the server's list. */
  pin: (id: string, pinned: boolean) => {
    if (state) set({ ...state, pins: pinned ? [...state.pins, id] : state.pins.filter((x) => x !== id) });
    return post("/api/wa/pin", { id, pinned });
  },
  search: (q: string) => get<{ chats: WaChat[] }>(`/api/wa/search?q=${encodeURIComponent(q)}`).then((d) => d.chats),
};

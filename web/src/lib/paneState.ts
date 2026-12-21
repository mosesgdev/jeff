// What is open beside a session (ui/views/SessionPane.tsx), as plain data: kept per session in localStorage and
// brought back when the session opens again. Pure, so the rules (what comes forward, Vollbild, Esc) are tested in Node.
import { isDevice, type DeviceId } from "./viewport.ts";
import type { DocRef } from "../ui/views/chat/Rich.tsx";

export type PaneKind = "browser" | "terminal" | "doc" | "session";
/** `btw`: the side question open beside the session (/btw): its session id, "" = a new one not asked yet.
 *  `vp`: the browser pane's device size (lib/viewport.ts), kept per session.
 *  `full`: Browser-Vollbild (⌘⇧↩): the pane takes the whole content area, the chat (head and composer included) is
 *  hidden, not removed, so a half-written message stays. Kept per session; it ends when the pane closes. */
export type PaneState = { show: PaneKind | null; url: string | null; term: boolean; doc: DocRef | null; btw: string | null; n: number; vp: DeviceId; full: boolean };
export const EMPTY: PaneState = { show: null, url: null, term: false, doc: null, btw: null, n: 0, vp: "desktop", full: false };
const isDoc = (d: unknown): d is DocRef => !!d && typeof d === "object" && ["path", "src", "download"].every((k) => typeof (d as Record<string, unknown>)[k] === "string");

/** What comes forward when the pane in front closes: the side question, the document, the browser, the terminal, or nothing. */
export const next = (c: PaneState): PaneKind | null => (c.btw !== null ? "session" : c.doc ? "doc" : c.url ? "browser" : c.term ? "terminal" : null);

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const ls = (): Store | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};
export const paneKey = (sid: string) => `jeff-pane:${sid}`;

export function loadPane(sid: string, st: Store | null = ls()): PaneState {
  try {
    const v = JSON.parse(st?.getItem(paneKey(sid)) ?? "null");
    if (v && typeof v === "object") {
      const p: PaneState = { ...EMPTY, show: v.show ?? null, url: typeof v.url === "string" ? v.url : null, term: !!v.term, doc: isDoc(v.doc) ? v.doc : null, btw: typeof v.btw === "string" ? v.btw : null, vp: isDevice(v.vp) ? v.vp : "desktop", full: v.full === true };
      const q = (p.show === "doc" && !p.doc) || (p.show === "session" && p.btw === null) ? { ...p, show: next(p) } : p;
      return q.show ? q : { ...q, full: false };
    }
  } catch {
    /* storage blocked */
  }
  return EMPTY;
}

export function savePane(sid: string, p: PaneState, st: Store | null = ls()) {
  try {
    // The device size outlives a closed pane: the next browser beside this session opens in it again.
    if (!p.show && p.vp === "desktop") st?.removeItem(paneKey(sid));
    else st?.setItem(paneKey(sid), JSON.stringify({ show: p.show, url: p.url, term: p.term, doc: p.doc, btw: p.btw, vp: p.vp, full: !!p.show && p.full }));
  } catch {
    /* a convenience */
  }
}

/** That pane closed; the one next in line (document, browser, terminal) comes forward. Closing a pane ends Vollbild. */
export function shut(c: PaneState, k: PaneKind): PaneState {
  const o = k === "browser" ? { ...c, url: null } : k === "terminal" ? { ...c, term: false } : k === "session" ? { ...c, btw: null } : { ...c, doc: null };
  return { ...o, show: next(o), full: false };
}

/** ⌘⇧↩ / the toolbar button: Vollbild on or off, only while a pane is open. */
export const toggleFull = (c: PaneState): PaneState => (c.show ? { ...c, full: !c.full } : c);

/** What Esc does beside a session, in this binding order: annotate mode ends, then Vollbild, then the pane closes. In
 *  the terminal Esc belongs to the shell (vim, less): there the app only keeps the thread pane from seeing it.
 *  `null`: not ours (a menu, a dialog or a field outside the pane handles it). */
export function escStep(p: PaneState, at: { annotating: boolean; inPopover: boolean; inTerminal: boolean; handled: boolean; inMenu: boolean; inFieldOutsidePane: boolean }): "annotate" | "shell" | "full" | "close" | null {
  if (!p.show) return null;
  if (p.show === "browser" && at.annotating && !at.inPopover) return "annotate";
  if (at.inTerminal) return "shell";
  if (at.handled || at.inMenu || at.inFieldOutsidePane) return null;
  return p.full ? "full" : "close";
}

/** ⌘⇧↩ (Ctrl+Shift+Enter off the Mac). */
export const isFullKey = (e: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) => e.key === "Enter" && e.shiftKey && !e.altKey && (e.metaKey || e.ctrlKey);

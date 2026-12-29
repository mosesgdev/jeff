// What is beside a session in its Nebenbereich (ui/views/SessionPane.tsx), as plain data. Pure, so the rules (what
// comes forward, Vollbild, Esc, the hotkeys) are tested in Node.
// Nothing opens by itself (Alex, 21 Dec, "wie T3"): the contents (the browser's page, a document, a side question, the
// device size) are kept per session in localStorage, but the area comes back closed, and a running terminal never
// survives a reload. Closing only hides: the contents stay, a terminal keeps running while the session is open.
import { isDevice, type DeviceId } from "./viewport.ts";
import type { DocRef } from "../ui/views/chat/Rich.tsx";

export type PaneKind = "unter" | "browser" | "terminal" | "artefakte" | "doc" | "session";
/** The three sections of the switch, in its order; artifacts, documents and side questions join it only while they exist. */
export const SECTIONS = ["unter", "browser", "terminal"] as const;
export type Section = (typeof SECTIONS)[number];
/** ⌥⌘U, ⌥⌘B, ⌥⌘T (by e.code: ⌥ changes e.key on a Mac). Checked against the shell's menu: ⌥⌘R restarts, ⌥⌘I is the
 *  developer tools, ⌘⇧S, ⌘D, ⌃1–⌃4 and Esc are taken elsewhere. */
export const SECTION_KEYS: Record<Section, string> = { unter: "⌥⌘U", browser: "⌥⌘B", terminal: "⌥⌘T" };
export const SECTION_NAMES: Record<Section, string> = { unter: "Unter-Sessions", browser: "Browser", terminal: "Terminal" };
export function sectionKey(e: { code?: string; key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): Section | null {
  if (!(e.metaKey || e.ctrlKey) || !e.altKey || e.shiftKey || (e.metaKey && e.ctrlKey)) return null;
  const c = e.code ?? `Key${e.key.toUpperCase()}`;
  return c === "KeyU" ? "unter" : c === "KeyB" ? "browser" : c === "KeyT" ? "terminal" : null;
}
/** `btw`: the side question open beside the session (/btw): its session id, "" = a new one not asked yet.
 *  `vp`: the browser pane's device size (lib/viewport.ts), kept per session.
 *  `full`: Browser-Vollbild (⌘⇧↩): the pane takes the whole content area, the chat (head and composer included) is
 *  hidden, not removed, so a half-written message stays. It ends when the area closes. */
export type PaneState = { show: PaneKind | null; url: string | null; term: boolean; doc: DocRef | null; btw: string | null; n: number; vp: DeviceId; full: boolean };
export const EMPTY: PaneState = { show: null, url: null, term: false, doc: null, btw: null, n: 0, vp: "desktop", full: false };
const isDoc = (d: unknown): d is DocRef => !!d && typeof d === "object" && ["path", "src", "download"].every((k) => typeof (d as Record<string, unknown>)[k] === "string");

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
      // closed, whatever was in front last time; the terminal was a shell of that visit
      return { ...EMPTY, url: typeof v.url === "string" ? v.url : null, doc: isDoc(v.doc) ? v.doc : null, btw: typeof v.btw === "string" ? v.btw : null, vp: isDevice(v.vp) ? v.vp : "desktop" };
    }
  } catch {
    /* storage blocked */
  }
  return EMPTY;
}

export function savePane(sid: string, p: PaneState, st: Store | null = ls()) {
  try {
    // The device size outlives a closed pane: the next browser beside this session opens in it again.
    if (!p.url && !p.doc && p.btw === null && p.vp === "desktop") st?.removeItem(paneKey(sid));
    else st?.setItem(paneKey(sid), JSON.stringify({ url: p.url, doc: p.doc, btw: p.btw, vp: p.vp }));
  } catch {
    /* a convenience */
  }
}

/** That content ends (a side question dropped or taken over, the browser handed to the Browser page): it is gone and
 *  the area closes; nothing else comes forward by itself. Ends Vollbild. */
export function shut(c: PaneState, k: PaneKind): PaneState {
  const o = k === "browser" ? { ...c, url: null } : k === "terminal" ? { ...c, term: false } : k === "session" ? { ...c, btw: null } : k === "doc" ? { ...c, doc: null } : c;
  return { ...o, show: null, full: false };
}

/** Close (×, Esc, a click beside the sheet): the area hides, everything in it stays. */
export const hide = (c: PaneState): PaneState => (c.show ? { ...c, show: null, full: false } : c);

/** That section in front (opening the area), from the switch or the menu. */
export function showSection(c: PaneState, k: PaneKind): PaneState {
  if (k === "browser") return { ...c, show: "browser", url: c.url ?? "https://www.google.com/", n: c.url ? c.n : c.n + 1 };
  if (k === "terminal") return { ...c, show: "terminal", term: true };
  if (k === "doc") return c.doc ? { ...c, show: "doc" } : c;
  if (k === "session") return c.btw !== null ? { ...c, show: "session" } : c;
  if (k === "artefakte") return { ...c, show: "artefakte" };
  return { ...c, show: "unter" };
}

/** The hotkey or the header button: that section, or closed when it is already in front. */
export const toggleSection = (c: PaneState, k: PaneKind): PaneState => (c.show === k ? hide(c) : showSection(c, k));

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

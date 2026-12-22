// Alex's Buzz sidebar: the order he keeps in Buzz Desktop (workspaces, favorites, mutes, sort, filter), read
// from and written to Buzz through the server (server/buzz/sidebar). Jeff keeps no copy of its own.
// What Buzz keeps only on the device (card height, unreads first, folded cards) Jeff keeps only here, in
// localStorage. Pure helpers below (cards, rows) are tested in buzzSidebar.test.ts.
import { useEffect, useState } from "react";
import { get, post } from "./api.ts";
import { onLive } from "./live.ts";

export type SortMode = "alpha" | "recent";
export type FilterMode = "all" | "unreads" | "active";
export type Workspace = { id: string; name: string; icon?: string; order: number };
export type SidebarPrefs = {
  sections: Workspace[];
  assignments: Record<string, string>;
  sectionOrder?: string[];
  starred: string[];
  muted: string[];
  sort?: Record<string, string>;
  filters?: Record<string, FilterMode>;
  activeWindowSeconds?: Record<string, number>;
};
export type SidebarState = { prefs: SidebarPrefs | null; error: string | null; writable: boolean; pending: boolean; note?: string | null; loaded: boolean; cardOrder: string[] };
export type SidebarOp =
  | { op: "move"; channelId: string; sectionId?: string; createSection?: { id: string; name: string; icon?: string }; starred?: boolean }
  | { op: "adoptStars"; channelIds: string[] }
  | { op: "create"; id: string; name: string; icon?: string; position?: "first" }
  | { op: "remove"; sectionId: string }
  | { op: "rename"; sectionId: string; name?: string; icon?: string | null; expectedName?: string }
  | { op: "order"; keys: string[] }
  | { op: "mute"; channelId: string; muted: boolean }
  | { op: "sort"; group: string; mode: SortMode }
  | { op: "filter"; group: string; mode: FilterMode; activeWindowSeconds?: number | null };

const path = (c: string) => `/api/buzz/${encodeURIComponent(c)}/sidebar`;
export const buzzSidebar = (c: string) => get<SidebarState>(path(c));
export const buzzSidebarDo = (c: string, op: SidebarOp) => post<SidebarState>(path(c), op);

/** The sidebar of one community, kept current from the live stream (a change in Buzz Desktop shows here). */
export function useBuzzSidebar(c: string | null) {
  const [s, setS] = useState<SidebarState | null>(null);
  useEffect(() => {
    if (!c) return;
    let alive = true;
    const load = () => buzzSidebar(c).then((x) => alive && setS(x), (e) => alive && setS((o) => ({ ...(o ?? { prefs: null, writable: false, pending: false, loaded: true, cardOrder: [] }), error: String(e.message ?? e) })));
    load();
    const offs = [onLive("buzz.sidebar", (e) => e.community === c && load()), onLive("live.open", load), onLive("buzz.status", load)];
    return () => ((alive = false), offs.forEach((f) => f()));
  }, [c]);
  return [s, setS] as const;
}

// ---------------------------------------------------------------- the cards

export type Row = { id: string; name: string; dm: boolean; unread: number; lastAt: number; needs?: boolean };
/** Buzz's card keys: "starred", "channels", "dms" and "group:<workspace id>" (sidebar-sections.ts). */
export type Card = { key: string; title: string; icon?: string; workspace?: Workspace; rows: Row[]; hidden: number };
/** Where a card's sort and filter are saved: a workspace's under "section:<id>", the others under their key. */
export const prefKey = (card: string) => (card.startsWith("group:") ? `section:${card.slice(6)}` : card);
export const DAY = 86_400;
export const DEFAULT_ACTIVE_WINDOW = 30 * DAY;

/** The card a conversation lives in (Buzz: starred first, then its live workspace, then its home). */
export function homeOf(row: { id: string; dm: boolean }, p: SidebarPrefs | null, pins: Set<string>): string {
  if (p ? p.starred.includes(row.id) : pins.has(row.id)) return "starred";
  const ws = p?.assignments[row.id];
  if (ws && p!.sections.some((s) => s.id === ws)) return `group:${ws}`;
  return row.dm ? "dms" : "channels";
}

/** Cards in Buzz's order, with their rows sorted and filtered as saved; `open` stays visible through a filter.
 *  `pins`: Jeff's old local pins, shown as favorites until Alex changes his favorites in Jeff the first time. */
export function buildCards(rows: Row[], p: SidebarPrefs | null, cardOrder: string[], o: { open?: string | null; pins?: Set<string>; unreadsFirst?: (card: string) => boolean; muted?: Set<string>; now?: number }): Card[] {
  const pins = p?.starred.length ? new Set<string>() : (o.pins ?? new Set());
  const effective: SidebarPrefs | null = p && pins.size ? { ...p, starred: [...pins] } : p;
  const order = (cardOrder.length ? cardOrder : ["starred", "channels", "dms"]).filter((k) => k === "starred" || k === "channels" || k === "dms" || (k.startsWith("group:") && p?.sections.some((s) => s.id === k.slice(6))));
  const by = new Map<string, Row[]>(order.map((k) => [k, []]));
  for (const r of rows) by.get(homeOf(r, effective ?? null, pins))?.push(r);
  const now = o.now ?? Date.now() / 1000;
  const muted = o.muted ?? new Set(p?.muted ?? []);
  return order.map((key) => {
    const ws = key.startsWith("group:") ? p!.sections.find((s) => s.id === key.slice(6)) : undefined;
    const pk = prefKey(key);
    const sort = (p?.sort?.[pk] ?? "alpha") === "recent" ? "recent" : "alpha";
    const filter = p?.filters?.[pk] ?? "all";
    const window = p?.activeWindowSeconds?.[pk] ?? DEFAULT_ACTIVE_WINDOW;
    let list = [...(by.get(key) ?? [])].sort(sort === "recent" ? (a, b) => b.lastAt - a.lastAt || a.name.localeCompare(b.name, "de") : (a, b) => a.name.localeCompare(b.name, "de", { sensitivity: "base" }));
    const all = list.length;
    if (filter === "unreads") list = list.filter((r) => (r.unread > 0 && !muted.has(r.id)) || r.id === o.open);
    else if (filter === "active") list = list.filter((r) => r.lastAt >= now - window || r.id === o.open);
    // Unreads first (Buzz: on unless turned off for the card), each group keeping the card's order; the open
    // conversation keeps its place.
    if (o.unreadsFirst?.(key) ?? true) {
      const wait = (r: Row) => r.unread > 0 && !muted.has(r.id) && r.id !== o.open;
      list = [...list.filter(wait), ...list.filter((r) => !wait(r))];
    }
    const title = key === "starred" ? "Favoriten" : key === "channels" ? "Kanäle" : key === "dms" ? "Direktnachrichten" : ws!.name;
    return { key, title, icon: ws?.icon, workspace: ws, rows: list, hidden: all - list.length };
  });
}

/** The full saved card order with `key` moved before `before` (or to the end); keys Jeff does not draw
 *  (pages, solo, forums) keep their slots (Buzz's mergeSidebarOrder does the same for hidden cards). */
export function moveCard(full: string[], key: string, before: string | null): string[] {
  const without = full.filter((k) => k !== key);
  const at = before ? without.indexOf(before) : -1;
  if (at < 0) return [...without, key];
  without.splice(at, 0, key);
  return without;
}

/** One step up or down among the cards Jeff shows, as a full saved order. */
export function stepCard(full: string[], shown: string[], key: string, dir: -1 | 1): string[] | null {
  const i = shown.indexOf(key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= shown.length) return null;
  return dir < 0 ? moveCard(full, key, shown[j]) : moveCard(full, key, shown[j + 1] ?? null);
}

// ---------------------------------------------------------------- device-only view state (as Buzz)

export type ViewState = { folded: Record<string, true>; size: Record<string, number>; unreadsFirstOff: Record<string, true> };
const VIEW_KEY = "jeff.buzz.view";
/** Buzz's default card height in rows (SidebarCardResize.tsx DEFAULT_SIZE). */
export const DEFAULT_ROWS = 7;
export const ALL_ROWS = 10_000;
export function readView(): ViewState {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "null");
    return { folded: v?.folded ?? {}, size: v?.size ?? {}, unreadsFirstOff: v?.unreadsFirstOff ?? {} };
  } catch {
    return { folded: {}, size: {}, unreadsFirstOff: {} };
  }
}
export function writeView(v: ViewState) {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify(v));
  } catch {
    /* private window: the view resets next time */
  }
}

/** Jeff's old pins (before Buzz favorites), "community|channel". Read only; cleared once adopted. */
export const PIN_KEY = "jeff.buzz.pins";
export function readPins(c: string): Set<string> {
  try {
    const all = JSON.parse(localStorage.getItem(PIN_KEY) ?? "[]") as string[];
    return new Set(all.filter((k) => k.startsWith(c + "|")).map((k) => k.slice(c.length + 1)));
  } catch {
    return new Set();
  }
}
export function dropPins(c: string) {
  try {
    const all = JSON.parse(localStorage.getItem(PIN_KEY) ?? "[]") as string[];
    const rest = all.filter((k) => !k.startsWith(c + "|"));
    if (rest.length) localStorage.setItem(PIN_KEY, JSON.stringify(rest));
    else localStorage.removeItem(PIN_KEY);
  } catch {}
}

/** A new workspace id as Buzz makes it (features/solo/NewWorkspace.tsx: a random UUID). */
export const newWorkspaceId = () => crypto.randomUUID();

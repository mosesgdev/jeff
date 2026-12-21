// What Alex did with Eingang items: done (and how), later, the chosen option, edits to a draft, thumbs,
// and the one toast with its 8-second undo. The server keeps it (/api/eingang/state) and tells every open
// window of a change (live "eingang.changed"), so all windows and devices show the same state. localStorage
// is only a fast first paint until the server's copy has loaded.
// Sending is off in this version: a send is held 8 s (undo), then recorded as "not sent" (see commit()).
import { decideProposal } from "../../lib/ops.ts";
import { waApi } from "../../lib/whatsapp.ts";
import { useSyncExternalStore } from "react";
import { answerSession, reopenSession, sessionNow } from "../../lib/sessions.ts";
import { onLive } from "../../lib/live.ts";
import { get, post } from "../../lib/api.ts";
import { clock, toastText, type Done, type DoneKind, type Item } from "./model.ts";

export interface Work {
  session: string | null;
  area?: string;
  title: string;
  t0: number;
  need?: boolean;
  finished?: boolean;
  error?: string;
}
/** One line in the Fokus margin thread. `chg` = the change it made (undo), `offer` = "Als Session weiterführen". */
export interface FMsg {
  r: "u" | "j";
  t: string;
  chg?: number;
  offer?: boolean;
  err?: boolean;
  /** When it was said (ms), for the card's comment line ("Du · jetzt"). */
  at?: number;
  /** Said through Steuern on the card (shown there as a comment with the @Jeff token). */
  steer?: boolean;
}
export type { Change } from "../../lib/steer.ts";
import type { Change } from "../../lib/steer.ts";
export interface Fx {
  /** Jeff's side chat for this item (a Hermes session, "s:<id>"). */
  chat?: string;
  msgs: FMsg[];
  ch: Change[];
  busy?: boolean;
  conf?: { title: string; area?: string } | null;
}
export interface ItemState {
  done?: Done;
  /** When it was done (ms); done items fall away two days after this. */
  doneAt?: number;
  /** Hidden until (ms). */
  later?: number;
  opt?: number | null;
  thumb?: "up" | "dn";
  /** Edited draft text (mail, chat, comment) or list lines (bullets, update). */
  text?: string;
  lines?: string[];
  /** The item as it was when done, so it can be shown and reopened after its source moved on. */
  snap?: Item;
  work?: Work;
  /** Finished in a session; the result is back for Alex to look at. */
  wdone?: boolean;
  /** The session that last worked on it ("Session ansehen"). */
  lastSession?: string;
  /** Field values changed in Fokus (ticket, calendar): label → new value. */
  rows?: Record<string, string>;
  fx?: Fx;
}
export interface ToastState {
  id: string;
  kind: DoneKind | "later" | "work" | "info";
  text: string;
  t0: number;
  noUndo?: boolean;
  jeff?: boolean;
  /** An inline link after the text ("Öffnen", "Ansehen"). */
  link?: { label: string; run: () => void };
  /** Undo for this toast when it is not a held action (a started session). */
  onUndo?: () => void;
}

const KEY = "jeff.eingang.v1";
type State = { items: Record<string, ItemState>; toast: ToastState | null };
const load = (): State => {
  let items: Record<string, ItemState> = {};
  try {
    items = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    // Earlier builds showed example items ("ex:…") and remembered a switch for them; both are gone.
    localStorage.removeItem("jeff.eingang.examples");
  } catch {
    /* defaults */
  }
  const old = Object.keys(items).filter((k) => k.startsWith("ex:"));
  if (old.length) {
    for (const k of old) delete items[k];
    try {
      localStorage.setItem(KEY, JSON.stringify(items));
    } catch {
      /* stays until the next save */
    }
  }
  // Done items older than two days and expired "later" marks fall away.
  const cutoff = Date.now() - 2 * 86_400_000;
  for (const [k, v] of Object.entries(items)) {
    if (v.later && v.later < Date.now()) delete v.later;
    if (v.done && (v.doneAt ?? Date.now()) < cutoff && !v.work) delete items[k];
  }
  return { items, toast: null };
};
let state: State = load();
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
let saveT = 0;
const dirty = new Set<string>();
let loaded = false;
const save = () => {
  clearTimeout(saveT);
  saveT = window.setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state.items));
    } catch {
      /* storage full: the server still has it */
    }
    if (!loaded) return; // pushed once the server's copy is in
    const ids = [...dirty];
    dirty.clear();
    if (ids.length) post("/api/eingang/state", { from: ME, items: Object.fromEntries(ids.map((id) => [id, state.items[id] ?? null])) }).catch(() => ids.forEach((id) => dirty.add(id)));
  }, 200);
};
/** This window, so it can skip its own changes when the server echoes them. */
const ME = Math.random().toString(36).slice(2);
/** A change from another window or device. Items this window is still about to save keep its version. */
onLive("eingang.changed", (e) => {
  if (e.from === ME || !loaded) return;
  const items = { ...state.items };
  for (const [id, v] of Object.entries((e.items ?? {}) as Record<string, ItemState | null>)) {
    if (dirty.has(id)) continue;
    if (v === null) delete items[id];
    else items[id] = v;
  }
  state = { ...state, items };
  emit();
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
  } catch {
    /* first paint only */
  }
});
/** After a reconnect (the server restarted, the laptop slept) the server's copy is read again. */
onLive("live.open", () => {
  if (loaded) void sync(false);
});
/** The server's copy wins for every item it knows; items only this page has (older builds) go up. */
const sync = (first: boolean) =>
  get<{ items: Record<string, ItemState> }>("/api/eingang/state").then((r) => {
    if (!first) {
      const items = { ...r.items };
      for (const id of dirty) if (state.items[id]) items[id] = state.items[id];
      state = { ...state, items };
      emit();
      return;
    }
    const local = state.items;
    for (const id of Object.keys(local)) if (!(id in r.items)) dirty.add(id);
    const items = { ...local, ...r.items };
    const cutoff = Date.now() - 2 * 86_400_000;
    for (const [k, v] of Object.entries(items))
      if (v.done && (v.doneAt ?? Date.now()) < cutoff && !v.work) {
        delete items[k];
        dirty.add(k);
      }
    state = { ...state, items };
    loaded = true;
    emit();
    save();
  });
sync(true).catch(() => {
  loaded = true;
});

export const useEin = () => useSyncExternalStore(subscribe, () => state);
export const stOf = (id: string): ItemState => state.items[id] ?? {};
export function patch(id: string, p: Partial<ItemState>) {
  state = { ...state, items: { ...state.items, [id]: { ...stOf(id), ...p } } };
  dirty.add(id);
  emit();
  save();
}
/* ---------- toast with undo ---------- */
let timer = 0;
let pending: { it: Item; kind: DoneKind | "later"; prev: ItemState } | null = null;
let onFinal: ((it: Item, kind: DoneKind) => void) | null = null;
/** Called when a held action becomes final (after 8 s or when the next action starts). */
export const setOnFinal = (f: typeof onFinal) => void (onFinal = f);

function showToast(t: ToastState | null, ms = 8000) {
  clearTimeout(timer);
  state = { ...state, toast: t };
  emit();
  if (t) timer = window.setTimeout(t.kind === "info" ? () => showToast(null) : commit, ms);
}
export const info = (text: string, ms = 4000) => showToast({ id: "info", kind: "info", text, t0: Date.now(), noUndo: true }, ms);
/** A toast for something that already happened (a session started, Jeff finished). */
export function notice(t: Omit<ToastState, "t0">, ms = 8000) {
  commit();
  clearTimeout(timer);
  state = { ...state, toast: { ...t, t0: Date.now() } };
  emit();
  timer = window.setTimeout(() => {
    if (state.toast?.t0 && state.toast.kind === t.kind) {
      state = { ...state, toast: null };
      emit();
    }
  }, ms);
}

/** A reply Alex typed on a card (Buzz as his own account, mail from his mailbox): the item is done at
 *  once, the reply leaves after 8 s unless he undoes it. On failure the item comes back with the reason. */
export function holdReply(it: Item, label: string, run: () => Promise<unknown>) {
  const prev = stOf(it.id);
  patch(it.id, { done: { kind: "act", at: clock() }, doneAt: Date.now(), snap: it });
  const t = window.setTimeout(
    () =>
      void run().catch((e) => {
        patch(it.id, { done: prev.done, doneAt: prev.doneAt });
        info(`Nicht gesendet: ${e?.message ?? e}`, 8000);
      }),
    8000,
  );
  notice({ id: it.id, kind: "act", text: label, onUndo: () => (clearTimeout(t), patch(it.id, { done: prev.done, doneAt: prev.doneAt })) });
}

/** Done (main action or put away) or later, held with undo. */
export function act(it: Item, kind: DoneKind | "later") {
  commit();
  const prev = stOf(it.id);
  pending = { it, kind, prev };
  const at = clock();
  if (kind === "later") {
    const t = new Date();
    t.setDate(t.getDate() + 1);
    t.setHours(8, 0, 0, 0);
    patch(it.id, { later: t.getTime() });
  } else {
    const decided = it.body.k === "decision" ? it.body.options[prev.opt ?? -1]?.label : undefined;
    patch(it.id, { done: { kind, at, decided, held: kind === "act" && it.sends ? true : undefined }, doneAt: Date.now(), snap: it });
  }
  showToast({ id: it.id, kind, text: toastText(it, kind, prev.opt ?? null), t0: Date.now() });
}

/** The held action becomes final. Sends stay inert in this version; an approval goes to its session. */
export function commit() {
  clearTimeout(timer);
  const p = pending;
  pending = null;
  if (state.toast && state.toast.kind !== "info") {
    state = { ...state, toast: null };
    emit();
  }
  if (!p || p.kind === "later") return;
  const { it, kind } = p;
  if (kind === "act" && it.body.k === "decision" && it.body.answer === "approval" && it.session) {
    const opt = it.body.options[stOf(it.id).opt ?? -1];
    if (opt?.value === "once" || opt?.value === "deny")
      answerSession(it.session, { choice: opt.value }).catch((e) => {
        patch(it.id, { done: undefined });
        info(`Hat nicht geklappt: ${e?.message ?? e}`);
      });
  }
  if (kind === "act" && it.body.k === "decision" && it.body.answer === "choice" && it.session) {
    const opt = it.body.options[stOf(it.id).opt ?? -1];
    if (opt?.value)
      answerSession(it.session, { text: opt.value }).catch((e) => {
        patch(it.id, { done: undefined });
        info(`Hat nicht geklappt: ${e?.message ?? e}`);
      });
  }
  if (kind === "act" && it.body.k === "decision" && it.body.answer === "proposal" && it.body.proposal) {
    const opt = it.body.options[stOf(it.id).opt ?? -1];
    if (opt?.value === "accept" || opt?.value === "drop")
      decideProposal(it.body.proposal, opt.value === "accept").catch((e) => {
        patch(it.id, { done: undefined });
        info(`Hat nicht geklappt: ${e?.message ?? e}`);
      });
  }
  if (kind === "act" && it.body.k === "decision" && it.body.answer === "wa-send" && it.body.outbox) {
    const opt = it.body.options[stOf(it.id).opt ?? -1];
    if (opt?.value === "send" || opt?.value === "drop")
      waApi.decide(it.body.outbox, opt.value === "send").then(
        () => opt.value === "send" && info(`Gesendet an ${it.where ?? "WhatsApp"}.`),
        (e) => {
          patch(it.id, { done: undefined });
          info(`Nicht gesendet: ${e?.message ?? e}`, 8000);
        },
      );
  }
  // Putting a session's answer away only clears the card (Alex, 07.12.): the session stays open in its
  // Bereich until he closes it there. A newer answer comes back as a new card.
  if (kind === "act" && it.sends) info("Nicht gesendet: Senden ist in dieser Version noch aus.");
  onFinal?.(it, kind);
}

/** Undo the held action (the toast's "Rückgängig"). */
export function undo() {
  const own = state.toast?.onUndo;
  if (own) {
    clearTimeout(timer);
    state = { ...state, toast: null };
    emit();
    own();
    return null;
  }
  clearTimeout(timer);
  const p = pending;
  pending = null;
  state = { ...state, toast: null };
  if (p) (state = { ...state, items: { ...state.items, [p.it.id]: p.prev } }), dirty.add(p.it.id);
  emit();
  save();
  return p?.it.id ?? null;
}
/** An item that stands for a session's answer (see fromSession): its done is the session's own. */
const isAnswer = (it: Item) => !!it.session && /^ses:.*:r\d+$/.test(it.id);

export function reopen(id: string) {
  if (pending?.it.id === id) return undo();
  const s = stOf(id);
  // Reopening the answer of a session that was closed (cards used to close it) reopens the session; it
  // comes back as a fresh item, so this one goes. An open session's card just comes back.
  if (s.snap && isAnswer(s.snap) && sessionNow(s.snap.session!)?.state === "done") {
    reopenSession(s.snap.session!).catch((e) => info(`Hat nicht geklappt: ${e?.message ?? e}`));
    state = { ...state, items: Object.fromEntries(Object.entries(state.items).filter(([k]) => k !== id)) };
    dirty.add(id);
    emit();
    save();
    return null;
  }
  patch(id, { done: undefined, opt: s.done?.decided ? null : s.opt, work: s.done?.session ? undefined : s.work });
  return id;
}
export const unsnoozeAll = () => {
  const items = { ...state.items };
  for (const k of Object.keys(items)) if (items[k].later) items[k] = { ...items[k], later: undefined };
  state = { ...state, items };
  emit();
  save();
};

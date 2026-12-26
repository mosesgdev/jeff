// Quotes Alex collects before writing (as in Claude Desktop and T3): select text in a message, press
// "Zitieren", repeat; the next message from any composer sends them first, each as a blockquote naming
// its source. Messages that can be quoted carry data-quote="<source>" (session turns, Buzz, WhatsApp);
// mail frames register themselves with watchFrame. Annotate mode in the browser pane adds element and area
// quotes (lib/pick.ts): a picture, a label and the page data, sent with the picture as an attachment.
import { useSyncExternalStore } from "react";
import { imageName, pickBlock, type PickFields, type PickMeta } from "./pick.ts";

/** `to`: the composer it belongs to (the one nearest the message, data-cid), "" = any. */
/** `note`: what Alex says about this quote (goes right under it). */
/** `chip`: taken over whole (a side question's answer): a small chip inside the composer, not a card above it. */
/** `kind`: "element" or "area" for a pick from the browser pane (text when absent); then `image` (JPEG data URL)
 *  and `meta` (the page data) come along. */
/** `ref`: a session, file or link dragged into the message (lib/drag.ts): a chip too, sent as "> [Session] Titel"
 *  with what the agent resolves it by on the line under it. */
export type RefQuote = { kind: "Session" | "Datei" | "Link"; title: string; value: string };
export type Quote = { ref?: RefQuote; id: string; text: string; source: string; to: string; note?: string; chip?: boolean; kind?: "text" | "element" | "area"; image?: string; meta?: PickMeta };

let quotes: Quote[] = [];
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function addQuote(text: string, source: string, to = "", note = "", chip = false) {
  const t = text.replace(/ /g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!t || quotes.some((q) => q.text === t && q.source === source)) return;
  quotes = [...quotes, { id: Math.random().toString(36).slice(2, 10), text: t.slice(0, 8000), source, to, ...(note.trim() ? { note: note.trim() } : {}), ...(chip ? { chip: true } : {}) }];
  emit();
}
/** A reference dropped into composer `to`; the same one twice stays one. */
export function addRef(ref: RefQuote, to: string) {
  if (quotes.some((q) => q.to === to && q.ref?.value === ref.value)) return;
  quotes = [...quotes, { id: Math.random().toString(36).slice(2, 10), text: ref.title, source: ref.kind, to, chip: true, ref }];
  emit();
}
/** A sent reference block (the lines of its blockquote without "> "), or null. */
export function refOf(body: string[]): RefQuote | null {
  const m = body.length === 2 ? /^\[(Session|Datei|Link)\] (.+)$/.exec(body[0]) : null;
  return m && /^(ID|Pfad|URL): \S/.test(body[1]) ? { kind: m[1] as RefQuote["kind"], title: m[2], value: body[1] } : null;
}
/** A pick from the browser pane: never merged with an earlier one (two buttons may read the same). */
export function addPick(p: PickFields, to = "", note = "") {
  const id = Math.random().toString(36).slice(2, 10);
  quotes = [...quotes, { id, text: p.text, source: p.source, to, kind: p.kind, meta: p.meta, ...(p.image ? { image: p.image } : {}), ...(note.trim() ? { note: note.trim() } : {}) }];
  emit();
  return id;
}
export const isPick = (q: Pick<Quote, "kind">) => q.kind === "element" || q.kind === "area";
/** The pictures of a message's picks, as files to attach (named as the message names them). */
export function quoteImages(qs: Quote[]): File[] {
  return qs.filter((q) => isPick(q) && q.image?.startsWith("data:image/jpeg;base64,")).map((q) => {
    const bin = atob(q.image!.split(",")[1]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], imageName(q), { type: "image/jpeg" });
  });
}
export const removeQuote = (id: string) => ((quotes = quotes.filter((q) => q.id !== id)), emit());
export const setNote = (id: string, note: string) => ((quotes = quotes.map((q) => (q.id === id ? { ...q, note: note.trim() || undefined } : q))), emit());
export const clearQuotes = () => quotes.length && ((quotes = []), emit());
/** A composer's quotes: those meant for it and those for any. */
export const quotesFor = (all: Quote[], cid: string) => all.filter((q) => !q.to || q.to === cid || !document.querySelector(`[data-cid="${q.to}"]`));
export const takeQuotes = (cid: string) => {
  const mine = quotesFor(quotes, cid);
  quotes = quotes.filter((q) => !mine.includes(q));
  emit();
  return mine;
};

export function useQuotes() {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => quotes,
  );
}

const nonce = () => {
  const b = new Uint8Array(4);
  globalThis.crypto?.getRandomValues?.(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("") || Math.random().toString(16).slice(2, 10);
};
/** The message with the quotes before Alex's words: one Markdown blockquote per quote, its source under it,
 *  then Alex's note on it. A pick also carries its page data (fenced, untrusted) and names its picture, which
 *  goes along as an attachment when `images` (a session composer); else the text says it did not. */
export function withQuotes(text: string, qs: Quote[], o: { images?: boolean } = {}) {
  if (!qs.length) return text;
  const block = qs.map((q) => (q.ref ? `> [${q.ref.kind}] ${q.ref.title}\n> ${q.ref.value}` : isPick(q) ? pickBlock(q, { images: !!o.images && !!q.image, nonce: nonce() }) : q.text.split("\n").map((l) => `> ${l}`).join("\n") + `\n> — ${q.source}` + (q.note ? `\n\n${q.note}` : ""))).join("\n\n");
  return text.trim() ? `${block}\n\n${text}` : block;
}

/* ---------- the "Zitieren" button over a selection ---------- */
/** A fresh selection to quote, or (`edit`) a collected quote reopened from its card. */
/** `pick`: an element or area from the browser pane (`yb`: its bottom edge, for placing the popover under it). */
export type Offer = { x: number; y: number; text: string; source: string; to: string; edit?: string; note?: string; below?: boolean; pick?: PickFields; yb?: number } | null;
let offer: Offer = null;
const osubs = new Set<() => void>();
/** What Alex has typed into the popover's field so far (QuoteLayer reports it). */
let draft = "";
export const setDraft = (t: string) => void (draft = t);
const setOffer = (o: Offer) => ((offer = o), (draft = o?.note ?? ""), osubs.forEach((f) => f()));
const inPop = () => !!(document.activeElement as HTMLElement | null)?.closest?.(".rd-qpop");
/** While Alex is in the popover or its field holds text, only Escape, Sammeln/Senden or a click outside
 *  close it: selection changes (his own typing, a session streaming into the message, a composer taking
 *  the focus) neither close nor replace it, so his text is never lost. */
const holding = () => !!offer && (inPop() || !!draft.trim());
/** The popover is open (also right after dropping it, before React has taken it away). */
export const offerOpen = () => !!offer;
export const useOffer = () =>
  useSyncExternalStore(
    (f) => (osubs.add(f), () => osubs.delete(f)),
    () => offer,
  );
export const takeOffer = (note = "") => {
  if (offer?.edit) setNote(offer.edit, note);
  else if (offer?.pick) addPick(offer.pick, offer.to, note);
  else if (offer) addQuote(offer.text, offer.source, offer.to, note);
  setOffer(null);
};
/** Reopens a collected quote over its card, to change its note or delete it. */
export function editQuote(q: Quote, at: DOMRect) {
  const pick = isPick(q) && q.meta ? { pick: { text: q.text, source: q.source, kind: q.kind as "element" | "area", meta: q.meta, ...(q.image ? { image: q.image } : {}) } } : {};
  setOffer({ x: at.left + at.width / 2, y: at.top, text: q.text, source: q.source, to: q.to, edit: q.id, note: q.note ?? "", ...pick });
}
/** A pick from the browser pane: the popover opens at it (x, y: its top middle, yb: its bottom, in the app page). */
export function offerPick(p: PickFields, at: { x: number; y: number; yb: number }, to: string) {
  setOffer({ x: at.x, y: at.y, yb: at.yb, text: p.text, source: p.source, to, pick: p });
}
export const dropOffer = () => offer && setOffer(null);

/* ---------- replying from the popover: the composer the quote belongs to sends it ---------- */
const senders = new Map<string, (text: string) => void>();
/** A composer offers to send a reply (its quotes, then the text); returns the cleanup. */
export function offerSender(cid: string, send: (text: string) => void) {
  senders.set(cid, send);
  return () => void senders.delete(cid);
}
/** Replies to the offered selection right away: it is quoted, the composer sends quote and text. */
export function replyToOffer(text: string) {
  const o = offer;
  if (!o || o.edit) return false;
  const send = senders.get(o.to) ?? [...senders.values()][0];
  if (!send) return false;
  // A pick's words are its note (they stay with it, outside the page data); a text quote's are the reply.
  if (o.pick) addPick(o.pick, o.to, text);
  else addQuote(o.text, o.source, o.to);
  setOffer(null);
  send(o.pick ? "" : text);
  return true;
}
/** Where the composer for the offered selection is (for focusing it after "add"). */
export const composerOf = (cid: string) => document.querySelector<HTMLElement>(`[data-cid="${cid}"] textarea, [data-cid="${cid}"] input`);

/** Looks at a document's selection: inside one quotable message, it offers the button above it. */
function look(doc: Document, frame?: { el: HTMLIFrameElement; source: string }) {
  // A marked place (a pick) has no selection of its own: its popover stays until Alex ends it.
  if (holding() || offer?.pick) return;
  const sel = doc.getSelection();
  const text = sel?.toString() ?? "";
  if (!sel || sel.isCollapsed || !text.trim()) return dropOffer();
  const range = sel.getRangeAt(0);
  let source = frame?.source;
  // The composer nearest the message (same pane): walk up until an ancestor holds one.
  let to = "";
  for (let n: HTMLElement | null = frame ? frame.el : (range.startContainer.parentElement as HTMLElement | null); n; n = n.parentElement) {
    const c = n.querySelector<HTMLElement>("[data-cid]");
    if (c) {
      to = c.dataset.cid!;
      break;
    }
  }
  if (!frame) {
    const at = (n: Node | null) => (n instanceof Element ? n : n?.parentElement)?.closest<HTMLElement>("[data-quote]");
    const a = at(range.startContainer);
    const b = at(range.endContainer);
    if (!a || a !== b) return dropOffer();
    source = a.dataset.quote || "Nachricht";
  }
  const r = range.getBoundingClientRect();
  const off = frame?.el.getBoundingClientRect() ?? { left: 0, top: 0 };
  setOffer({ x: off.left + r.left + r.width / 2, y: off.top + r.top, text, source: source!, to });
}

let started = false;
/** Once, at app start: watches selections in the page. */
export function watchSelections() {
  if (started) return;
  started = true;
  document.addEventListener("mouseup", (e) => {
    if ((e.target as HTMLElement)?.closest?.(".rd-qpop, .rd-quote")) return;
    setTimeout(() => look(document), 0);
  });
  // Shift+arrows extend a selection in a message. Shift while typing in a field (capitals, ? ! :) is not
  // selecting: looking then found no selection and closed the popover after a few German words.
  document.addEventListener("keyup", (e) => e.shiftKey && !typing(e.target) && !typing(document.activeElement) && look(document));
  // Typing in the popover's field moves the selection away: that must not close it.
  document.addEventListener("selectionchange", () => document.getSelection()?.isCollapsed && !offerInFrame && !holding() && !offer?.edit && !offer?.pick && dropOffer());
  // A click elsewhere closes it (scrolling does not: a running session scrolls by itself).
  document.addEventListener("mousedown", (e) => !(e.target as HTMLElement)?.closest?.(".rd-qpop, .rd-quote") && dropOffer(), true);
}
let offerInFrame = false;
/** A field Alex types into (or the popover itself): its keys never select message text. */
const typing = (t: EventTarget | null) => t instanceof Element && !!t.closest(".rd-qpop, input, textarea, select, [contenteditable]:not([contenteditable=false])");

/** A mail frame (same origin, no scripts): its selections can be quoted too. */
export function watchFrame(el: HTMLIFrameElement, source: string) {
  const d = el.contentDocument;
  if (!d) return;
  d.addEventListener("mouseup", () =>
    setTimeout(() => {
      offerInFrame = true;
      look(d, { el, source });
      setTimeout(() => (offerInFrame = false), 0);
    }, 0),
  );
  d.addEventListener("mousedown", dropOffer);
}

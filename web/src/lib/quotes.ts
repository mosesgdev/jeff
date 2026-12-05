// Quotes Alex collects before writing (as in Claude Desktop and T3): select text in a message, press
// "Zitieren", repeat; the next message from any composer sends them first, each as a blockquote naming
// its source. Messages that can be quoted carry data-quote="<source>" (session turns, Buzz, WhatsApp);
// mail frames register themselves with watchFrame.
import { useSyncExternalStore } from "react";

/** `to`: the composer it belongs to (the one nearest the message, data-cid), "" = any. */
export type Quote = { id: string; text: string; source: string; to: string };

let quotes: Quote[] = [];
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function addQuote(text: string, source: string, to = "") {
  const t = text.replace(/ /g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!t || quotes.some((q) => q.text === t && q.source === source)) return;
  quotes = [...quotes, { id: Math.random().toString(36).slice(2, 10), text: t.slice(0, 8000), source, to }];
  emit();
}
export const removeQuote = (id: string) => ((quotes = quotes.filter((q) => q.id !== id)), emit());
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

/** The message with the quotes before Alex's words: one Markdown blockquote per quote, its source under it. */
export function withQuotes(text: string, qs: Quote[]) {
  if (!qs.length) return text;
  const block = qs.map((q) => q.text.split("\n").map((l) => `> ${l}`).join("\n") + `\n> — ${q.source}`).join("\n\n");
  return text.trim() ? `${block}\n\n${text}` : block;
}

/* ---------- the "Zitieren" button over a selection ---------- */
export type Offer = { x: number; y: number; text: string; source: string; to: string } | null;
let offer: Offer = null;
const osubs = new Set<() => void>();
const setOffer = (o: Offer) => ((offer = o), osubs.forEach((f) => f()));
export const useOffer = () =>
  useSyncExternalStore(
    (f) => (osubs.add(f), () => osubs.delete(f)),
    () => offer,
  );
export const takeOffer = () => {
  if (offer) addQuote(offer.text, offer.source, offer.to);
  setOffer(null);
};
export const dropOffer = () => offer && setOffer(null);

/** Looks at a document's selection: inside one quotable message, it offers the button above it. */
function look(doc: Document, frame?: { el: HTMLIFrameElement; source: string }) {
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
    if ((e.target as HTMLElement)?.closest?.(".rd-quotebtn")) return;
    setTimeout(() => look(document), 0);
  });
  document.addEventListener("keyup", (e) => e.shiftKey && look(document));
  document.addEventListener("selectionchange", () => document.getSelection()?.isCollapsed && !offerInFrame && dropOffer());
  document.addEventListener("scroll", dropOffer, true);
}
let offerInFrame = false;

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

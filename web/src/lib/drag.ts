// Dragging things into the open session's message (Alex, 26 Dec): a session, a file or a link from the app is picked
// up with its name at the pointer and, dropped on the session, becomes a reference in the draft: a chip like the
// taken-over answers (lib/quotes.ts), or, for a file on another machine than the agent's, a real attachment. A drop
// never sends. Its own data type: Buzz (reordering), Planen (work into the calendar), Finder files and dragged text
// keep their own ways.
import { shownUrl } from "./answer.ts";
import { addRef, composerOf } from "./quotes.ts";
import type { Session } from "./sessions.ts";

export const REF_MIME = "application/x-jeff-ref";

/** Which machine a path is on: "mini" (Jeff's server and Hermes) or "mac" (where T3 Code runs). */
export type Host = "mini" | "mac";
export type DragRef =
  | { k: "session"; id: string; native: string; title: string }
  /** `src`: where the app reads it (for passing its content on to the other machine). */
  | { k: "file"; path: string; name: string; host: Host; src?: string }
  | { k: "link"; url: string; title: string };

/** One line, no control characters: titles come from pages and agents. */
const line = (t: string, max = 200) => t.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

export const sessionRef = (s: Pick<Session, "id" | "native">, title: string): DragRef => ({ k: "session", id: s.id, native: s.native, title: line(title) || "Session" });
export const fileRefOf = (path: string, host: Host, src?: string, name = ""): DragRef => ({ k: "file", path, name: line(name || path.split("/").pop() || path), host, ...(src ? { src } : {}) });
/** A file of a T3 session is read through that session (its Mac); everything else lies beside the server. */
export const hostOfSrc = (src: string): Host => (src.startsWith("/api/sessions/") ? "mac" : "mini");
/** Only pages Alex could open himself; an address inside the app is no link. */
export function linkRef(href: string, title = "", origin = ""): DragRef | null {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || u.origin === origin) return null;
  return { k: "link", url: u.href, title: line(title) || shownUrl(u.href) };
}
export const refName = (r: DragRef) => (r.k === "file" ? r.name : r.title);

/** What a drop does in a session on `host`: a reference, or the file's content along as an attachment. */
export function dropAs(r: DragRef, host: Host): "ref" | "attach" {
  return r.k === "file" && r.host !== host ? "attach" : "ref";
}
/** The chip's kind and what the agent resolves it with. T3's own tools know a thread by its bare id. */
export function refFields(r: DragRef, host: Host): { kind: "Session" | "Datei" | "Link"; title: string; value: string } {
  if (r.k === "session") return { kind: "Session", title: r.title, value: `ID: ${host === "mac" && r.id.startsWith("t3") ? r.native : r.id}` };
  if (r.k === "file") return { kind: "Datei", title: r.name, value: `Pfad: ${line(r.path, 2000)}` };
  return { kind: "Link", title: r.title, value: `URL: ${r.url}` };
}

/** What the drop carries: ours, or a link from any page or app (its text from the dragged HTML). */
export function readRef(d: Pick<DataTransfer, "getData">, origin = ""): DragRef | null {
  const raw = d.getData(REF_MIME);
  if (raw) {
    try {
      const r = JSON.parse(raw) as DragRef;
      if (r.k === "session" && r.id && r.native) return sessionRef(r, r.title);
      if (r.k === "file" && r.path && (r.host === "mini" || r.host === "mac")) return fileRefOf(r.path, r.host, r.src, r.name);
      if (r.k === "link") return linkRef(r.url, r.title, origin);
    } catch {
      /* not ours after all */
    }
    return null;
  }
  const url = d.getData("text/uri-list").split(/\r?\n/).find((l) => l && !l.startsWith("#"));
  if (!url) return null;
  const html = d.getData("text/html");
  const text = /<a\b[^>]*>([\s\S]*?)<\/a>/i.exec(html)?.[1]?.replace(/<[^>]*>/g, " ") ?? "";
  return linkRef(url, plain(text), origin);
}
const plain = (t: string) => t.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_m, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " })[e]!);

/** What hovers right now, for the hint (the browser hides the data until the drop): "files", "ref" or null (not ours). */
export function hovering(types: readonly string[]): "files" | "ref" | null {
  if (types.includes(REF_MIME)) return "ref";
  if (types.includes("Files")) return "files";
  return types.includes("text/uri-list") ? "ref" : null;
}

/* ---------- picking up ---------- */
let held: DragRef | null = null;
/** The reference in the air, picked up in this window. */
export const heldRef = () => held;

/** Starts the drag: the data, and a small chip with the name at the pointer. */
export function pickUp(e: React.DragEvent, r: DragRef) {
  const d = e.dataTransfer;
  d.clearData();
  d.setData(REF_MIME, JSON.stringify(r));
  // Dropped somewhere else (another app, a text field) it is plain text.
  d.setData("text/plain", r.k === "session" ? r.title : r.k === "file" ? r.path : r.url);
  d.effectAllowed = "copy";
  held = r;
  const chip = document.createElement("div");
  chip.className = "rd-dragchip";
  chip.textContent = refName(r);
  ((e.currentTarget as Element).closest(".rd") ?? document.body).append(chip);
  d.setDragImage(chip, -8, -4);
  // The browser takes its picture of the chip right after this event.
  setTimeout(() => chip.remove(), 0);
  window.addEventListener("dragend", () => (held = null), { once: true, capture: true });
  e.stopPropagation();
}
/** Props of an element that can be dragged into the message. */
export const dragProps = (r: DragRef) => ({ draggable: true, onDragStart: (e: React.DragEvent) => pickUp(e, r) });
/** Links in an answer: picked up as references (text selected across a link stays a text drag). */
export function linkDrag(e: React.DragEvent) {
  if (e.defaultPrevented || e.dataTransfer.types.includes(REF_MIME)) return;
  const a = (e.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || !document.getSelection()?.isCollapsed) return;
  const r = linkRef(a.href, a.textContent ?? "", location.origin);
  if (r) pickUp(e, r);
}

/** Puts the reference into the composer `cid` and the cursor behind it. */
export function dropRef(r: DragRef, host: Host, cid: string) {
  addRef(refFields(r, host), cid);
  requestAnimationFrame(() => composerOf(cid)?.focus());
}

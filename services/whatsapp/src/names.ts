// The name book: who is who. Saved contact names, push names (what people call themselves) and group subjects, plus
// the LID <-> phone-number pairing WhatsApp's privacy ids need: a name known for one id is the name of the other, and
// chats and authors are keyed by the phone-number jid wherever it is known.
import type { NameRow, Store } from "./db.ts";

/** Strips the device suffix (123:4@s.whatsapp.net -> 123@s.whatsapp.net) and the legacy @c.us domain. */
export function normJid(jid: string): string {
  return jid.replace(/:\d+@/, "@").replace(/@c\.us$/, "@s.whatsapp.net");
}

export const isGroup = (jid: string): boolean => jid.endsWith("@g.us");
export const isLid = (jid: string): boolean => jid.endsWith("@lid");
export const isPn = (jid: string): boolean => jid.endsWith("@s.whatsapp.net");
export const userPart = (jid: string): string => jid.split("@")[0].split(":")[0];

/** WhatsApp's stand-in for people who hide their number ("+43∙∙∙∙∙∙∙∙82"): a name only when nothing better is known. */
const masked = (n: string | null | undefined): boolean => !n || n.includes("∙");

const empty = (jid: string): NameRow => ({ jid, alt: null, saved: null, push: null, subject: null });

export class NameBook {
  store: Store;
  rows: Map<string, NameRow>;
  /** Called when a LID <-> phone pairing becomes known, so chats keyed by the LID can move to the phone-number chat. */
  onPair: ((lid: string, pn: string) => void) | undefined;

  constructor(store: Store) {
    this.store = store;
    this.rows = new Map(store.names().map((r) => [r.jid, r]));
  }

  private row(jid: string): NameRow {
    let r = this.rows.get(jid);
    if (!r) {
      r = empty(jid);
      this.rows.set(jid, r);
    }
    return r;
  }

  private save(r: NameRow): void {
    this.store.putName(r);
  }

  alt(jid: string): string | undefined {
    return this.rows.get(normJid(jid))?.alt ?? undefined;
  }

  /** The phone-number jid for a LID when known, otherwise the id itself. */
  canon(jid: string | null | undefined): string {
    if (!jid) return "";
    const j = normJid(jid);
    if (!isLid(j)) return j;
    const a = this.alt(j);
    return a && isPn(a) ? a : j;
  }

  pair(a: string | null | undefined, b: string | null | undefined): void {
    if (!a || !b) return;
    const [x, y] = [normJid(a), normJid(b)];
    if (x === y || this.rows.get(x)?.alt === y) return;
    const [lid, pn] = isLid(x) && isPn(y) ? [x, y] : isLid(y) && isPn(x) ? [y, x] : [undefined, undefined];
    if (!lid || !pn) return;
    const l = this.row(lid);
    const p = this.row(pn);
    l.alt = pn;
    p.alt = lid;
    this.save(l);
    this.save(p);
    this.onPair?.(lid, pn);
  }

  setSaved(jid: string | null | undefined, name: string | null | undefined): void {
    this.set(jid, "saved", name);
  }

  setPush(jid: string | null | undefined, name: string | null | undefined): void {
    this.set(jid, "push", name);
  }

  setSubject(jid: string | null | undefined, name: string | null | undefined): void {
    this.set(jid, "subject", name);
  }

  private set(jid: string | null | undefined, field: "saved" | "push" | "subject", name: string | null | undefined): void {
    const n = name?.trim();
    if (!jid || !n) return;
    const r = this.row(normJid(jid));
    if (r[field] === n) return;
    r[field] = n;
    this.save(r);
  }

  /** Display name: group subject, saved name, push name, a masked push name, then the number. */
  name(jid: string, ...fallback: (string | null | undefined)[]): string {
    const id = normJid(jid);
    const a = this.rows.get(id);
    const o = a?.alt ? this.rows.get(a.alt) : undefined;
    const pick = (f: "saved" | "push" | "subject") => a?.[f] || o?.[f] || undefined;
    if (isGroup(id)) return pick("subject") || fallback.find((f) => f) || "Group";
    const saved = pick("saved");
    if (saved) return saved;
    const push = pick("push");
    if (push && !masked(push)) return push;
    const fb = fallback.find((f) => f && !masked(f));
    if (fb) return fb;
    const phone = [id, a?.alt].find((j) => j && isPn(j));
    if (phone) return `+${userPart(phone)}`;
    return push || fallback.find((f) => f) || userPart(id);
  }

  /** True when a group's subject is known. */
  hasSubject(jid: string): boolean {
    return !!this.rows.get(normJid(jid))?.subject;
  }

  /** The phone number (digits) behind an id, when known. */
  phone(jid: string): string | undefined {
    const id = normJid(jid);
    const pn = isPn(id) ? id : this.alt(id);
    return pn && isPn(pn) ? userPart(pn) : undefined;
  }

  /** People the user has a name for (contacts), for search: one entry per person, phone-number jid preferred. */
  people(): { id: string; name: string }[] {
    const seen = new Set<string>();
    const out: { id: string; name: string }[] = [];
    for (const r of this.rows.values()) {
      if (isGroup(r.jid)) continue;
      const id = this.canon(r.jid);
      if (seen.has(id)) continue;
      seen.add(id);
      if (!(r.saved || this.rows.get(r.alt ?? "")?.saved || r.push || this.rows.get(r.alt ?? "")?.push)) continue;
      out.push({ id, name: this.name(id) });
    }
    return out;
  }
}

// Steuern: Alex tells Jeff right in an Eingang card what to change about a draft (DESIGN.md "Steuern").
// The pure part, shared by the card and Fokus and tested in node: the inline field's state (the @Jeff token,
// Esc that never loses text), what Jeff's answer does, undo, and the comment's time. Sending goes the
// Fokus way (fokus/ops.ts focSay → POST /api/ask, one chat per item).

/** One change Fokus or a steer made to an item, with what it was before (undo). */
export interface Change {
  label: string;
  /** Draft html before/after, or the field values before/after for tickets and calendar changes. */
  before?: string | null;
  after?: string;
  rows?: [string, string | undefined, string][];
  opt?: [number | null, number];
  undone?: boolean;
}

/** The inline steer field of one card. `token` = the "@Jeff" in front of the text. */
export interface SteerState {
  open: boolean;
  text: string;
  token: boolean;
}
export type SteerAct = { t: "open" } | { t: "type"; text: string } | { t: "close" } | { t: "sent" } | { t: "untoken" };
export const closed: SteerState = { open: false, text: "", token: true };

/** Closing (Esc, a click outside) keeps the text; only a send empties the field and brings the token back. */
export function steer(s: SteerState, a: SteerAct): SteerState {
  switch (a.t) {
    case "open":
      return { ...s, open: true };
    case "type":
      return { ...s, text: a.text };
    case "close":
      return { ...s, open: false };
    case "sent":
      return { open: false, text: "", token: true };
    case "untoken":
      return { ...s, token: false };
  }
}

/** What a key in the steer field does. Backspace at the very start takes the token away as a whole. */
export function keyFor(k: { key: string; shift?: boolean; composing?: boolean; atStart?: boolean; token: boolean }): "send" | "close" | "untoken" | null {
  if (k.composing) return null;
  if (k.key === "Enter" && !k.shift) return "send";
  if (k.key === "Escape") return "close";
  if (k.key === "Backspace" && k.atStart && k.token) return "untoken";
  return null;
}

/** Jeff's answer: a new draft between <entwurf> tags replaces the old one (only where there is one), the rest
 *  is his note; without a draft the whole answer is a comment and the draft stays. */
export function readSteer(out: string, hasDraft: boolean): { draft: string | null; note: string } {
  const m = out.match(/<entwurf>([\s\S]*?)<\/entwurf>/i);
  if (m && hasDraft) return { draft: m[1].trim(), note: out.replace(m[0], "").trim() || "Entwurf angepasst." };
  return { draft: null, note: out.trim() || "Dazu habe ich nichts weiter." };
}

/** Undo change i and every later one: draft text, fields and option as they were before. Never mutates. */
export function undoFrom(changes: Change[], i: number, cur: { text?: string; rows?: Record<string, string>; opt?: number | null }) {
  const ch = changes.map((c) => ({ ...c }));
  let text = cur.text;
  const rows = { ...(cur.rows ?? {}) };
  let opt = cur.opt ?? null;
  for (let k = ch.length - 1; k >= i; k--) {
    const c = ch[k];
    if (c.undone) continue;
    if (c.rows) for (const [lab, before] of c.rows) before === undefined ? delete rows[lab] : (rows[lab] = before);
    else if (c.opt) opt = c.opt[0];
    else if (c.before !== undefined) text = c.before ?? undefined;
    c.undone = true;
  }
  return { ch, text, rows, opt };
}

/** A comment's time: "jetzt" for the first minute, then minutes, then the clock. */
export function when(at: number | undefined, now = Date.now()): string {
  if (at == null) return "";
  const s = (now - at) / 1000;
  if (s < 60) return "jetzt";
  if (s < 3600) return `vor ${Math.floor(s / 60)} Min.`;
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

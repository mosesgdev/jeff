// The folded line over a finished answer (views/chat/Turn.tsx, DESIGN.md "Zwischenstände"): how long the agent worked
// and how many times it said where it stands ("2:40 gearbeitet · 5 Zwischenstände"). Zwischenstände are its own texts
// between the steps. No time is invented: a turn whose start Jeff does not know says only "Gearbeitet". The iPhone keeps
// the same rules (ios/Jeff/Core/TurnSum.swift).
import type { ChatMsg, Part } from "./hermes.ts";

type TextPart = Extract<Part, { t: "text" }>;

/** A turn's parts: the way (every step and what was said between them) and the answer (the text after the last step). */
export function splitTurn(m: ChatMsg, live: boolean): { way: Part[]; answer: string; updates: TextPart[]; steps: Part[] } {
  const raw: Part[] = m.parts?.length ? m.parts : m.text ? [{ t: "text", text: m.text }] : [];
  const parts = raw.filter((x) => x.t === "tool" || x.text.trim());
  const last = parts.findLastIndex((x) => x.t !== "text");
  const way = parts.slice(0, last + 1);
  let answer = parts.slice(last + 1).map((x) => (x.t === "text" ? x.text : "")).join("");
  let updates = way.filter((x): x is TextPart => x.t === "text");
  // A turn that ended on a step (a question, an interruption) still shows its last words, and only there.
  if (!live && !answer.trim() && updates.length) {
    answer = updates.at(-1)!.text;
    updates = updates.slice(0, -1);
  }
  return { way, answer, updates, steps: way.filter((x) => x.t !== "text") };
}

/** "40 s", "2:40", "1 h 05 min". */
export function workDur(s: number): string {
  const n = Math.max(1, Math.round(s));
  if (n < 60) return `${n} s`;
  if (n < 3600) return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
  const min = Math.round(n / 60);
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
}

/** The folded line. `cut`: the turn's beginning is not loaded, so there may be more than these. */
export function turnSummary(o: { took?: number; updates: number; cut?: boolean }): string {
  const time = o.took != null && o.took >= 1 && !o.cut ? `${workDur(o.took)} gearbeitet` : "Gearbeitet";
  if (!o.updates) return time;
  const n = o.updates === 1 ? "1 Zwischenstand" : `${o.updates} Zwischenstände`;
  return `${time} · ${o.cut ? (o.updates === 1 ? "letzter Zwischenstand" : `letzte ${n}`) : n}`;
}

/** What it did, one level down: "12 Tools · 40 s nachgedacht". */
export function stepsLabel(steps: Part[]): string {
  const tools = steps.filter((x) => x.t === "tool").length;
  const thoughts = steps.filter((x) => x.t === "think");
  const secs = Math.round(thoughts.reduce((a, x) => a + (x.start && x.end ? (x.end - x.start) / 1000 : 0), 0));
  const t = tools ? `${tools} ${tools === 1 ? "Tool" : "Tools"}` : "";
  const th = thoughts.length ? (secs >= 1 ? `${secs} s nachgedacht` : "nachgedacht") : "";
  const s = [t, th].filter(Boolean).join(" · ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The first sentence of a Zwischenstand as plain text (Markdown marks gone). Ordinals, times, versions and common
 *  abbreviations do not end it. */
export function firstSentence(md: string): string {
  const line = md
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .split(/\n\s*\n|\n(?=\s*(?:[-*+]|\d+[.)])\s)/)
    .map((x) => x.replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/, "").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|`|~~)/g, "").replace(/\s+/g, " ").trim())
    .find(Boolean);
  if (!line) return "";
  for (const m of line.matchAll(/[.!?…](?=\s+["„»(]?[A-ZÄÖÜ0-9])/g)) {
    const head = line.slice(0, m.index + 1);
    if (m[0] === "." && /(?:\b\d{1,2}|\b(?:z\. ?B|d\. ?h|u\. ?a|bzw|ca|Nr|usw|vgl|Dr|e\.g|i\.e|inkl|ggf|evtl|z|d|u))\.$/i.test(head)) continue;
    return head;
  }
  return line;
}

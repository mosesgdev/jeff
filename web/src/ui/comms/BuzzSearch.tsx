// Search as Buzz Desktop has it (docs/buzz-parity.md, Phase 3 "Suche"): one field over channels, people and
// messages (SearchResults.tsx), with Buzz's filters (from:, in:, before:, after:, on:, during:, "Phrase", -Wort;
// SearchFilterGuide.tsx). Messages come from Jeff's server: what it holds at once, older ones from the relay's
// NIP-50 search. Opening a hit goes to the message in its channel or thread.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { buzzSearch, type BuzzHit } from "../../lib/buzz.ts";
import { cx } from "../ui.tsx";
import { BuzzFace } from "./BuzzFace.tsx";
import { dayLabel, hhmm } from "./shared.tsx";

/** Buzz's filter guide, in German; the operators stay Buzz's own so a query works in both apps. */
export const FILTERS: { label: string; examples: [string, string][] }[] = [
  { label: "Wer", examples: [["from:me", "Deine Nachrichten"], ["from:people", "Ohne Agenten"], ["from:agents", "Nur Agenten"], ["from:Name", "Von einer Person"]] },
  { label: "Wo", examples: [["in:#kanal", "In einem Kanal"], ["in:@Name", "In einer Direktnachricht"]] },
  { label: "Wann", examples: [["during:today", "Heute"], ["during:7d", "Letzte 7 Tage"], ["after:yesterday", "Seit gestern"], ["before:2026-12-01", "Vor einem Tag"], ["on:yesterday", "An einem Tag"]] },
  { label: "Genau", examples: [['"genau diese Worte"', "Als Phrase"], ["-entwurf", "Ohne „entwurf“"]] },
];

const fold = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** The words a query looks for (not operators, not -words), for highlighting. */
export function queryWords(q: string): string[] {
  const text = q.replace(/(^|\s)(from|in|after|before|on|during):\S+/gi, " ");
  const out: string[] = [];
  text.split('"').forEach((part, i) => {
    if (i % 2) return void (part.trim() && out.push(part.trim()));
    for (const w of part.split(/\s+/)) if (w && !w.startsWith("-") && /[\p{L}\p{N}]/u.test(w) && w.toLowerCase() !== "or") out.push(w);
  });
  return out;
}

/** Markdown marks out, as Buzz's preview shows a message (lists, emphasis, code, links as their text). */
export const plain = (t: string) =>
  t
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/\\([\\`*_[\]()#<>~&])/g, "$1")
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2");

/** The text around the first match (Buzz snippet.ts: about 40 characters before it), on one line. */
export function snippet(text: string, words: string[], max = 160): string {
  const one = plain(text).replace(/\s+/g, " ").trim();
  const f = fold(one);
  const at = Math.min(...words.map((w) => f.indexOf(fold(w))).filter((i) => i >= 0), Infinity);
  if (!isFinite(at) || at < 50) return one.length > max ? one.slice(0, max - 1) + "…" : one;
  const start = one.lastIndexOf(" ", at - 40) + 1 || at - 40;
  const cut = one.slice(start);
  return "…" + (cut.length > max ? cut.slice(0, max - 1) + "…" : cut);
}

/** Text with the query's words marked. */
export function Marked({ text, words }: { text: string; words: string[] }) {
  const ws = words.map(fold).filter(Boolean);
  if (!ws.length) return <>{text}</>;
  const f = fold(text);
  const out: ReactNode[] = [];
  let i = 0;
  while (i < text.length) {
    let best = -1, len = 0;
    for (const w of ws) {
      const j = f.indexOf(w, i);
      if (j >= 0 && (best < 0 || j < best)) (best = j), (len = w.length);
    }
    if (best < 0) break;
    out.push(text.slice(i, best), <mark key={best}>{text.slice(best, best + len)}</mark>);
    i = best + len;
  }
  out.push(text.slice(i));
  return <>{out}</>;
}

export type SearchState = { hits: (BuzzHit & { c: string })[]; busy: boolean; ambiguous: "from" | "in" | null };

/** Messages for a query across the communities, once typing pauses (Buzz: 300 ms). */
export function useBuzzSearch(q: string, communities: string[]): SearchState {
  const [st, setSt] = useState<SearchState>({ hits: [], busy: false, ambiguous: null });
  const key = communities.join(",");
  useEffect(() => {
    const t = q.trim();
    if (!t) return setSt({ hits: [], busy: false, ambiguous: null });
    let live = true;
    setSt((s) => ({ ...s, busy: true }));
    const timer = setTimeout(() => {
      Promise.all(communities.map((c) => buzzSearch(c, t).then((r) => ({ c, r })).catch(() => ({ c, r: { messages: [], ambiguous: null } }))))
        .then((all) => {
          if (!live) return;
          const hits = all.flatMap(({ c, r }) => r.messages.map((m) => ({ ...m, c }))).sort((a, b) => b.at - a.at);
          setSt({ hits, busy: false, ambiguous: all.find((x) => x.r.ambiguous)?.r.ambiguous ?? null });
        });
    }, 300);
    return () => ((live = false), clearTimeout(timer));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, key]);
  return st;
}

/** One message hit: face, name, where, when, the matched text. */
export function HitRow({ m, words, on, onOpen }: { m: BuzzHit; words: string[]; on: boolean; onOpen: () => void }) {
  const when = useMemo(() => {
    const day = dayLabel(m.at * 1000);
    if (day === "Heute" || day === "Gestern") return day === "Heute" ? hhmm(m.at * 1000) : day;
    const d = new Date(m.at * 1000);
    return d.toLocaleDateString("de-DE", { day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
  }, [m.at]);
  return (
    <button type="button" className={cx("bz-hit", on && "on")} onClick={onOpen} data-hit={m.id}>
      <BuzzFace name={m.from} picture={m.picture} bot={m.bot} size={24} />
      <span className="bz-hit-b">
        <span className="bz-hit-h">
          <span className="bz-hit-n rd-tr">{m.from}</span>
          <span className="bz-hit-w rd-tr">{m.chDm ? m.chName : `#${m.chName}`}</span>
          <span className="bz-hit-t rd-num">{when}</span>
        </span>
        <span className="bz-hit-x">
          <Marked text={snippet(m.text || (m.files?.length ? "Anhang" : ""), words)} words={words} />
        </span>
      </span>
    </button>
  );
}

/** Buzz's filter guide: what can be typed, each example one click away. */
export function FilterGuide({ onPick }: { onPick: (op: string) => void }) {
  return (
    <div className="bz-card bz-guide" aria-label="Suchfilter">
      {FILTERS.map((f) => (
        <div key={f.label} className="bz-guide-g">
          <p className="bz-ch-h">{f.label}</p>
          {f.examples.map(([ex, what]) => (
            <button key={ex} type="button" className="bz-guide-r" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(ex)}>
              <code>{ex}</code>
              <span>{what}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

// The Buzz composer's draft as Buzz shows it while typing (docs/buzz-parity.md "Composer"; Buzz
// src/features/messages/mention-draft.ts, quiet-mentions.ts, pasted-handles.ts, useOutsideMentions.tsx,
// OutsideReferenceNotice.tsx, composer-kept-agents.ts, ComposerLinkPreviews.tsx; Apache 2.0, commit a3811ada2c63,
// see NOTICE). Jeff's field stays a plain textarea, so what goes out is exactly the Markdown Alex sees; a mirror
// behind the transparent text draws the same characters with mention chips (dashed when the person is not
// notified: "@." or outside the channel) and the Markdown marks set apart. Nothing here changes a glyph's width,
// so the caret stays where the text is.
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Card, linksOf, wantsCard } from "./BuzzLinks.tsx";
import { Icon, Switch, cx } from "../ui.tsx";

export type Pick = { pk: string; name: string; quiet?: boolean };
export type Chip = { start: number; end: number; pk: string; name: string; quiet: boolean; outside: boolean; bot: boolean };
type Person = { name?: string; bot?: boolean };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const word = /[\p{L}\p{M}\p{N}_]/u;

/** The mentions in a draft: people picked from the list, and "@Name" (or "@.Name") written out for someone of the
 *  community, as Buzz turns a pasted handle into a chip. Longest names first, so "@Mara Kern" beats "@Mara". */
export function draftChips(text: string, picks: Pick[], people: Record<string, Person>, members: string[] | undefined, me: string | null): Chip[] {
  const named = new Map<string, { pk: string; name: string }>();
  for (const p of picks) named.set(p.name.toLowerCase() + "\0" + p.pk, { pk: p.pk, name: p.name });
  for (const [pk, p] of Object.entries(people)) if (p.name?.trim() && pk !== me && !named.has(p.name.trim().toLowerCase() + "\0" + pk)) named.set(p.name.trim().toLowerCase() + "\0" + pk, { pk, name: p.name.trim() });
  // One name for several people stays text unless one of them was picked.
  const byName = new Map<string, { pk: string; name: string }[]>();
  for (const x of named.values()) byName.set(x.name.toLowerCase(), [...(byName.get(x.name.toLowerCase()) ?? []), x]);
  const out: Chip[] = [];
  const taken = (a: number, b: number) => out.some((c) => a < c.end && b > c.start);
  for (const [low, list] of [...byName].sort((a, b) => b[0].length - a[0].length)) {
    const picked = list.filter((x) => picks.some((p) => p.pk === x.pk));
    const who = picked[0] ?? (list.length === 1 ? list[0] : null);
    if (!who) continue;
    for (const m of text.matchAll(new RegExp(`@(\\.?)${esc(low)}`, "giu"))) {
      const start = m.index!, end = start + m[0].length;
      if ((start > 0 && !/[\s([{]/.test(text[start - 1])) || word.test(text[end] ?? "") || taken(start, end)) continue;
      const quiet = m[1] === "." || !!picks.find((p) => p.pk === who.pk)?.quiet;
      out.push({ start, end, pk: who.pk, name: who.name, quiet, outside: !!members && !members.includes(who.pk), bot: !!people[who.pk]?.bot });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** What the send says about who is named: notified, named only ("@."), and to be added first. "@.Name" goes out as
 *  "@Name" (the chip's text in Buzz). */
export function draftWho(text: string, chips: Chip[], add: string[]) {
  let t = text;
  for (const c of [...chips].reverse()) if (t[c.start + 1] === ".") t = t.slice(0, c.start + 1) + t.slice(c.start + 2);
  const quiet = [...new Set(chips.filter((c) => c.quiet).map((c) => c.pk))];
  const mentions = [...new Set(chips.filter((c) => !c.quiet && (!c.outside || add.includes(c.pk))).map((c) => c.pk))];
  return { text: t, quiet, mentions, add: add.filter((k) => chips.some((c) => c.pk === k && !c.quiet && c.outside)) };
}

/** Buzz composer-kept-agents: clearing the whole draft (⌘A, then delete) keeps the agents tagged at its start. */
export function keptAgents(text: string, chips: Chip[]): string | null {
  let at = 0;
  const kept: string[] = [];
  for (const c of chips) {
    const gap = text.slice(at, c.start);
    if (gap.trim() || !c.bot) break;
    kept.push(text.slice(c.start, c.end));
    at = c.end;
  }
  return kept.length && text.slice(at).trim() ? kept.join(" ") + " " : null;
}

// Inline Markdown as the field shows it: the marks stay (they are what goes out) but read quieter, the text inside
// takes the style where that keeps every glyph's width (bold as a faint stroke, strike, code on a tint).
const INLINE = /(\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`|(?<![\p{L}\p{N}*_])[*_][^*_\s][^*_\n]*[*_](?![\p{L}\p{N}*_])|https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/gu;
function inline(t: string, k: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0, i = 0;
  for (const m of t.matchAll(INLINE)) {
    const s = m[0];
    if (m.index! > at) out.push(t.slice(at, m.index));
    const mark = s.startsWith("**") || s.startsWith("__") || s.startsWith("~~") ? 2 : s.startsWith("`") || s.startsWith("*") || s.startsWith("_") ? 1 : 0;
    const cls = s.startsWith("http") ? "url" : s.startsWith("**") || s.startsWith("__") ? "b" : s.startsWith("~~") ? "s" : s.startsWith("`") ? "c" : "i";
    out.push(
      mark ? (
        <span key={k + i++} className={cx("bz-dm", cls)}>
          <span className="bz-dm-k">{s.slice(0, mark)}</span>
          {s.slice(mark, -mark)}
          <span className="bz-dm-k">{s.slice(-mark)}</span>
        </span>
      ) : (
        <span key={k + i++} className="bz-dm url">
          {s}
        </span>
      ),
    );
    at = m.index! + s.length;
  }
  if (at < t.length) out.push(t.slice(at));
  return out;
}

/** The draft drawn behind the field: line by line (quotes, lists and headings marked), chips over their text. */
export function DraftMirror({ text, chips }: { text: string; chips: Chip[] }) {
  const lines = text.split("\n");
  let pos = 0;
  return (
    <>
      {lines.map((line, li) => {
        const from = pos;
        pos += line.length + 1;
        const lead = /^(>\s?|#{1,6}\s|\s*(?:[-*+]|\d+[.)])\s)/.exec(line)?.[0] ?? "";
        const kind = lead.startsWith(">") ? "q" : lead.startsWith("#") ? "h" : lead ? "l" : "";
        const parts: ReactNode[] = [];
        let at = lead.length;
        for (const c of chips.filter((c) => c.start >= from + lead.length && c.end <= from + line.length)) {
          parts.push(...inline(line.slice(at, c.start - from), `${li}-${at}-`));
          parts.push(
            <span key={`c${c.start}`} className={cx("bz-cm", c.quiet && "quiet", c.outside && !c.quiet && "out", c.bot && "bot")}>
              {line.slice(c.start - from, c.end - from)}
            </span>,
          );
          at = c.end - from;
        }
        parts.push(...inline(line.slice(at), `${li}-${at}-`));
        return (
          <Fragment key={li}>
            <span className={cx("bz-dl", kind)}>
              {lead && <span className="bz-dm-k">{lead}</span>}
              {parts}
            </span>
            {li < lines.length - 1 ? "\n" : "\u200b"}
          </Fragment>
        );
      })}
    </>
  );
}

/** Buzz useOutsideMentions: people the draft names who are not in this place. In a channel each has
 *  "Beim Senden hinzufügen" (they are added, then notified); in a DM nobody can be added, so it only says so. */
export function OutsideNotice({ chips, dm, priv, add, setAdd }: { chips: Chip[]; dm: boolean; priv: boolean; add: string[]; setAdd: (a: string[]) => void }) {
  const out = chips.filter((c, i) => c.outside && !c.quiet && chips.findIndex((x) => x.pk === c.pk) === i);
  if (!out.length) return null;
  const place = dm ? "dieser DM" : "diesem Kanal";
  return (
    <div className="bz-outsw">
      <div className="bz-outs" role="group" aria-label={dm ? "Personen außerhalb dieser DM" : "Personen außerhalb dieses Kanals"}>
        {out.map((c) => {
          const on = !dm && add.includes(c.pk);
          return (
            <div key={c.pk} className={cx("bz-out", on && "on")} data-outside={c.pk}>
              <Icon name={on ? "team" : "bellOff"} size={16} />
              <span className="bz-out-t">
                {on ? (
                  <>
                    <strong>{c.name}</strong> wird beim Senden zu {place} hinzugefügt.{priv && <span className="bz-out-w"> Der Kanal ist privat, {c.name} sieht dann seinen ganzen Verlauf.</span>}
                  </>
                ) : (
                  <>
                    <strong>{c.name}</strong> ist nicht in {place} und wird nicht benachrichtigt.
                  </>
                )}
              </span>
              {!dm && <Switch on={on} onChange={(v) => setAdd(v ? [...add, c.pk] : add.filter((k) => k !== c.pk))} label="Beim Senden hinzufügen" className="bz-out-sw" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Buzz ComposerLinkPreviews: the draft's page cards above the field once typing pauses (600 ms); × turns that
 *  link into "<url>", which Buzz sends without a card. */
export function DraftCards({ text, onDismiss }: { text: string; onDismiss: (url: string) => void }) {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const t = setTimeout(() => setSettled(text), 600);
    return () => clearTimeout(t);
  }, [text]);
  const links = linksOf(settled).filter((u) => wantsCard(u) && text.includes(u)).slice(0, 5);
  if (!links.length) return null;
  return (
    <div className="bz-dcards" aria-label="Linkvorschau">
      {links.map((u) => (
        <span key={u} className="bz-dcard">
          <Card href={u} />
          <button type="button" className="bz-dcard-x" aria-label={`Keine Vorschau für ${u}`} data-tip="Ohne Vorschau senden" onClick={() => onDismiss(u)}>
            <Icon name="x" size={12} />
          </button>
        </span>
      ))}
    </div>
  );
}
/** The text with that bare link written as "<url>". */
export const noCard = (text: string, url: string) => text.replace(new RegExp(`(^|[^<(])${esc(url)}(?![^\\s]*>)`, "g"), (_, pre) => `${pre}<${url}>`);

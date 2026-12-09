// What Fokus does with a line Alex types in the margin. Small, sure edits happen here, at once and with
// undo: pick a decision option, change ticket or calendar fields, move a date, make a text more formal.
// Everything else goes to Jeff in his own small Hermes session for this item (POST /api/ask); a new draft comes back between <entwurf> tags and replaces the old one, with undo.
import { post } from "../../lib/api.ts";
import { clean, esc } from "../eingang/Cards.tsx";
import type { Item } from "../eingang/model.ts";
import { patch, stOf, type Change, type FMsg, type Fx } from "../eingang/store.ts";

const fxOf = (id: string): Fx => stOf(id).fx ?? { msgs: [], ch: [] };
const setFx = (id: string, f: Partial<Fx>) => patch(id, { fx: { ...fxOf(id), ...f } });
const say = (id: string, m: FMsg) => setFx(id, { msgs: [...fxOf(id).msgs, m] });

const WD: Record<string, string> = { montag: "Mo", dienstag: "Di", mittwoch: "Mi", donnerstag: "Do", freitag: "Fr", samstag: "Sa", sonntag: "So" };
const nextDay = (wd: string) => {
  const names = ["sonntag", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag"];
  const d = new Date();
  const want = names.indexOf(wd);
  let add = (want - d.getDay() + 7) % 7;
  if (add === 0) add = 7;
  d.setDate(d.getDate() + add);
  return `${WD[wd]}, ${d.getDate()}. ${d.toLocaleDateString("de-DE", { month: "short" }).replace(".", "")}`;
};
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** The draft of a text item as html (edited or as Jeff prepared it), or null when the item has none. */
export function draftHtml(it: Item, fallback: () => string | null): string | null {
  const s = stOf(it.id).text;
  return s != null ? clean(s) : fallback();
}
const plain = (html: string) => {
  const d = document.createElement("div");
  d.innerHTML = html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|li|div)>/gi, "\n");
  return (d.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
};
const asHtml = (t: string) => {
  const lines = t.trim().split("\n");
  if (lines.every((l) => /^\s*[-•*]\s+/.test(l) || !l.trim())) return lines.filter((l) => l.trim()).map((l) => `<li>${esc(l.replace(/^\s*[-•*]\s+/, ""))}</li>`).join("");
  return esc(t.trim()).replace(/\n/g, "<br>");
};
/** Replace text in the draft's text nodes only (never inside the source refs). */
function walk(html: string, fn: (t: string) => string | null): string | null {
  const d = document.createElement("div");
  d.innerHTML = html;
  let n = 0;
  const w = document.createTreeWalker(d, NodeFilter.SHOW_TEXT, { acceptNode: (t) => ((t.parentElement as Element)?.closest(".rd-sref") ? 2 : 1) });
  const L: Text[] = [];
  while (w.nextNode()) L.push(w.currentNode as Text);
  for (const t of L) {
    const r = fn(t.textContent ?? "");
    if (r != null && r !== t.textContent) {
      const sp = document.createElement("span");
      sp.innerHTML = r;
      t.replaceWith(...sp.childNodes);
      n++;
    }
  }
  return n ? d.innerHTML : null;
}
const tint = (t: string) => `<span class="rd-vtint">${esc(t)}</span>`;

function formal(html: string): string | null {
  const R: [RegExp, string][] = [
    [/\bHallo (\p{L}+),/u, "Guten Tag $1,"],
    [/\bHi (\p{L}+)/u, "Guten Tag $1"],
    [/\bdanke für\b/, "vielen Dank für"],
    [/\bPasst euch\b/, "Passt es Ihnen"],
    [/\bPasst dir\b/, "Passt es Ihnen"],
    [/\beuch\b/g, "Ihnen"],
    [/\bdir\b/g, "Ihnen"],
    [/\bViele Grüße\b/, "Mit freundlichen Grüßen"],
    [/\bLiebe Grüße\b/, "Mit freundlichen Grüßen"],
  ];
  return walk(html, (t) => {
    let o = t;
    let hit = false;
    for (const [re, to] of R)
      o = o.replace(re, (...m) => {
        hit = true;
        return "\u0001" + (m[0] as string).replace(re, to) + "\u0002";
      });
    return hit ? esc(o).replace(/\u0001([^\u0002]*)\u0002/g, (_, x) => `<span class="rd-vtint">${x}</span>`) : null;
  });
}
function moveDate(html: string, day: string): string | null {
  const cnt: Record<string, number> = {};
  html.replace(/<span class="rd-mono rd-sref[^>]*>.*?<\/span>/g, "").replace(/\b(\d{1,2})\. (Dez|Jan|Feb|Nov)/g, (_m, d) => ((cnt[d] = (cnt[d] ?? 0) + 1), ""));
  const top = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
  if (!top || top === day) return null;
  return walk(html, (t) => (t.includes(top + ". ") ? esc(t).split(new RegExp(`\\b${top}\\. `)).join(`<span class="rd-vtint">${day}. </span>`) : null));
}

/** Ticket and calendar fields from a plain sentence ("Anna, Freitag, hoch"). */
function rowEdits(it: Item, l: string): [string, string][] {
  const b = it.body;
  const rows = b.k === "ticket" || b.k === "event" ? b.rows : [];
  const has = (lab: string) => rows.some((r) => r[0] === lab);
  const out: [string, string][] = [];
  if (b.k === "ticket") {
    const lead = l.match(/^\s*([a-zäöüß]+)\s*,/)?.[1];
    const nm = lead && !(lead in WD) && !/^(hoch|normal|niedrig|dringend|offen|erledigt)$/.test(lead) ? lead : l.match(/\b(mich)\b/)?.[1];
    if (nm && has("Zuständig")) out.push(["Zuständig", nm === "mich" ? "Alex" : cap(nm)]);
    const wd = Object.keys(WD).find((d) => l.includes(d));
    if (wd && has("Fällig")) out.push(["Fällig", nextDay(wd)]);
    const stt = l.match(/\b(im test|in arbeit|erledigt|offen)\b/)?.[1];
    if (stt && has("Status")) out.push(["Status", cap(stt)]);
    const pr = l.match(/\b(hoch|normal|niedrig|dringend)\b/)?.[1];
    if (pr && !/warum/.test(l) && has("Priorität")) out.push(["Priorität", cap(pr)]);
  }
  if (b.k === "event") {
    const wd = Object.keys(WD).find((d) => l.includes(d));
    const tm = l.match(/\b(\d{1,2})[:.](\d{2})\b/);
    if ((wd || tm) && has("Wann")) out.push(["Wann", `${wd ? WD[wd] : "Di"}, ${tm ? `${tm[1]}:${tm[2]}` : "11:30"}`]);
    const m = l.match(/(\d{2,3})\s*min/);
    if (m && has("Dauer")) out.push(["Dauer", `${m[1]} min`]);
  }
  return out;
}

export interface FokusCtx {
  it: Item;
  user: string;
  agent: string;
  /** The draft as prepared (html), for text items. */
  draft: () => string | null;
}

/** Alex said something in the margin. */
export async function focSay(c: FokusCtx, text: string) {
  const { it } = c;
  const f = fxOf(it.id);
  if (f.busy) return;
  say(it.id, { r: "u", t: text });
  const l = text.toLowerCase();
  const reply = (t: string, o: Partial<FMsg> = {}) => say(it.id, { r: "j", t, ...o });
  const change = (ch: Change, t: string) => {
    const i = fxOf(it.id).ch.length;
    setFx(it.id, { ch: [...fxOf(it.id).ch, ch] });
    reply(t, { chg: i });
  };

  // Bigger than an edit: offer a session.
  if (/\b(kontext|prüf|finde|bau|teste|untersuch|recherch|repariere|fix)/.test(l) && !/\?$/.test(l)) return reply("Das ist mehr als eine Änderung. Soll ich daraus eine Session machen?", { offer: true });

  const b = it.body;
  // Decision: pick the option named in the sentence.
  if (b.k === "decision" && b.options.length && !/\?$/.test(l)) {
    const i = b.options.findIndex((o) => l.includes(o.label.toLowerCase().split(" ")[0].slice(0, 6)));
    if (i >= 0) {
      const prev = stOf(it.id).opt ?? null;
      patch(it.id, { opt: i });
      return change({ label: b.options[i].label, opt: [prev, i] }, `${b.options[i].label} ist ausgewählt. Bestätigen kannst du unten mit ${it.action}.`);
    }
  }
  // Ticket / calendar fields.
  if ((b.k === "ticket" || b.k === "event") && !/\?$/.test(l)) {
    const e = rowEdits(it, l);
    if (e.length) {
      const ov = { ...(stOf(it.id).rows ?? {}) };
      const rows: [string, string | undefined, string][] = e.map(([lab, v]) => [lab, ov[lab], v]);
      for (const [lab, v] of e) ov[lab] = v;
      patch(it.id, { rows: ov });
      return change({ label: "Felder", rows }, e.map(([lab, v]) => `${lab} auf ${v}`).join(", ") + " geändert.");
    }
  }
  // Text drafts: formal tone and dates are sure edits.
  const html = draftHtml(it, c.draft);
  const prevText = stOf(it.id).text ?? null;
  if (html != null && !/\?$/.test(l)) {
    let cur = html;
    const done: string[] = [];
    if (/förml|formell|höflich|siez/.test(l)) {
      const r = formal(cur);
      if (r) (cur = r), done.push("förmlicher formuliert");
    }
    const m = l.match(/\b(?:auf|am|zum|den)\s+(\d{1,2})\.?/);
    if (m && /termin|datum|dez|tag|auf \d|am \d/.test(l)) {
      const r = moveDate(cur, String(+m[1]));
      if (r) (cur = r), done.push(`Termin auf ${+m[1]}. geändert`);
    }
    if (done.length) {
      patch(it.id, { text: cur });
      const t = done.join(", ");
      return change({ label: t, before: prevText, after: cur }, cap(t) + ".");
    }
  }

  // Everything else: ask Jeff, with the item as context.
  setFx(it.id, { busy: true });
  try {
    const ctx = [
      `Eingang-Ding: ${it.title}`,
      `Art: ${it.kind}`,
      html != null ? `Entwurf (in ${c.user}s Namen, noch nicht gesendet):\n${plain(html)}` : "",
      b.k === "decision" ? `Frage: ${b.question}\nOptionen: ${b.options.map((o) => o.label).join(", ")}` : "",
      b.k === "chat" || b.k === "thread" ? `Verlauf:\n${b.history.map((m) => `${m.author}: ${m.text}`).join("\n")}` : "",
      b.k === "mail" ? `Mail:\n${b.history.map((m) => `${m.author}: ${m.text}`).join("\n")}` : "",
      "",
      `Du arbeitest mit ${c.user} an diesem Ding im Eingang der App. Antworte kurz, auf Deutsch, ohne Ausrufezeichen.`,
      "Schreib Markdown. Einen Vorschlag für eine Nachricht setzt du allein in einen Block zwischen zwei Zeilen ``` (ohne Sprache); die App zeigt ihn als Entwurf zum Übernehmen.",
      html != null ? "Wenn du den Entwurf änderst: ein kurzer Satz, was du geändert hast, dann der ganze neue Entwurf zwischen <entwurf> und </entwurf>." : "",
      "Sende, poste oder ändere nichts außerhalb dieses Gesprächs. Das erledigt die App erst nach Alex' Ja.",
    ]
      .filter(Boolean)
      .join("\n");
    const r = await post<{ chat: string; text: string }>("/api/ask", { text, context: ctx, chat: fxOf(it.id).chat, title: it.title });
    if (!fxOf(it.id).chat) setFx(it.id, { chat: r.chat });
    const out = r.text;
    setFx(it.id, { busy: false });
    const m = out.match(/<entwurf>([\s\S]*?)<\/entwurf>/i);
    const note = out.replace(/<entwurf>[\s\S]*?<\/entwurf>/i, "").trim() || "Entwurf geändert.";
    if (m && html != null) {
      const after = `<span class="rd-vtint">${asHtml(m[1])}</span>`;
      patch(it.id, { text: after });
      return change({ label: "Entwurf", before: prevText, after }, note);
    }
    reply(out.trim() || "Dazu habe ich nichts weiter.");
  } catch {
    setFx(it.id, { busy: false });
    reply(`${c.agent} ist gerade nicht erreichbar. Kleine Änderungen wie förmlicher, ein anderes Datum oder Ticket-Felder gehen auch ohne.`, { err: true });
  }
}

/** Undo change i and every later one. */
export function focUndo(it: Item, i: number) {
  const f = fxOf(it.id);
  const ch = f.ch.map((c) => ({ ...c }));
  let text = stOf(it.id).text;
  const rows = { ...(stOf(it.id).rows ?? {}) };
  let opt = stOf(it.id).opt ?? null;
  for (let k = ch.length - 1; k >= i; k--) {
    const c = ch[k];
    if (c.undone) continue;
    if (c.rows) for (const [lab, before] of c.rows) before === undefined ? delete rows[lab] : (rows[lab] = before);
    else if (c.opt) opt = c.opt[0];
    else if (c.before !== undefined) text = c.before ?? undefined;
    c.undone = true;
  }
  patch(it.id, { text, rows, opt, fx: { ...f, ch } });
}

/** "Übernehmen" on a draft in Jeff's answer: it becomes the item's draft (left), with undo. */
export function focUse(it: Item, text: string) {
  const before = stOf(it.id).text ?? null;
  const after = asHtml(text);
  const i = fxOf(it.id).ch.length;
  patch(it.id, { text: after, fx: { ...fxOf(it.id), ch: [...fxOf(it.id).ch, { label: "Entwurf", before, after }] } });
  say(it.id, { r: "j", t: "Übernommen. Der Entwurf steht links.", chg: i });
}

export const changeCount = (id: string) => (stOf(id).fx?.ch ?? []).filter((c) => !c.undone).length;
export const setConf = (id: string, conf: Fx["conf"]) => setFx(id, { conf });
export { fxOf, tint };

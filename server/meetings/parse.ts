// Reading one meeting note (a Recall transcript in the team vault, calls/<kategorie>/<datum>_<titel>--<id8>.md).
// Ported from legacy-app (legacy-app-v2/server/meetings.ts, Alex released the port on 8 Dec); pure functions, no I/O.
// Never returned: participant emails, the signed video_url and the "## Meeting" block (it repeats both).

export type MeetingLine = { ts: string; who: string; text: string };
export type Promise_ = { wer: string; text: string; bis: string | null; ts: string | null };
export type MeetingSummary = {
  kernpunkte: string[];
  entscheidungen: string[];
  zusagen: Promise_[];
  fragen: { text: string; ts: string | null }[];
  momente: { ts: string; text: string }[];
  generatedAt: string;
  /** "vault": written into the note already (Gemini notes, Google Meet, Close); "hermes": made by Jeff. */
  origin?: "vault" | "hermes";
  /** A conversation with Jeff (talk.ts): the Bereiche it is about, and how many turns the summary read. */
  bereiche?: string[];
  turns?: number;
};

// ---- who is Alex ----

let ME: string[] = [];
/** The names that are Alex in transcripts and participant lists (config: user.name and meetings.me). */
export const setMe = (names: string[]) => void (ME = names.map((s) => s.trim().toLowerCase()).filter(Boolean));
export const isMe = (name: string) => ME.includes(name.trim().toLowerCase()) || /^(ich|du)$/i.test(name.trim());

/** Free text from notes can carry addresses and signed links; neither leaves the server. */
export const scrub = (s: string) => s.replace(/[\w.%+-]+@[\w-]+(\.[\w-]+)+/g, "[E-Mail]").replace(/https?:\/\/\S*(X-Amz|amazonaws)\S*/gi, "[Link]");
const unquote = (s: string) => s.trim().replace(/^"(.*)"$/, "$1").replace(/\\"/g, '"');
/** Mailboxes and tool accounts that show up as participants but are not people ("info@", "umut.calendar@"). */
const MAILBOX = /^(info|kontakt|contact|post|office|support|noreply|no reply|mail|hello|hallo|admin|service|run|immo|[\p{L}.\s-]*calendar)$/iu;

/** A readable person name, or "" for mailboxes, speaker labels and handles: "Kap6" → "Kap", "ben" → "Ben". */
export function cleanName(raw: string): string {
  let s = raw.replace(/\s+/g, " ").trim();
  if (!s || /^(sprecher|speaker)\s*\d+$/i.test(s) || /^unknown$/i.test(s) || /^[^\s]*\d{2,}[^\s]*$/.test(s)) return "";
  s = s.replace(/(\p{L})\d+(?=\s|$)/gu, "$1");
  if (/\d/.test(s) || MAILBOX.test(s)) return "";
  if (s === s.toLowerCase()) s = s.replace(/(^|[\s-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
  return s;
}

/** "Ben Bauer (bot@x.ch)" → "Ben Bauer"; a bare address keeps its local part as a name ("a.example@…" → "A Example"). */
export function nameOf(p: string) {
  const s = unquote(p).replace(/\s*\([^)]*@[^)]*\)\s*$/, "").trim();
  return cleanName(s.includes("@") ? s.split("@")[0].replace(/[._]+/g, " ") : s);
}
/** The address in "Name (a@b.c)" or a bare address, lower case; "" without one. Kept on the server only. */
export const emailOf = (p: string) => (unquote(p).match(/[\w.%+-]+@[\w-]+(\.[\w-]+)+/)?.[0] ?? "").toLowerCase();

/** One entry per person: case variants merge, a bare first name goes when the full name is also there. */
export function dedupePeople(names: string[]): string[] {
  const out: string[] = [];
  for (const n of names) if (n && !out.some((o) => o.toLowerCase() === n.toLowerCase())) out.push(n);
  return out.filter((n) => !out.some((o) => o !== n && o.toLowerCase().startsWith(`${n.toLowerCase()} `)));
}

/** Titles that name no topic: never a series. */
const GENERIC_SERIES = /^(manueller meeting call|meeting|call|austausch|besprechung|termin|test)$/;
/** Customer meetings with a shared template title ("Go Live acme"): a series per customer. */
const PER_GUEST = /acme|^(go live|kick off|follow up|austausch)\b/;
/** Series key: the title without dates, counters and case ("Weekly Meeting 12.10." → "weekly meeting"); "" = none. */
export function seriesOf(title: string, people: string[] = []) {
  const key = title
    .toLowerCase()
    .replace(/\d{1,4}[./-]\d{1,2}([./-]\d{2,4})?\.?/g, "")
    .replace(/(?<![\p{L}\d])#?\d+(?![\p{L}\d])/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  if (!key || GENERIC_SERIES.test(key)) return "";
  const guests = people.filter((p) => !isMe(p)).map((p) => p.toLowerCase()).sort();
  return PER_GUEST.test(key) && guests.length ? `${key} :: ${guests[0]}` : key;
}

export function parseFrontmatter(text: string): Record<string, string | string[]> {
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  const out: Record<string, string | string[]> = {};
  if (!m) return out;
  let list: string | null = null;
  for (const line of m[1].split("\n")) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && list) {
      (out[list] as string[]).push(unquote(item[1]));
      continue;
    }
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!kv) continue;
    if (kv[2] === "") {
      list = kv[1];
      out[list] = [];
    } else {
      list = null;
      out[kv[1]] = unquote(kv[2]);
    }
  }
  return out;
}

// ---- transcript ----

const LINE = /^\*\*\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*([^:*]+?):\*\*\s*(.*)$/;
/** "Sprecher 1: …" (Close) or "Ben Bauer: …" without a time stamp. */
const PLAIN = /^([\p{L}][\p{L}\p{N} .'-]{0,38}):\s+(.+)$/u;
const TRANSCRIPT_HEAD = /^## (Transkript|Volles Transkript|Notizen & Transkript[^\n]*|Transcript)\s*$/m;

/** Recall/Deepgram `**[mm:ss] Name:** text`, Close `Sprecher 0: text`, or free text (Gemini, Google Meet) as paragraphs. */
export function parseTranscript(text: string): MeetingLine[] {
  const at = text.search(TRANSCRIPT_HEAD);
  if (at < 0) return [];
  const body = text.slice(at).split("\n").slice(1);
  const end = body.findIndex((l) => /^## /.test(l));
  const rows = end < 0 ? body : body.slice(0, end);
  const out: MeetingLine[] = [];
  let free = false;
  for (const raw of rows) {
    const line = raw.trim();
    if (!line) {
      free = false;
      continue;
    }
    const m = line.match(LINE);
    if (m) {
      out.push({ ts: m[1], who: m[2].trim(), text: scrub(m[3].trim()) });
      free = false;
      continue;
    }
    const p = line.match(PLAIN);
    if (p && !/^https?$/i.test(p[1])) {
      out.push({ ts: "", who: p[1].trim(), text: scrub(p[2].trim()) });
      free = false;
      continue;
    }
    const last = out[out.length - 1];
    if (last && (free || last.who)) last.text += ` ${scrub(line)}`;
    else out.push({ ts: "", who: "", text: scrub(line) });
    free = true;
  }
  return out;
}

// ---- summaries already in the note ----

const KERN = /^(tl;?dr|zusammenfassung|summary|kurzfassung|ausgang|outcome)$/i;
const DEC = /^(decisions|entscheidungen|beschl(ü|ue)sse)$/i;
const ACT = /^(action items|next steps|n(ä|ae)chste schritte|to-?dos|aufgaben)$/i;
const ASK = /^(open questions|offene fragen)$/i;
const clean = (s: string) => scrub(s.replace(/\*\*/g, "").replace(/\s+/g, " ").trim());

/** Items of one section: bullets (with wrapped continuation lines) or paragraphs. */
function itemsOf(lines: string[]): string[] {
  const out: string[] = [];
  let open = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      open = false;
      continue;
    }
    const b = line.match(/^[-*]\s+(.*)$/);
    if (b) {
      out.push(b[1]);
      open = true;
    } else if (open && out.length) out[out.length - 1] += ` ${line}`;
    else {
      out.push(line);
      open = true;
    }
  }
  return out.map(clean).filter(Boolean);
}

/** "[ ] Anna, Ben: text", "[x] …", "[the team owner] Thema: text" or plain text. */
export function promiseOf(item: string): Promise_ {
  let s = item.replace(/^\[[ xX]\]\s*/, "");
  let wer = "";
  const tagged = s.match(/^\[([^\]]+)\]\s*(.*)$/);
  if (tagged) {
    wer = tagged[1].trim();
    s = tagged[2];
  } else {
    const named = s.match(/^([^:]{2,60}):\s+(.+)$/);
    if (named && /^[\p{Lu}]/u.test(named[1])) {
      wer = named[1].trim();
      s = named[2];
    }
  }
  const bis = s.match(/\bbis (zum |zur )?([0-9]{1,2}\.[0-9.]*|Montag|Dienstag|Mittwoch|Donnerstag|Freitag|morgen|heute|Ende [\p{L}]+)/u)?.[2] ?? null;
  return { wer, text: clean(s), bis, ts: null };
}

/** The note's own summary sections (Gemini, the Google Meet import, the Close pipeline), or null. */
export function parseVaultSummary(text: string, at: string): MeetingSummary | null {
  const body = text.replace(/^---\n[\s\S]*?\n---\n?/, "");
  const cut = body.search(TRANSCRIPT_HEAD);
  const head = cut < 0 ? body : body.slice(0, cut);
  const sections = new Map<string, string[]>();
  let cur: string | null = null;
  for (const line of head.split("\n")) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) {
      cur = h[1];
      sections.set(cur, []);
      continue;
    }
    if (cur && line.trim() !== "---") sections.get(cur)!.push(line);
  }
  const pick = (re: RegExp) => [...sections].filter(([k]) => re.test(k.trim())).flatMap(([, v]) => itemsOf(v));
  const s: MeetingSummary = { kernpunkte: pick(KERN), entscheidungen: pick(DEC), zusagen: pick(ACT).map(promiseOf), fragen: pick(ASK).map((text) => ({ text, ts: null })), momente: [], generatedAt: at, origin: "vault" };
  return s.kernpunkte.length || s.entscheidungen.length || s.zusagen.length || s.fragen.length ? s : null;
}

/** The note's id: the eight hex characters after "--" (Recall), else the file name. */
export const idOf = (file: string) => file.match(/--([0-9a-f]{6,})\.md$/i)?.[1] ?? file.replace(/\.md$/, "").replace(/[^\w-]+/g, "-").slice(-80);

// ---- Hermes' summary ----

export function summaryPrompt(file: string): string {
  return [
    `Lies das Meeting-Transkript ${file} (nur lesen, nichts schreiben).`,
    `"Alexander" bin ich (Alex). Antworte ausschliesslich mit einem JSON-Objekt ohne Markdown, auf Deutsch, knapp:`,
    `{"kernpunkte":["…"],"entscheidungen":["…"],"zusagen":[{"wer":"Name","text":"…","bis":"Frist oder null","ts":"mm:ss oder null"}],`,
    `"fragen":[{"text":"offene Frage","ts":"mm:ss oder null"}],"momente":[{"ts":"mm:ss","text":"wichtige Stelle"}]}`,
    `Hoechstens 5 Kernpunkte, 6 Momente. Leere Listen, wenn nichts zutrifft. Keine E-Mail-Adressen, keine Links.`,
  ].join(" ");
}

const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()) : []);
const str = (v: unknown) => (typeof v === "string" && v.trim() && v.trim() !== "null" ? v.trim() : null);

/** Hermes' answer (JSON somewhere in the output) as a summary. */
export function parseSummary(out: string, now = new Date()): MeetingSummary {
  const s = out.indexOf("{"),
    e = out.lastIndexOf("}");
  if (s < 0 || e <= s) throw new Error("Jeff hat keine Zusammenfassung geliefert.");
  const raw = JSON.parse(out.slice(s, e + 1)) as Record<string, unknown>;
  const objs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
  return {
    kernpunkte: strs(raw.kernpunkte).map(scrub),
    entscheidungen: strs(raw.entscheidungen).map(scrub),
    zusagen: objs(raw.zusagen)
      .filter((z) => str(z.text))
      .map((z) => ({ wer: str(z.wer) ?? "", text: scrub(str(z.text)!), bis: str(z.bis), ts: str(z.ts) })),
    fragen: objs(raw.fragen)
      .filter((f) => str(f.text))
      .map((f) => ({ text: scrub(str(f.text)!), ts: str(f.ts) })),
    momente: objs(raw.momente)
      .filter((m) => str(m.ts) && str(m.text))
      .map((m) => ({ ts: str(m.ts)!, text: scrub(str(m.text)!) })),
    generatedAt: now.toISOString(),
    origin: "hermes",
  };
}

/** A promise is Alex's when one of its owners is him. */
export const mine = (z: Promise_) => z.wer.split(/,\s*/).some((w) => isMe(w));

// Hermes' context compaction: when a session grows too long, Hermes sums up the older turns in a block meant for the
// model only, and stores it as a user or an assistant row, sometimes with real words in the same row. Neither Alex nor
// Jeff wrote it, so no reader of the raw rows shows it; the real words stay whole. Server and page read the rows
// through `ownRows`, BEFORE the app's note is cut (appNote.ts): the block quotes such notes itself.
// The markers are Hermes' own (hermes-agent, session_rules/turns.py). Its flag `_compressed_summary` does not reach us
// through session.resume, so the form decides: Hermes writes its markers on lines of their own and starts the block with
// a fixed sentence. A marker quoted in normal text matches neither, and nothing is cut.
//
// The same goes for what Alex says while Jeff works (a steer): Hermes stores it as a user row of its own
// (display_kind "steer") in a frame for the model, copies it when it compacts (a plain row, or behind a message or a
// summary), and hung it on a tool's result before it had its own row. It is Alex's message: his words show without the
// frame, once, where he said them.
import { APP_NOTE, sentParts } from "./appNote.ts";

const HEAD = /^\[CONTEXT COMPACTION [—-] REFERENCE ONLY\]/;
const HEAD_TEXT = "[CONTEXT COMPACTION — REFERENCE ONLY] Earlier turns were compacted";
const LEGACY_HEAD = "[CONTEXT SUMMARY]:";
const PRIOR = "[PRIOR CONTEXT — for reference only; not a new message]";
const DELIM = /^\[END OF PRIOR CONTEXT — COMPACTION SUMMARY BELOW\][ \t]*$/gm;
const END = /^--- END OF CONTEXT SUMMARY — respond to the message below, not the summary above ---[ \t]*$/m;
const FRAME = "[STILL IN PROGRESS — this is the active request, restated after the compaction boundary because it was not finished yet. Continue it; do not start over.]";
const TASK = /^## (?:Historical Task Snapshot|Active Task)\s*$/m;

/** Whether the text starts with a real block: Hermes' fixed sentence, or a model's rewording of it (then with the task
 *  section every block has). */
function isBlock(t: string): boolean {
  if (t.startsWith(LEGACY_HEAD)) return true;
  const head = HEAD.exec(t)?.[0];
  if (!head) return false;
  const rest = t.slice(head.length);
  return rest.startsWith(" Earlier turns were compacted") || (/compacted|handoff/i.test(rest.slice(0, 400)) && TASK.test(rest));
}

/** A row's text without the block: what stood before it and what follows it. null = there is no block in it. */
function around(raw: string): { before: string; after: string } | null {
  const t = raw.trimStart();
  if (isBlock(t)) {
    const end = END.exec(t);
    return { before: "", after: end ? t.slice(end.index + end[0].length).replace(/^\s*\n/, "") : "" };
  }
  if (!t.startsWith(PRIOR)) return null;
  for (const d of t.matchAll(DELIM)) {
    const below = around(t.slice(d.index + d[0].length));
    if (!below) continue;
    let before = t.slice(0, d.index).trim();
    while (before.startsWith(PRIOR)) before = before.slice(PRIOR.length).trim();
    // Compacted more than once: what follows the first block may hold the next delimiter and block.
    const more = after(below.after);
    return { before: around(before) ? ownText(before) : before, after: more };
  }
  return null;
}
/** What follows a block in a row that was compacted again: the next delimiter with its block goes too. */
function after(t: string): string {
  for (const d of t.matchAll(DELIM)) {
    const below = around(t.slice(d.index + d[0].length));
    if (below) return [t.slice(0, d.index).trim(), after(below.after)].filter(Boolean).join("\n\n");
  }
  return t;
}

const framed = (t: string) => t.trimStart().startsWith(FRAME);
const unframed = (t: string) => t.trimStart().slice(FRAME.length).replace(/^\n/, "");

/** One text without the block (an answer as it completes, a line of the search index). */
export function ownText(raw: string): string {
  const x = around(raw);
  if (!x) return framed(raw) ? unframed(raw) : raw;
  return [x.before, framed(x.after) ? unframed(x.after) : x.after].filter((t) => t.trim()).join("\n\n");
}

/** The same while an answer is still streaming in: text that so far reads like the start of a block waits. */
export function liveText(raw: string): string {
  const t = raw.trimStart();
  return t && HEAD_TEXT.startsWith(t) ? "" : ownText(raw);
}

const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p: any) => (typeof p === "string" ? p : (p?.text ?? ""))).join("") : "");
/** How far back a repeated request looks for itself: it is the one Jeff was working on, so among Alex's last ones. */
const NEAR = 10;
const words = (t: string) => sentParts(t).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);

const OPEN_LINE = String.raw`\[OUT-OF-BAND USER MESSAGE — a direct message from the user[^\]\n]*\][ \t]*\n`;
const CLOSE = "\n[/OUT-OF-BAND USER MESSAGE]";
const STARTS = new RegExp(`^${OPEN_LINE}`);
const BETWEEN = new RegExp(String.raw`\n\[/OUT-OF-BAND USER MESSAGE\]\s*\n${OPEN_LINE}`);
const INNER = new RegExp(String.raw`\n\n(?=${OPEN_LINE})`, "g");

/** The messages in a text that is nothing but frames; null when it is anything else. */
function frames(raw: string): string[] | null {
  const t = raw.trim();
  const open = STARTS.exec(t)?.[0];
  if (!open || !t.endsWith(CLOSE)) return null;
  const all = t.slice(open.length, -CLOSE.length).split(BETWEEN);
  return all.some((x) => `${x}\n`.includes(`${CLOSE}\n`)) ? null : all;
}
/** A text with frames at its end: what stands before them, and the messages in them. */
function trailing(t: string): { own: string; said: string[] } | null {
  if (!t.trimEnd().endsWith(CLOSE)) return null;
  for (const m of t.matchAll(INNER)) {
    const said = frames(t.slice(m.index));
    if (said) return { own: t.slice(0, m.index), said };
  }
  return null;
}
/** Alex's text without the frame. Behind other words a frame is Hermes' only when the app's note ends those words
 *  (Alex's own quote stands before the note), or when `known` says he really said it. */
function steered(t: string, known: (said: string) => boolean = () => false): { own: string; said: string[] } | null {
  const all = frames(t);
  if (all) return { own: "", said: all };
  const x = trailing(t);
  return x && (x.own.includes(APP_NOTE) || x.said.every(known)) ? x : null;
}

/** A line of the search index as its writer wrote it: without the block and the frame. */
export function ownWords(raw: string): string {
  const t = ownText(raw);
  const x = steered(t);
  return x ? [x.own.split(APP_NOTE)[0], ...x.said.flatMap(sentParts)].filter((p) => p.trim()).join("\n\n") : t;
}

/** The stored rows as the two of them wrote them (block and frame gone). A request Hermes repeats after a block (it was still being worked on)
 *  stays only when the history does not have it. Rows without a block are passed on as they are; nothing is changed. */
export function ownRows(raw: any[] | null | undefined): any[] {
  return withoutFrames(withoutBlocks(raw ?? []));
}

function withoutBlocks(raw: any[]): any[] {
  const out: any[] = [];
  const recent: string[][] = []; // Alex's messages so far, each as its parts
  const uids = new Set<string>();
  const put = (m: any) => {
    out.push(m);
    if (m.role !== "user" || m.display_kind) return;
    recent.push(words(textOf(m.content)));
    if (m.message_uid) uids.add(m.message_uid);
  };
  const again = (m: any, text: string) => {
    if (m.role === "user" && m.message_uid && uids.has(m.message_uid)) return;
    const known = new Set(recent.slice(-NEAR).flat());
    const parts = words(text);
    if (!parts.length || parts.every((p) => known.has(p))) return;
    const { tool_calls: _calls, reasoning: _r, reasoning_content: _rc, ...rest } = m;
    put({ ...rest, role: "user", content: text });
  };
  for (const m of raw) {
    if (m?.role !== "user" && m?.role !== "assistant") {
      out.push(m);
      continue;
    }
    const text = textOf(m.content);
    const x = around(text);
    if (!x) {
      if (m._compressed_summary) continue;
      if (m.role === "user" && framed(text)) again(m, unframed(text));
      else put(m);
      continue;
    }
    const replay = framed(x.after);
    const own = [x.before, replay ? "" : x.after].filter((t) => t.trim()).join("\n\n");
    // Jeff's tool calls in the same row are real: their results follow.
    if (own || (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length)) put({ ...m, content: own });
    if (replay) again(m, unframed(x.after));
  }
  return out;
}

function withoutFrames(raw: any[]): any[] {
  const out: any[] = [];
  const said = new Map<string, number>(); // what he said in a row of its own, and how often it has no copy yet
  const key = (t: string) => t.replace(/\s+/g, " ").trim();
  const known = (t: string) => said.has(key(t));
  let late: any[] = []; // said beside a tool's result: shown after the last result of that step
  const say = (m: any, t: string) => {
    if (!t.trim()) return;
    const { display_kind: _k, tool_calls: _c, tool_name: _n, tool_call_id: _i, ...rest } = m;
    return { ...rest, role: "user", content: t };
  };
  const copy = (t: string) => {
    const n = said.get(key(t)) ?? 0;
    if (n) said.set(key(t), n - 1);
    return n > 0;
  };
  for (const m of raw) {
    if (m?.role !== "tool" && late.length) out.push(...late), (late = []);
    if (m?.role === "tool") {
      const x = typeof m.content === "string" ? trailing(m.content) : null;
      out.push(x ? { ...m, content: x.own } : m);
      if (x) late.push(...x.said.map((t) => say(m, t)).filter(Boolean));
      continue;
    }
    if (m?.role !== "user" || (m.display_kind && m.display_kind !== "steer")) {
      out.push(m);
      continue;
    }
    const text = textOf(m.content);
    if (m.display_kind === "steer") {
      // Hermes says so: only the outer frame is its own, a frame quoted inside it is his text.
      const t = text.trim();
      const open = STARTS.exec(t)?.[0];
      const own = open && t.endsWith(CLOSE) ? t.slice(open.length, -CLOSE.length) : text;
      said.set(key(own), (said.get(key(own)) ?? 0) + 1);
      const row = say(m, own);
      if (row) out.push(row);
      continue;
    }
    const x = steered(text, known);
    if (!x) {
      out.push(m);
      continue;
    }
    if (x.own.trim()) out.push({ ...m, content: x.own });
    for (const t of x.said) if (!copy(t)) {
      const row = say(m, t);
      if (row) out.push(row);
    }
  }
  return [...out, ...late];
}

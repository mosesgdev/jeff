// The session registry: every session Jeff started, its Bereich, its Eingang item and the Buzz thread
// that carries it, kept on the server (data/sessions.json) so every device sees the same links.
//
// Sessions are private (rule from Alex, 2026-12-05, after a leak into #general): a session's content lives
// only in Jeff. Jeff never opens a Buzz thread for a session, never posts a session's answers into Buzz and
// never mirrors Alex's messages there. A session started from a Buzz thread keeps that thread as its
// source: replies there still reach the session as input, but nothing goes back out. Sharing something
// with the team is always Alex's own act, one message at a time, from the Buzz composer.
import { liteSessions, wantsLite } from "./lite.ts";
import { choicesIn } from "../../web/src/lib/choices.ts";
import * as nip19 from "nostr-tools/nip19";
import { config } from "../core/config.ts";
import { HttpError, need, route } from "../core/http.ts";
import { onHello, publish } from "../core/live.ts";
import { JsonFile } from "../core/state.ts";
import { allCommunities, onBuzzLoaded, onBuzzMessage, type BuzzCommunity } from "../buzz/index.ts";
import type { Msg } from "../buzz/store.ts";
import { ATTACHMENT_ONLY, HermesHarness, oneLine } from "./hermes.ts";
import { T3Harness } from "./t3.ts";
import { secretAnswer, vaultCopy } from "../../agent/http.ts";
import type { SessionAct } from "../../agent/types.ts";
import { classify, killWorker, noteProgress, progressIn, waitCandidates, workerLabel, workersByParent, type Worker } from "./workers.ts";
import { profileHome, profileOf } from "../hermes/runtime.ts";
import { homedir } from "node:os";
import { join } from "node:path";
import { cleanLine } from "./preview.ts";
import { scopeApproval } from "./approval.ts";
import { ownRows } from "../../web/src/lib/compaction.ts";
import { storedMessages, storedRaw } from "../hermes/rest.ts";
import { gatewayClient } from "../hermes/client.ts";
import { addNote, notesOf, withNotes } from "../hermes/commands.ts";
import type { OriginInfo, OriginTurn } from "../../web/src/lib/voiceOrigin.ts";
import { openerFor, openerText } from "../hermes/openers.ts";
import { isSlash } from "../../web/src/lib/slash.ts";
import { unsure } from "../../web/src/lib/liveTurn.ts";
import { NOTE_MARKER, onContextDue, stripNote, type Carried } from "../hermes/note.ts";
import { turnsOf, type Turn as PhoneTurn } from "../hermes/turns.ts";
import { keepUpload, keepWidgets, setAnswerSource, UPLOADS } from "../hermes/media.ts";
import { fileRef, splitFileRefs } from "../../web/src/lib/fileref.ts";
import { isPlaceholder, modelTitle, rankOf, titleSourceOf } from "./titles.ts";
import { sideTitle } from "../../web/src/lib/btw.ts";
import { activeProjectOf, projectBrief, projectOf, type Project } from "../projects/index.ts";
import { COORD_REMINDER, COORD_VERSION, coordinatorText } from "../projects/coordinatorText.ts";
import { autoProject, AUTO_LATER_MS } from "../projects/auto.ts";
import { spokenText, triage, type Place, type Triage } from "../projects/triage.ts";
import { callText, enough, something } from "../projects/callTopic.ts";
import { isNew, ownKind } from "../../web/src/lib/homeStatus.ts";
import type { Session as ViewSession } from "../../web/src/lib/sessions.ts";
import { AUTO_PROJECT } from "../../web/src/lib/autoProject.ts";
import type { Found } from "../../web/src/lib/answerArtifacts.ts";

/** Pictures and files sent with a message: at most 20, each with a name, a type and base64 data or an upload path. */
export function uploads(v: unknown): Upload[] {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > 20) throw new HttpError(400, "files: bis zu 20 Anhänge");
  return v.map((f: any) => {
    // Big files went to /api/uploads first; only paths in that folder are taken.
    if (typeof f?.name === "string" && typeof f?.path === "string") {
      if (!f.path.startsWith(UPLOADS + "/") || f.path.includes("/../")) throw new HttpError(400, "files: path liegt nicht in den Uploads");
      return { name: f.name.slice(0, 200) || "Anhang", mime: typeof f.mime === "string" ? f.mime : "application/octet-stream", data: "", path: f.path, size: typeof f.size === "number" ? f.size : undefined };
    }
    if (typeof f?.name !== "string" || typeof f?.data !== "string" || !f.data) throw new HttpError(400, "files: name und data fehlen");
    return { name: f.name.slice(0, 200) || "Anhang", mime: typeof f.mime === "string" ? f.mime : "application/octet-stream", data: f.data, ...(f.optional === true ? { optional: true } : {}) };
  });
}

/** A stored user turn as the phone shows it: the note stripped, `@image:` lines as picture links,
 *  trailing `@file:` refs as file names, `[Angehängte Datei: … → path]` lines (uploads, for the model only)
 *  as pictures or files (the page does the same in web/src/lib/hermes.ts userMsg). `files` stays a list
 *  of names for older phone builds; `fileInfo` carries the same files with a link and size. */
const unquote = (s: string) => s.trim().replace(/^[`"']|[`"']$/g, "");
export function userTurn(raw: string) {
  const lines = stripNote(raw).split(/\n+--- Attached Context ---/)[0].trimEnd().split("\n");
  const images: string[] = [];
  while (lines.length && /^@image:/.test(lines[0].trim())) images.push(`/api/media?path=${encodeURIComponent(unquote(lines.shift()!.trim().slice(7)))}`);
  while (lines.length && !lines[0].trim() && images.length) lines.shift();
  const info: { name: string; url?: string; size?: number }[] = [];
  while (lines.length && /^@file:/.test(lines[lines.length - 1].trim())) {
    const ref = unquote(lines.pop()!.trim().slice(6));
    info.unshift({ name: ref.split("/").pop() || ref });
  }
  const up = splitFileRefs(lines.join("\n"));
  for (const f of up.files) {
    if (f.image && f.url) images.push(f.url);
    else info.push({ name: f.name, ...(f.url ? { url: f.url } : {}), ...(f.size ? { size: f.size } : {}) });
  }
  const text = up.text.trim();
  return { role: "user" as const, text: text === ATTACHMENT_ONLY ? "" : text, ...(images.length ? { images } : {}), ...(info.length ? { files: info.map((f) => f.name), fileInfo: info } : {}) };
}

/** One line of the phone's transcript: everything Alex wrote is his ("user"), `answer` marks what answered a question. */
export function phoneTurn(m: PhoneTurn | { role: "note"; text: string }) {
  if (m.role !== "user" && m.role !== "joined" && m.role !== "answer") return m;
  return { ...userTurn(m.text), ...(m.at ? { at: m.at } : {}), ...(m.role === "answer" ? { answer: true } : {}) };
}

const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p: any) => p?.text ?? "").join("") : "");

/** A Hermes session's turns from the gateway: each user message, then everything Jeff said until the next
 *  one as one answer (tool calls and thoughts left out). */
async function gatewayMessages(native: string, profile?: string): Promise<{ role: "user" | "assistant"; text: string }[]> {
  const r = await gatewayClient(profile || undefined).rpc<any>("session.resume", { session_id: native });
  const out: { role: "user" | "assistant"; text: string }[] = [];
  for (const m of ownRows(r.messages)) {
    // Timeline rows (model switches, delegations) are not turns; a skill invocation is (shown as typed).
    if (m.display_kind && m.display_kind !== "skill_invocation") continue;
    const t = stripNote(textOf(m.content)).trim();
    if (!t || (m.role !== "user" && m.role !== "assistant")) continue;
    const last = out[out.length - 1];
    if (m.role === "assistant" && last?.role === "assistant") last.text += "\n\n" + t;
    else out.push({ role: m.role, text: t });
  }
  return out;
}
import { stepTurns } from "./turns.ts";
import { sessionKey, type Harness, type SessionRecord, type StartRequest, type Upload } from "./types.ts";

const file = new JsonFile<{ sessions: Record<string, SessionRecord> }>("sessions.json", { sessions: {} });
const harnesses = new Map<string, Harness>();

/** Whether applying `patch` to `s` changes anything (a missing field and `undefined` are the same). */
export function changes(s: object, patch: object) {
  const cur = s as Record<string, unknown>;
  return Object.entries(patch).some(([k, v]) => (v === undefined ? cur[k] !== undefined : JSON.stringify(v) !== JSON.stringify(cur[k])));
}

function update(harness: string, native: string, patch: Partial<SessionRecord> & { lastAnswer?: string; /** a turn ended without a new answer: the answer stays as read as it was */ keepRead?: boolean }) {
  const id = sessionKey(harness, native);
  const s = file.value.sessions[id];
  if (!s) return;
  const { lastAnswer, keepRead, ...rest } = patch;
  // A title only replaces one of the same or a lower source (derived < llm < user): Alex's own stays.
  if ("title" in rest || "titleSource" in rest) {
    const src = rest.titleSource ?? "derived";
    if (!rest.title?.trim() || rankOf(src) < rankOf(s.titleSource)) delete rest.title, delete rest.titleSource;
    else rest.titleSource = src;
  }
  // A throwaway question put away by its age (hideThrowaways) is back as soon as Alex writes or it works or waits.
  // A Wegwerf-Chat never comes into the lists that way (only "Behalten" does that).
  if (s.autoHidden && !s.ghost && !("archived" in rest) && (rest.wrote || rest.state === "running" || rest.state === "waiting")) (rest.archived = false), (rest.autoHidden = undefined);
  const before = s.state;
  const movedBefore = s.fallback?.at;
  const now = Date.now();
  // Alex opens a closed session again by writing to it or with "Wieder öffnen" (both clear closedAt).
  if (rest.state && rest.state !== "done" && s.closedAt && !("closedAt" in rest)) rest.closedAt = undefined;
  // While its batch workers run, a session that answered still counts as running (a server or a watcher never:
  // workers.ts classify).
  if (rest.state === "replied" && busyWorkers(native) > 0) (rest.state = "running"), (rest.heldByWorkers = true);
  // Workers taking the session up (replied → running) or letting it go (→ replied) without a new answer: the
  // answer Alex read stays read (its stateAt moves along with the state).
  const holdFlip = !lastAnswer && ((rest.heldByWorkers === true && before === "replied" && rest.state === "running") || (!!s.heldByWorkers && rest.heldByWorkers === false && before === "running" && rest.state === "replied"));
  // stateAt only grows, so two answers in the same millisecond are still two.
  const next = Math.max(now, (s.stateAt ?? 0) + 1);
  if (rest.state && rest.state !== before) rest.stateAt = next;
  // A new answer in the same state (Jeff answered again) is new for the Eingang too.
  else if (lastAnswer && !samePreview(cleanLine(oneLine(lastAnswer)), s.preview)) rest.stateAt = next;
  if (holdFlip && rest.stateAt && s.readStateAt != null && s.readStateAt === s.stateAt) rest.readStateAt = rest.stateAt;
  // An answer Alex had opened stays opened through a hold (it is not "neu" again: no new card, no push).
  if (holdFlip && rest.stateAt && s.seenAt != null && s.seenAt >= (s.stateAt ?? 0)) rest.seenAt = rest.stateAt;
  // After Alex wrote: a real answer, a wait or a failure ends the wait for his message. Back to replied without a
  // new answer (stopped, the message never arrived): the answer he read when he wrote stays read.
  if (s.wrote && !("wrote" in rest)) {
    if (lastAnswer || rest.state === "waiting" || rest.state === "failed" || rest.state === "done") rest.wrote = null;
    else if (rest.state === "replied" && before !== "replied") ((rest.wrote = null), (rest.readStateAt = rest.stateAt));
  }
  if (keepRead && rest.stateAt) rest.readStateAt = rest.stateAt;
  if (typeof rest.preview === "string") rest.preview = cleanLine(rest.preview);
  // The full approval text holds only while that approval waits (approval.ts).
  scopeApproval(rest);
  // An answer that ends with a question and lettered options becomes a choice card (Eingang, session page).
  if (lastAnswer && !rest.ask) rest.ask = choicesIn(lastAnswer);
  else if (rest.state === "running") rest.ask = null;
  // Whether the answer asks Alex something: such a session is never closed by a side effect.
  if (lastAnswer) rest.asks = !!rest.ask?.options.length || asksAlex(lastAnswer);
  // The answer itself (its start, cut at a word) for the Eingang card, which shows it in full on "Mehr".
  if (lastAnswer) rest.answer = answerText(lastAnswer);
  else if (rest.state === "running") rest.asks = false;
  // Nothing new (T3 re-reads its whole list on every change anywhere): no write, no new updatedAt, no event.
  // Each of these used to reach every open page and the iPhone, many times a second.
  if (!changes(s, rest)) return;
  file.update((v) => Object.assign(v.sessions[id], rest, { updatedAt: now }));
  publish({ t: "session.changed", session: file.value.sessions[id] });
  void lastAnswer; // never posted anywhere: sessions are private (see top of file)
  // A widget the answer names gets its lasting copy now, while Hermes' scratch file is fresh (hermes/media.ts).
  if (lastAnswer && s.harness === "hermes" && lastAnswer.includes("::preview")) void keepWidgets(id, lastAnswer);
  // A new answer of a harness that keeps a history: its user-message count, read right after (afterWrite).
  if (lastAnswer && rest.stateAt && harnesses.get(harness)?.lastTurn) confirmUsers(id);
  // A child (a T3 run an orchestrator started) reports a new answer, question or failure to its parent.
  if (file.value.sessions[id].parent && rest.stateAt) reportToParent(id);
  // Moved to another account after a rate limit (agent/fallback.ts): the parent hears that, once, in short.
  const moved = file.value.sessions[id].fallback;
  if (moved && moved.at !== movedBefore && file.value.sessions[id].parent) noteToParent(id, moved.text);
}

/* ---------- Child → parent ----------
 * Main session → orchestrator → worker: a session Jeff started on behalf of another one (the Hermes session
 * that called jeff_start_session) belongs to it. Each new answer, question or failure of the child goes into
 * the parent as its next message, so the orchestrator reviews it and hands Alex the result. Inside Jeff only:
 * nothing goes to Buzz. A short wait lets T3's full last words arrive (the list only has one line). */
const REPORT_WAIT = Number(process.env.JEFF_REPORT_WAIT_MS ?? 8_000);
const reported = new Map<string, number>();
const STATE_WORD: Partial<Record<SessionRecord["state"], string>> = { replied: "hat geantwortet", waiting: "wartet auf eine Entscheidung", failed: "hängt fest" };

export function reportText(child: SessionRecord): string {
  const t3 = child.harness.startsWith("t3");
  const body = (child.answer?.trim() || child.preview || "").trim();
  const ask = child.state === "waiting" && child.ask?.question ? `Frage: ${child.ask.question}${child.ask.options.length ? ` (Optionen: ${child.ask.options.map((o) => o.label).join(", ")})` : ""}` : "";
  return [
    `[Rückmeldung aus Unter-Session] ${t3 ? "T3" : "Hermes"} „${child.title}“ ${STATE_WORD[child.state] ?? child.state}.`,
    child.note ? `Stand: ${child.note}` : "",
    ask,
    body ? `\n${body}` : "",
    ``,
    `Session-Id: ${child.id}. Prüf das Ergebnis gegen deinen Auftrag und sag Alex kurz, was steht und was offen ist. Rückfragen an die Unter-Session mit jeff_session_send; Freigaben (Tools, PR, Merge, Deploy) entscheidet Alex. Diese Nachricht kommt von der Jeff-App, nicht von Alex.`,
  ]
    .filter((x, i) => x || i === 4)
    .join("\n");
}

/** A short line to the parent (no review request): the child goes on by itself. */
function noteToParent(id: string, text: string) {
  const child = file.value.sessions[id];
  const parent = child?.parent ? file.value.sessions[child.parent] : undefined;
  const h = parent && harnesses.get(parent.harness);
  if (!child || !parent || !h || child.side || child.branch) return;
  const msg = `[Hinweis aus Unter-Session] ${child.harness.startsWith("t3") ? "T3" : "Hermes"} „${child.title}“: ${text}\nSession-Id: ${child.id}. Nichts zu tun; die nächste Rückmeldung kommt von selbst. Diese Nachricht kommt von der Jeff-App, nicht von Alex.`;
  h.send(parent.native, msg, parent.area).catch((e: Error) => console.warn(`[sessions] note ${id} → ${parent.id} failed: ${e.message}`));
}

function reportToParent(id: string) {
  const s = file.value.sessions[id];
  if (!s?.parent || s.side || s.branch || !STATE_WORD[s.state]) return;
  const key = s.stateAt ?? s.updatedAt;
  if (reported.get(id) === key) return;
  reported.set(id, key);
  setTimeout(async () => {
    const child = file.value.sessions[id];
    // Moved on meanwhile (a newer state reports itself), or the child is gone.
    if (!child?.parent || (child.stateAt ?? child.updatedAt) !== key || !STATE_WORD[child.state]) return;
    // A rate-limit failure the agent moved to another account: its note went instead (noteToParent).
    if (child.state === "failed" && child.fallback) return;
    const parent = file.value.sessions[child.parent];
    const h = parent && harnesses.get(parent.harness);
    if (!parent || !h) return console.warn(`[sessions] ${id}: parent ${child.parent} unknown, report skipped`);
    try {
      await h.send(parent.native, reportText(child), parent.area);
      update(parent.harness, parent.native, { state: "running" });
    } catch (e) {
      console.warn(`[sessions] report ${id} → ${parent.id} failed: ${(e as Error).message}`);
      reported.delete(id);
    }
  }, REPORT_WAIT).unref?.();
}

/** A Hermes session Jeff did not start (Alex wrote to Jeff elsewhere) becomes known when it starts a child. */
export function adoptHermes(native: string, o: { area: string | null; title?: string; profile?: string }): SessionRecord {
  const id = sessionKey("hermes", native);
  const known = file.value.sessions[id];
  if (known) return known;
  const now = Date.now();
  file.update((v) => (v.sessions[id] = { id, harness: "hermes", native, area: o.area, title: o.title || "Hermes-Session", state: "running", stateAt: now, item: null, buzz: null, profile: o.profile, createdAt: now, updatedAt: now }));
  publish({ t: "session.changed", session: file.value.sessions[id] });
  // Without a title it would stay "Hermes-Session" for good (two looked alike, Alex 15 Dec): name it once its
  // child is recorded.
  if (!o.title) setTimeout(() => void fillTitle(id), 5_000).unref?.();
  return file.value.sessions[id];
}

/** Alex opens a "Jeff fragen" chat (server/asks) as a session: it joins the list as answered, opened and read, so it
 *  brings no card and no push by itself; its next answer is news like any session's. Its title is kept (Hermes only
 *  has the technical one). Throws when Hermes no longer has the chat. */
export async function adoptAsk(native: string, o: { title: string; area: string | null; at: number; busy: boolean }): Promise<SessionRecord> {
  const id = sessionKey("hermes", native);
  if (file.value.sessions[id]) return file.value.sessions[id];
  const last = (await harnesses.get("hermes")?.lastTurn?.(native)) ?? null;
  if (file.value.sessions[id]) return file.value.sessions[id];
  const text = last?.role === "assistant" ? stripNote(last.text).trim() : "";
  const now = Date.now();
  const area = o.area && config().areas.some((a) => a.id === o.area) ? o.area : null;
  file.update((v) => (v.sessions[id] = { id, harness: "hermes", native, area, title: o.title, titleSource: "user", state: o.busy ? "running" : "replied", ...(text ? { preview: cleanLine(oneLine(text)), answer: answerText(text) } : {}), stateAt: now, seenAt: now, readStateAt: now, ...(last?.users != null ? { users: last.users, usersAt: now } : {}), item: null, buzz: null, createdAt: o.at, updatedAt: now }));
  file.flush();
  publish({ t: "session.changed", session: file.value.sessions[id] });
  return file.value.sessions[id];
}

/** A session that still has a stock placeholder ("Hermes-Session") gets a telling one: its first user line, else
 *  "zu „<its first child>“", else its last line (the failure) in short with the start date. A model may name it better afterwards.
 *  Never touches a title Alex or a model gave. */
export async function fillTitle(id: string) {
  const s = file.value.sessions[id];
  if (!s || rankOf(s.titleSource) > 0 || !isPlaceholder(s.title, "")) return;
  const h = harnesses.get(s.harness) as (Harness & { messages?: (n: string, profile?: string) => Promise<{ role: string; text: string }[]> }) | undefined;
  const msgs = (await h?.messages?.(s.native, s.profile).catch(() => [])) ?? [];
  const first = msgs.find((m) => m.role === "user")?.text ?? "";
  const line = stripNote(first).split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith(">") && !l.startsWith("@")) ?? "";
  const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n).replace(/\s+\S*$/, "") + " …" : t);
  const kid = Object.values(file.value.sessions).filter((k) => k.parent === id).sort((a, b) => a.createdAt - b.createdAt)[0];
  const day = new Date(s.createdAt).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" });
  // Last resort in any state (a failed session may be closed meanwhile): its last line in short, with the date.
  const short = /Neustart/.test(s.preview ?? "") ? "Nach Neustart abgebrochen" : s.preview ? clip(s.preview, 40) : s.state === "failed" ? "Fehlgeschlagen" : "Hermes";
  const title = line ? clip(line, 70) : kid && !isPlaceholder(kid.title, "") ? `zu „${clip(kid.title, 60)}“` : `${short} · ${day}`;
  if (!title || !file.value.sessions[id] || rankOf(file.value.sessions[id].titleSource) > 0) return;
  update(s.harness, s.native, { title, titleSource: "derived" });
  if (first.trim()) void nameSession(id, first);
}

/** Links a session to its parent afterwards (or unlinks it with null). */
export function setParent(id: string, parent: string | null) {
  const s = file.value.sessions[id];
  if (!s) throw new HttpError(404, "unknown session");
  if (parent && !file.value.sessions[parent]) throw new HttpError(404, "unknown parent session");
  if (parent === id) throw new HttpError(400, "a session cannot be its own parent");
  file.update((v) => (v.sessions[id].parent = parent));
  publish({ t: "session.changed", session: file.value.sessions[id] });
  return file.value.sessions[id];
}

/** A turn was handed to a session from outside the page (an agent's follow-up). */
export function markRunning(id: string) {
  const s = file.value.sessions[id];
  if (!s) return;
  const closed = s.state === "done" && !!s.closedAt;
  update(s.harness, s.native, { state: "running" });
  // A follow-up to a closed child opens it again, in T3 too (as "Wieder öffnen"), so T3's "settled" does not
  // close it again at the end of the turn.
  if (closed) mirror(s, { type: "unsettle" });
}

/** What a harness reports (a turn ended, a question, an error). A session Alex closed stays closed: a late
 *  "turn ended" after the stop, or T3 re-reporting its list, must not bring it back into the Eingang. */
function fromHarness(harness: string, native: string, patch: Partial<SessionRecord> & { lastAnswer?: string; settled?: boolean }) {
  const s = file.value.sessions[sessionKey(harness, native)];
  // Done in T3 (settled there): done in Jeff too, once. Reopening in Jeff unsettles it in T3.
  const { settled, ...p0 } = patch;
  patch = p0;
  // Worked on again after Alex closed it (a watcher or a scheduled run woke it): open again, and unsettle it
  // in T3 so its "settled" does not close it right away. Only a run counts; a visit or an archive in T3 also
  // moves its time, but never starts one.
  if (s?.closedAt && s.state === "done" && (patch.state === "running" || patch.state === "waiting") && (patch.activeAt ?? 0) > s.closedAt + 10_000) {
    update(harness, native, patch);
    mirror(s, { type: "unsettle" });
    return;
  }
  if (settled && s && !s.closedAt && s.state !== "running" && s.state !== "waiting") patch = { ...patch, state: "done", closedAt: Date.now() };
  else if (settled && s?.closedAt) delete patch.state;
  if (s?.state === "done" && s.closedAt) {
    const { state, lastAnswer, ...rest } = patch;
    if (Object.keys(rest).length) update(harness, native, rest);
    return;
  }
  update(harness, native, patch);
}

/* ---------- Buzz thread → session ----------
 * Alex's own reply in the session's source thread goes to the session as its next message. Replies by
 * anyone else (teammates, other agents) are not forwarded. Jeff's own posts are never forwarded back. */
const sessionOfThread = (community: string, root: string | null) =>
  root ? Object.values(file.value.sessions).find((s) => s.buzz?.community === community && s.buzz.root === root) : undefined;

function nameOf(c: BuzzCommunity, pubkey: string) {
  return c.store.people.get(pubkey)?.name ?? pubkey.slice(0, 8);
}

async function forward(s: SessionRecord, c: BuzzCommunity, msgs: Msg[]) {
  const h = harnesses.get(s.harness);
  if (!h || !msgs.length) return;
  const text = msgs.map((m) => `${nameOf(c, m.pubkey)} (in Buzz): ${m.text}`).join("\n\n");
  const seen = Math.max(...msgs.map((m) => m.at));
  file.update((v) => (v.sessions[s.id].buzzSeen = Math.max(v.sessions[s.id].buzzSeen ?? 0, seen)));
  try {
    // An open question is answered with the reply; an approval is never decided from a Buzz message.
    const waits = h.waitingFor?.(s.native) ?? null;
    if (h.answer && waits === "question") await h.answer(s.native, { text });
    else await sendOwn(h, s, text);
    if (waits !== "approval") update(s.harness, s.native, { state: "running" });
  } catch (e) {
    console.warn(`[sessions] Buzz reply not delivered to ${s.id}: ${(e as Error).message}`);
    update(s.harness, s.native, { preview: `Antwort aus Buzz kam nicht an: ${(e as Error).message}`.slice(0, 200) });
  }
}

/** Alex's own Buzz pubkey (config user.buzz, hex or npub). */
function alexKey(): string | null {
  let pk = config().user.buzz ?? "";
  if (pk.startsWith("npub1")) {
    try {
      pk = nip19.decode(pk).data as string;
    } catch {
      return null;
    }
  }
  return /^[0-9a-f]{64}$/.test(pk) ? pk : null;
}

// Only Alex steers his session. A teammate's or another agent's reply in the source thread stays in Buzz
// (Jeff's pages show it) and never starts a turn: the session is private, and the team cannot direct it.
const fromSomeone = (c: BuzzCommunity, m: Msg) => m.pubkey !== c.me && m.pubkey === alexKey();

/** A new Buzz message: if it is a reply in a session's thread, the session gets it. Exported for tests. */
export async function onThreadMessage(c: BuzzCommunity, m: Msg) {
  if (!fromSomeone(c, m)) return;
  const s = sessionOfThread(c.info.id, m.root);
  if (s && m.at > (s.buzzSeen ?? 0)) await forward(s, c, [m]);
}
onBuzzMessage((c, m) => void onThreadMessage(c, m));

/* ---------- Reconcile: the card is the session's current state, not a snapshot ----------
 * Turns Alex has in the page go over its own live connection, so the server's harness never hears them.
 * Every minute (and when the app comes to the front) open Hermes sessions are checked against what Hermes
 * stored: a newer answer replaces the card's text and choices; Alex's own last message means the ball is
 * with Jeff, so the card leaves "Braucht dich". */
/** The same answer, whether its preview was cut at a word or mid-word (older previews). */
function samePreview(a?: string, b?: string) {
  const x = (a ?? "").replace(/ …$/, "");
  const y = (b ?? "").replace(/ …$/, "");
  return !!x && !!y && (x.startsWith(y) || y.startsWith(x));
}

const ANSWER_MAX = 2000;
export function answerText(t: string) {
  const x = stripNote(t).replace(/\n{3,}/g, "\n\n").trim();
  // Cut short: never inside a directive line (it would show raw; web/src/lib/answer.ts).
  return x.length <= ANSWER_MAX ? x : x.slice(0, ANSWER_MAX).replace(/\n[ \t]*::[a-zA-Z][\w-]*\{[^\n]*$/, "").replace(/\s+\S*$/, "") + " …";
}

/** Does an answer end by asking Alex something? Its last paragraph holds a question. */
export function asksAlex(text: string) {
  const paras = stripNote(text).replace(/```[\s\S]*?```/g, " ").trim().split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return /\?/.test(paras[paras.length - 1] ?? "");
}

/** Closing as a side effect (unlessAsking) leaves a session open while its answer asks Alex something. */
/** What Alex does with a T3 session in Jeff happens in T3 too (done = settled, reopened, archived, seen), so
 *  both show the same. Best effort: T3 may be asleep; Jeff's own state is already set. */
function mirror(s: SessionRecord, a: SessionAct) {
  const h = harnesses.get(s.harness);
  if (h instanceof T3Harness) void h.act(s.native, a).catch((e) => console.warn(`[t3] ${a.type} ${s.id}: ${(e as Error).message}`));
}

export const staysOpen = (s: SessionRecord, unlessAsking: boolean) => unlessAsking && s.state === "replied" && !!s.asks;

export function reconcilePatch(s: SessionRecord, last: { role: "user" | "assistant"; text: string } | null): (Partial<SessionRecord> & { lastAnswer?: string }) | null {
  if (!last || s.closedAt || s.state === "done") return null;
  if (last.role === "user") return s.state === "replied" || s.state === "failed" ? { state: "running" } : null;
  const text = stripNote(last.text).trim();
  if (!text) return null;
  const preview = cleanLine(oneLine(text));
  if (samePreview(preview, s.preview) && s.state === "replied" && s.answer) return null;
  return { state: "replied", preview, lastAnswer: text, ask: choicesIn(text) };
}

/** How long a history without Alex's new message counts as not stored yet (then the message never arrived). */
const wroteWait = () => Number(process.env.JEFF_WROTE_WAIT_MS ?? 90_000);

type Turn = { role: "user" | "assistant"; text: string; users?: number };
const words = (t: string) => cleanLine(oneLine(stripNote(t).trim()));

/** A history read checked against Alex's last message (`wrote`). "stale": read before his message was stored, it
 *  must not change the session (its last answer is the one he already read; Alex 22 Dec: it came back as a new
 *  card). "gone": still without it after wroteWait, so it never arrived. "ok": take it. Told apart by the number
 *  of user messages in the history: more than when he wrote = his message is in. When that count is unknown or
 *  the history got shorter (/compact), by the words: the answer he saw again is stale, and its count is learned
 *  (`learn`), so the same words after his message, with one more user message, are a new answer. */
export function afterWrite(s: SessionRecord, last: Turn | null, now = Date.now()): { kind: "ok" | "stale" | "gone"; learn?: number } {
  const w = s.wrote;
  if (!w || !last) return { kind: "ok" };
  let fresh: boolean;
  let learn: number | undefined;
  if (last.users != null && w.users != null && last.users >= w.users) fresh = last.users > w.users;
  else {
    fresh = last.role === "user" || !samePreview(words(last.text), w.preview);
    if (!fresh && last.users != null) learn = last.users;
  }
  if (fresh) return { kind: "ok" };
  return { kind: now - w.at >= wroteWait() ? "gone" : "stale", learn };
}

/** Applies a history read (reconcile, a turn the page saw end). */
function fromHistory(cur: SessionRecord, last: Turn | null, ended: boolean) {
  const a = afterWrite(cur, last);
  if (a.kind === "stale") return void (a.learn != null && a.learn !== cur.wrote?.users && update(cur.harness, cur.native, { wrote: { ...cur.wrote!, users: a.learn } }));
  if (a.kind === "gone") return void update(cur.harness, cur.native, { wrote: null, ...(cur.state === "running" ? { state: "replied" as const, keepRead: true } : {}) });
  const p = reconcilePatch(cur, last);
  if (p) update(cur.harness, cur.native, p);
  else if (ended && cur.state === "running" && last?.role === "assistant") update(cur.harness, cur.native, { state: "replied" });
  noteUsers(cur.id, last);
}

/** The history's user-message count, kept with the answer it was read with (`usersAt`) when its last turn is the
 *  session's current answer, else only as a hint. */
function noteUsers(id: string, last: Turn | null) {
  const s = file.value.sessions[id];
  if (!s || last?.users == null) return;
  const mine = last.role === "assistant" && s.state !== "running" && samePreview(words(last.text), s.preview);
  const p: Partial<SessionRecord> = mine ? { users: last.users, usersAt: s.stateAt } : { users: last.users };
  if (changes(s, p)) update(s.harness, s.native, p);
}

/** Right after a new answer: read the count with it, so a message Alex writes next knows where it stands. */
function confirmUsers(id: string) {
  const at = file.value.sessions[id]?.stateAt;
  const t = setTimeout(async () => {
    const s = file.value.sessions[id];
    const h = s && harnesses.get(s.harness);
    if (!s || !h?.lastTurn || s.stateAt !== at) return;
    const last = await h.lastTurn(s.native, s.profile).catch(() => null);
    if (file.value.sessions[id]?.stateAt === at) noteUsers(id, last);
  }, Number(process.env.JEFF_USERS_CONFIRM_MS ?? 1500));
  t.unref?.();
}

/** Alex wrote and the count is not sure: read where the history stands now. His answer seen again = the count
 *  before his message; his own message already last = one less. Anything else leaves it to afterWrite. */
async function pinWrote(id: string) {
  const s = file.value.sessions[id];
  const h = s && harnesses.get(s.harness);
  if (!s?.wrote || !h?.lastTurn) return;
  const last = await h.lastTurn(s.native, s.profile).catch(() => null);
  const cur = file.value.sessions[id];
  const w = cur?.wrote;
  if (!w || w.users != null || last?.users == null) return;
  const n = last.role === "assistant" && samePreview(words(last.text), w.preview) ? last.users : last.role === "user" && w.text && words(last.text).startsWith(words(w.text).slice(0, 60)) ? last.users - 1 : null;
  if (n != null) update(cur.harness, cur.native, { wrote: { ...w, users: n } });
}

/* ---------- Background workers ---------- */
let running = new Map<string, Worker[]>();
/** The batch workers running for a session: the only ones that keep it "läuft" (servers and watchers don't, workers.ts). */
const busyWorkers = (native: string) => (running.get(native) ?? []).filter((w) => !w.server && !w.wait).length;
const hermesHomes = () => {
  const homes = new Set([join(homedir(), ".hermes")]);
  for (const x of Object.values(file.value.sessions)) {
    if (!x.profile || x.profile === "default") continue;
    try {
      const h = profileHome(x.profile);
      if (h) homes.add(h);
    } catch {
      /* unknown profile */
    }
  }
  return [...homes];
};
/** Every few seconds: which sessions have workers running. A change shows at once everywhere. A session that
 *  answered counts as running while a batch worker runs and is answered again when the last one ends; a server
 *  or a watcher it left behind only shows as a badge (workers.ts classify has the rule). A record an older rule
 *  held with a watcher is answered again on the next poll, its read and seen kept (update's holdFlip). */
export function pollWorkers(found = classify(workersByParent(hermesHomes()))) {
  running = found;
  for (const s of Object.values(file.value.sessions)) {
    if (!s.harness.startsWith("hermes")) continue;
    // A closed session is polled too, never for its state: a worker that died after it closed would otherwise
    // stay on its record (and `heldByWorkers` with it) for good. Its live servers still show with their stop.
    const closed = !!s.closedAt && s.state === "done";
    if (closed && !s.workers?.length && !s.heldByWorkers && !running.get(s.native)?.length) continue;
    const ws = (running.get(s.native) ?? []).map((w) => ({ id: w.id, label: workerLabel(w.command), startedAt: w.startedAt, ...(w.server ? { server: true, ...(w.port ? { port: w.port } : {}) } : w.wait ? { wait: true } : {}) }));
    const busy = ws.some((w) => !("server" in w) && !("wait" in w));
    const before = JSON.stringify(s.workers ?? []);
    const patch: Partial<SessionRecord> = {};
    if (JSON.stringify(ws) !== before) patch.workers = ws;
    if (busy && s.state === "replied") (patch.state = "running"), (patch.heldByWorkers = true);
    if (!busy && s.heldByWorkers) {
      patch.heldByWorkers = false;
      if (s.state === "running" && !closed) patch.state = "replied";
    }
    if (Object.keys(patch).length) update(s.harness, s.native, patch);
  }
}

/** Watchers are asked about their output now and then (every 30 s each): one that prints progress (x/y) is a
 *  batch from then on (workers.ts classify), and the next poll holds its session as running. */
const probedAt = new Map<string, number>();
async function probeWatchers(now = Date.now()) {
  const sessions = Object.values(file.value.sessions);
  for (const { parent, w } of waitCandidates(running)) {
    if (now - (probedAt.get(w.id) ?? 0) < 30_000) continue;
    probedAt.set(w.id, now);
    const s = sessions.find((x) => x.native === parent && x.harness.startsWith("hermes"));
    const h = s && harnesses.get(s.harness);
    if (!s || !h?.workerOutput) continue;
    const out = await h.workerOutput(s.native, w.id).catch(() => null);
    if (out && progressIn(out.output)) noteProgress(w.id), pollWorkers();
  }
  for (const id of [...probedAt.keys()]) if (![...running.values()].flat().some((w) => w.id === id)) probedAt.delete(id);
}

const RECONCILE_DAYS = 14;
let reconciling: Promise<number> | null = null;
export function reconcileSessions(): Promise<number> {
  return (reconciling ??= (async () => {
    let changed = 0;
    const since = Date.now() - RECONCILE_DAYS * 86_400_000;
    for (const s of Object.values(file.value.sessions)) {
      if (s.closedAt || s.state === "done" || s.updatedAt < since) continue;
      const h = harnesses.get(s.harness);
      if (!h?.lastTurn || !h.online()) continue;
      try {
        const seen = s.stateAt;
        const last = await h.lastTurn(s.native, s.profile);
        // The read is stale when the state moved meanwhile (Alex sent, a turn started): it would undo that.
        const cur = file.value.sessions[s.id];
        if (!cur || cur.stateAt !== seen) continue;
        const before = cur.updatedAt;
        fromHistory(cur, last, false);
        if (file.value.sessions[s.id]?.updatedAt !== before) changed++;
      } catch {
        /* Hermes busy or the session gone: next round */
      }
    }
    return changed;
  })().finally(() => (reconciling = null)));
}

/** A turn Alex started or saw end in the page. Starting: the session runs. Ending: its last turn is read
 *  from the harness right away (answer, question or nothing new). */
export async function turnReported(s: SessionRecord, running: boolean) {
  const cur = file.value.sessions[s.id];
  if (!cur || (cur.state === "done" && cur.closedAt && !running)) return;
  if (running) {
    if (cur.state !== "running") update(cur.harness, cur.native, { state: "running" });
    return;
  }
  const h = harnesses.get(cur.harness);
  const seen = cur.stateAt;
  const last = h?.lastTurn ? await h.lastTurn(cur.native, cur.profile).catch(() => null) : null;
  // A turn that started while the history was read (Alex wrote again) wins over that older read.
  if (file.value.sessions[s.id]?.stateAt !== seen) return;
  fromHistory(cur, last, true);
}

/** Tests only: a harness report, as the harness would send it. */
export const _testReport = fromHarness;

/* ---------- Projektkontext ----------
 * A session in a project gets the project's context block (server/projects/page.ts: Ziel, Stand, Regeln, the
 * titles of its facts) exactly once, behind the app's hidden note: with its first message, and once more with the
 * next message after it moved to another project. `ctxDue` names the project whose block is still owed, `ctxSent`
 * the last one sent; both live on the record, so a restart sends nothing twice. Sessions from before this have
 * neither and get nothing. A slash command never carries it (it waits for the next real message).
 *
 * A project's coordinator (switched on, project open) gets more with Alex's own messages, and only with those: its
 * instruction once per version (`coordVer`), else one line that reminds of its role (coordinatorText.ts). Reports,
 * notes and other sessions' messages carry neither. */
function takeContext(s: SessionRecord | undefined, text: string, o: { alex?: boolean; steer?: boolean } = {}): Carried | null {
  if (!s || isSlash(text.trimStart())) return null;
  const p = o.alex ? activeProjectOf(s) : null;
  // A steer joins the running turn: the project's context waits for the next real message.
  const due = o.steer ? null : (s.ctxDue ?? null);
  if (!p && !due) return null;
  const b = due && s.project === due ? projectBrief(s.area, due) : null;
  const had = s.coordVer;
  const owed = !!p && (had ?? 0) < COORD_VERSION;
  const c = p ? (owed ? coordinatorBlock(p) : COORD_REMINDER) : null;
  if (due || owed) {
    file.update((v) => Object.assign(v.sessions[s.id], { ...(due ? { ctxDue: null } : {}), ...(b ? { ctxSent: due } : {}), ...(owed ? { coordVer: COORD_VERSION } : {}) }));
    file.flush();
  }
  const all = [c, b?.text].filter(Boolean).join("\n\n");
  if (!all) return null;
  // The send failed: what went with it is still owed.
  const undo = () => {
    const cur = file.value.sessions[s.id];
    if (!cur || !(b || owed)) return;
    file.update(() => {
      if (owed && cur.coordVer === COORD_VERSION) cur.coordVer = had;
      if (b && !cur.ctxDue && cur.project === due) cur.ctxDue = due;
    });
    file.flush();
  };
  return { text: all, undo };
}
/** The coordinator's instruction for its project. */
const coordinatorBlock = (p: Project) => coordinatorText({ name: p.name, area: config().areas.find((a) => a.id === p.area)?.label ?? p.area, page: `${p.path}/context.md` });

/** Sends with what is due behind the app's note (`alex`: his own message, not a report or an agent's). */
async function carry(s: SessionRecord | undefined, text: string, alex: boolean, send: (context: string | null) => Promise<void>) {
  let c: Carried | null = null;
  try {
    c = takeContext(s, text, { alex });
  } catch (e) {
    console.warn(`[sessions] context ${s?.id}: ${(e as Error).message}`); // the vault never stops a message
  }
  try {
    await send(c?.text ?? null);
  } catch (e) {
    c?.undo();
    throw e;
  }
}
/** A message Alex wrote himself. */
const sendOwn = (h: Harness, s: SessionRecord, text: string, files?: Upload[]) => carry(s, text, true, (ctx) => h.send(s.native, text, s.area, files, ctx));

const WRAPPED = Symbol("ctx");
/** Every harness's send hands over a due block (Hermes through the server, T3, reports and notes alike). */
function register(h: Harness) {
  if (!(h as any)[WRAPPED]) {
    const send = h.send.bind(h);
    h.send = (native, text, area, files, context) =>
      context !== undefined ? send(native, text, area, files, context) : carry(file.value.sessions[sessionKey(h.id, native)], text, false, (ctx) => send(native, text, area, files, ctx));
    (h as any)[WRAPPED] = true;
  }
  harnesses.set(h.id, h);
}
// The page's own line to Hermes (server/hermes/bridge.ts) submits without the server: it asks here. Only Alex writes there.
onContextDue((native, text, steer) => takeContext(file.value.sessions[sessionKey("hermes", native)], text, { alex: true, steer }));

/** Tests only: write the registry now (a second process reads it, as after a restart). */
export const _testFlush = () => file.flush();

/** Tests only: put a session and its harness in place without starting anything. */
/** What a session's agent answered, oldest first, from its harness (Hermes: the stored turns; T3: the last turns the
 *  agent hands out). [] when the harness cannot tell. For the project's artifacts (server/projects/artifacts.ts). */
export async function answersOf(id: string): Promise<string[]> {
  const s = file.value.sessions[id];
  if (!s) return [];
  const h = harnesses.get(s.harness) as (Harness & { messages?: (n: string, profile?: string) => Promise<{ role: string; text: string }[]>; turns?: (n: string) => Promise<{ role: string; text: string }[]> }) | undefined;
  const msgs = h?.messages ? await h.messages(s.native, s.profile) : h?.turns ? await h.turns(s.native) : [];
  return msgs.filter((m) => m.role === "assistant" && m.text).map((m) => m.text);
}

/** Whether answersOf gives every answer in full: Hermes' transcript does (gateway session.resume, untouched); T3's
 *  last turns (an agent's /digest) do not. */
export function answersComplete(id: string): boolean {
  const s = file.value.sessions[id];
  return !!(s && (harnesses.get(s.harness) as { messages?: unknown } | undefined)?.messages);
}

/** The artifacts the harness itself finds in every answer of the session, in full (T3: the agent's
 *  /sessions/artifacts), or null when it has no such way (another harness, or a T3 agent older than it). */
export async function harnessArtifacts(id: string): Promise<Found[] | null> {
  const s = file.value.sessions[id];
  const h = s && (harnesses.get(s.harness) as { artifacts?: (n: string) => Promise<Found[] | null> } | undefined);
  return h?.artifacts ? h.artifacts(s.native) : null;
}

/** The harness a session runs in, for reading its transcript (server/projects/ask.ts). */
export const harnessOf = (s: SessionRecord): Harness | undefined => harnesses.get(s.harness);

export function _testSeed(h: Harness, s: SessionRecord) {
  register(h);
  file.update((v) => (v.sessions[s.id] = s));
}

// After a (re)load: replies that came in while Jeff was offline.
onBuzzLoaded((c) => {
  for (const s of Object.values(file.value.sessions)) {
    if (s.buzz?.community !== c.info.id) continue;
    const missed = c.store.thread(s.buzz.root).filter((m) => m.id !== s.buzz!.root && fromSomeone(c, m) && m.at > (s.buzzSeen ?? s.createdAt / 1000));
    if (missed.length) void forward(s, c, missed);
  }
});

/** A Buzz thread named by the page: it must be a known root message in a known channel, and not already
 *  carry another session. */
function threadOf(t: any): StartRequest["thread"] {
  if (!t) return null;
  const c = allCommunities().find((x) => x.info.id === t.community);
  const root = c?.store.get(String(t.root));
  if (!c || !root || root.ch !== t.channel || root.root) throw new HttpError(400, "Diesen Buzz-Thread kennt Jeff nicht.");
  const taken = sessionOfThread(c.info.id, root.id);
  if (taken) throw new HttpError(409, `In diesem Thread läuft schon die Session „${taken.title}“.`);
  return { community: c.info.id, channel: root.ch, root: root.id };
}

/** Which harness and folder a new session uses. Hermes unless T3 is asked for; for T3 the Bereich's own
 *  config says the host and folder (the browser never names a folder). */
function placeOf(req: StartRequest & { harness?: string; scratch?: boolean }): { harness: Harness; folder?: string; worktree?: string } {
  if (!req.harness || req.harness === "hermes") return { harness: harnesses.get("hermes")! };
  if (req.harness !== "t3") throw new HttpError(400, `unbekannte Art von Session: ${req.harness}`);
  // A T3 "No project" thread: T3 gives it its own folder under ~/.t3/scratch on the (first) T3 machine.
  if (req.scratch) {
    const host = config().sessions?.t3?.[0];
    const h = host && harnesses.get(`t3-${host.id}`);
    if (!h) throw new HttpError(400, "Kein Rechner für T3 eingerichtet.");
    if (!h.online()) throw new HttpError(503, `T3 auf ${host.id} ist gerade nicht erreichbar.`);
    return { harness: h, folder: "~/.t3/scratch" };
  }
  const a = config().areas.find((x) => x.id === req.area);
  if (!a?.t3) throw new HttpError(400, `Für ${a?.label ?? "diesen Bereich"} ist kein Ordner für T3-Sessions eingetragen.`);
  const h = harnesses.get(`t3-${a.t3.host}`);
  if (!h) throw new HttpError(400, `Der Rechner ${a.t3.host} ist für T3 nicht eingerichtet.`);
  if (!h.online()) throw new HttpError(503, `T3 auf ${a.t3.host} ist gerade nicht erreichbar.`);
  return { harness: h, folder: a.t3.folder, worktree: a.t3.worktree };
}

export function startSessions() {
  // Before "replied" existed, a finished turn was stored as "done". Recent ones are open conversations.
  const recent = Date.now() - 3 * 86_400_000;
  file.update((v) => {
    for (const s of Object.values(v.sessions)) {
      if (s.state === "done" && !s.closedAt && s.updatedAt > recent) s.state = "replied";
      s.stateAt ??= s.updatedAt;
      // Not read again while closed, and older counts took in Hermes' compaction rows: count afresh when he writes.
      if (s.closedAt) delete s.usersAt;
      if (s.preview) s.preview = cleanLine(s.preview);
      delete s.areaPending; // its answer went with the old process: "Ohne Bereich"
    }
  });
  const hermes = new HermesHarness();
  const active = () => Object.values(file.value.sessions).filter((s) => s.harness === "hermes" && (s.state === "running" || s.state === "waiting")).map((s) => s.native);
  hermes.bind((n, p) => fromHarness("hermes", n, p), active);
  hermes.messages = (n, profile) => (!process.env[config().hermes.apiKeyEnv] ? gatewayMessages(n, profile) : storedMessages(n));
  hermes.raw = async (n, profile) => (!process.env[config().hermes.apiKeyEnv] ? ((await gatewayClient(profile || undefined).rpc<any>("session.resume", { session_id: n })).messages ?? []) : storedRaw(n));
  register(hermes);
  setTimeout(() => void reconcileSessions(), 5_000).unref?.();
  // Sessions adopted before they were named on adoption still say "Hermes-Session": name them once.
  setTimeout(() => {
    for (const s of Object.values(file.value.sessions)) if (!s.archived && /^hermes-session$/i.test(s.title.trim())) void fillTitle(s.id);
  }, 8_000).unref?.();
  setInterval(() => void reconcileSessions(), 60_000).unref?.();
  setInterval(() => hideThrowaways(), 10 * 60_000).unref?.();
  setInterval(() => sweepCalls(), 60_000).unref?.();
  setInterval(() => {
    try {
      pollWorkers();
      void probeWatchers().catch(() => {});
    } catch (e) {
      console.warn(`[sessions] workers: ${(e as Error).message}`);
    }
  }, 4_000).unref?.();
  for (const host of config().sessions?.t3 ?? []) {
    const t3 = new T3Harness(host);
    t3.namer = (text) => namer(text);
    t3.hasName = (n) => rankOf(file.value.sessions[sessionKey(t3.id, n)]?.titleSource) > 0;
    const mine = Object.values(file.value.sessions).filter((s) => s.harness === t3.id).map((s) => s.native);
    t3.bind((n, p) => fromHarness(t3.id, n, p), mine, (native, x) => {
      // Threads in a Bereich's repository (config areas[].t3.folder on this host) go to that Bereich; T3's
      // "No project" threads (its scratch folder, ~/.t3/scratch) come in without one, onto Jeff's own page.
      const a = config().areas.find((y) => y.t3?.host === host.id && y.t3.folder.replace(/\/$/, "") === x.folder.replace(/\/$/, ""));
      if (!a && !/\/\.t3\/scratch\/?$/.test(x.folder)) return false;
      const id = sessionKey(t3.id, native);
      if (file.value.sessions[id]) return true;
      file.update((v) => (v.sessions[id] = { id, harness: t3.id, native, area: a?.id ?? null, title: x.title, state: x.state, stateAt: x.updatedAt, preview: x.preview ? cleanLine(x.preview) : undefined, item: null, buzz: null, createdAt: x.updatedAt, updatedAt: x.updatedAt }));
      publish({ t: "session.changed", session: file.value.sessions[id] });
      return true;
    });
    register(t3);
  }
}

export const sessionList = () =>
  Object.values(file.value.sessions)
    // Records from before Jeff kept the profile: found by where Hermes stores them, so the page asks the right gateway.
    .map((s) => (s.harness === "hermes" && !s.profile ? { ...s, profile: profileOf(s.native) } : s))
    .sort((a, b) => b.updatedAt - a.updatedAt);

/** Alex (or an agent on his word) decided where a session belongs: Jeff's own sorting (triageLater) is over for it. */
const SORTED = { areaPending: undefined, areaAuto: undefined, areaAsk: undefined, throwaway: undefined, callSort: undefined };
/** No longer a Wegwerf-Chat: an ordinary session in the lists. */
const normal = (s: SessionRecord): Partial<SessionRecord> => (s.ghost ? { ghost: undefined, ghostEnded: undefined, archived: false, autoHidden: undefined } : {});

/** Another Bereich (null = Jeff's own list). A project belongs to one Bereich, so the session leaves it; `project`
 *  puts it into one of the new Bereich in the same step (a suggestion Alex took). */
export function moveSession(id: string, area: string | null, project?: string | null) {
  const { s } = byId(id);
  if (area && !config().areas.some((a) => a.id === area)) throw new HttpError(400, "Diesen Bereich gibt es nicht.");
  if (project && !projectOf(area, project)) throw new HttpError(400, "Dieses Projekt gibt es in dem Bereich nicht.");
  const plain = normal(s);
  if (project) update(s.harness, s.native, { ...SORTED, ...plain, area, project, ...(project === s.project && area === s.area ? {} : { ctxDue: project }), projectAuto: false, autoPending: false });
  else update(s.harness, s.native, area === s.area ? { ...SORTED, ...plain, area, autoPending: false } : { ...SORTED, ...plain, area, project: null, ctxDue: null, projectAuto: false, autoPending: false });
  return file.value.sessions[s.id];
}

/** The session's project inside its Bereich (null = "Ohne Projekt"). */
export function setSessionProject(id: string, project: string | null) {
  const { s } = byId(id);
  if (project && !projectOf(s.area, project)) throw new HttpError(400, "Dieses Projekt gibt es in dem Bereich nicht.");
  // Into another project: its context goes once with the next message. Out of every project: nothing is owed.
  update(s.harness, s.native, { ...(project && project !== s.project ? { project, ctxDue: project } : project ? { project } : { project, ctxDue: null }), ...SORTED, ...normal(s), projectAuto: false, autoPending: false });
  return file.value.sessions[s.id];
}

/** One more message Alex spoke (GPT Live, dictation): counts toward "Gespräch mit Jeff" (server/meetings/talk.ts).
 *  `text`: what he said, for a call that is not sorted yet. */
export function markVoice(id: string, text = "") {
  const s = file.value.sessions[id];
  if (!s) return null;
  update(s.harness, s.native, { voice: (s.voice ?? 0) + 1 });
  publish({ t: "meetings.changed" });
  callSaid(id, text);
  return file.value.sessions[id];
}

/* ---------- Voice from a session ----------
 * A GPT-Live call Alex starts while a session is open gets that session's compact context (server/voice, the
 * builder in web/src/lib/voiceOrigin.ts). The call's own session stays independent: `voiceFrom` only links it to
 * where it started (shown under that session's Unter-Sessions), and when the call ends that session gets a quiet
 * note (Hermes) with the call's last word. Nothing is sent to the origin's agent. */
export async function originInfo(id: string): Promise<OriginInfo | null> {
  const s = file.value.sessions[id];
  const h = s && harnesses.get(s.harness);
  if (!s || !h) return null;
  const t3 = h instanceof T3Harness;
  let turns: OriginTurn[] = [];
  try {
    const read = (h as Partial<HermesHarness>).messages;
    const got = t3 ? await withTimeout(h.turns(s.native), 8_000) : read ? await withTimeout(read.call(h, s.native, s.profile), 8_000) : [];
    turns = (got ?? []).filter((m) => m.role === "user" || m.role === "assistant").map((m) => ({ role: m.role, text: m.role === "user" ? userTurn(m.text).text : m.text }));
  } catch (e) {
    console.warn(`[voice] origin ${id}: ${(e as Error).message}`);
  }
  // Nothing readable (an older T3 agent, the harness away): its last answer from the registry.
  const last = (s as { lastAnswer?: string }).lastAnswer ?? s.answer ?? s.preview;
  if (!turns.length && last) turns = [{ role: "assistant", text: last }];
  const area = s.area ? (config().areas.find((a) => a.id === s.area)?.label ?? s.area) : null;
  const kind = s.state === "waiting" ? (h.waitingFor?.(s.native) ?? (s.ask ? "question" : null)) : null;
  const waiting = s.state !== "waiting" ? null : { kind: kind === "approval" ? ("approval" as const) : ("question" as const), text: s.ask?.question ?? s.preview ?? "eine Rückfrage", options: s.ask?.options.map((o) => o.label) ?? [] };
  return { id: s.id, title: s.title, area, project: projectOf(s.area, s.project)?.name ?? s.project ?? null, harness: t3 ? "T3 Code" : "Hermes", state: s.state, waiting, note: s.note ?? null, turns };
}
const withTimeout = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error("zu langsam")), ms).unref?.())]);

/** The call ended (`broke`: its line did, it may go on): it is sorted now if it was not yet, and its origin hears of it once, as a quiet note in its transcript (Hermes; never sent to the agent). */
const voiceNoted = new Set<string>();
export async function voiceEnded(id: string, broke = false) {
  const v = file.value.sessions[id];
  if (!broke) callEnded(id);
  const o = v?.voiceFrom ? file.value.sessions[v.voiceFrom] : undefined;
  if (!v || !o || voiceNoted.has(id)) return { ok: false };
  voiceNoted.add(id);
  const h = harnesses.get(o.harness);
  const word = oneLine(v.preview ?? "", 300);
  const read = (h as Partial<HermesHarness> | undefined)?.messages;
  if (o.harness === "hermes" && h && read) {
    const turns = (await read.call(h, o.native, o.profile).catch(() => [])).filter((m) => m.role === "user").length;
    addNote(o.native, { text: `Sprachgespräch dazu: „${v.title}“${word ? ` · ${word}` : ""}`, cmd: "Voice", turns });
  }
  publish({ t: "session.changed", session: o });
  return { ok: true };
}

/** "Als Gespräch speichern": true shows the session as a conversation in Meetings, false never, null by voice. */
export function setConversation(id: string, on: boolean | null) {
  const { s } = byId(id);
  update(s.harness, s.native, { conversation: on ?? undefined });
  publish({ t: "meetings.changed" });
  return file.value.sessions[s.id];
}

export async function startSession(req: StartRequest & { harness?: string; scratch?: boolean }) {
  if (req.ghost && ((req.harness && req.harness !== "hermes") || req.scratch || req.area || req.project || req.parent || req.voiceFrom || req.meeting || req.thread || req.item || req.coordinator))
    throw new HttpError(400, "Im Wegwerf-Chat gibt es kein T3, keinen Bereich und kein Projekt.");
  if (req.ghost) req = { ...req, autoProject: false };
  req = { ...req, titleSource: titleSourceOf(req.title, req.prompt, req.titleSource) };
  if (req.area && !config().areas.some((a) => a.id === req.area)) throw new HttpError(400, `unknown Bereich ${req.area}`);
  if (req.parent && !file.value.sessions[req.parent]) throw new HttpError(404, "unknown parent session");
  if (req.voiceFrom && !file.value.sessions[req.voiceFrom]) req = { ...req, voiceFrom: null };
  // A child works in its parent's project unless it names its own.
  if (req.parent && req.project === undefined) req = { ...req, project: file.value.sessions[req.parent].project ?? null };
  if (req.project && !projectOf(req.area, req.project)) throw new HttpError(400, "Dieses Projekt gibt es in dem Bereich nicht.");
  const { harness, folder, worktree } = placeOf(req);
  // "Automatisch" (only from a Bereich's start composer, only a plain first message; Alex, 22 Dec): the session starts
  // at once; the small model picks one of the open projects afterwards, in the background (autoLater).
  const auto = !!(req.autoProject && !req.call && req.area && !req.project && !req.parent && !req.voiceFrom && !req.meeting && !req.thread && !req.item && !req.slash && !isSlash(req.prompt.trimStart()));
  // The same on Jeff's page, without a Bereich (Alex, 29 Dec): Jeff sorts it afterwards (triageLater). Hermes only: a T3
  // session's Bereich is its repository, which Alex picks.
  const sort = !!(req.autoProject && !req.call && !req.area && harness.id === "hermes" && !req.parent && !req.voiceFrom && !req.meeting && !req.thread && !req.item && !req.slash && !isSlash(req.prompt.trimStart()));
  // The project's context, once, with the first message (a slash command first: with the next real one).
  let brief: string | null = null;
  try {
    brief = req.project ? (projectBrief(req.area, req.project)?.text ?? null) : null;
  } catch {
    brief = null; // the vault never stops a start
  }
  // A call (GPT Live, the watch): sorted once Alex has said enough (callSaid), never by its first message alone.
  const callLater = !!req.call && !req.ghost && harness.id === "hermes" && !req.parent && !(req.area && req.project);
  const command = isSlash(req.prompt.trimStart());
  const first = !!brief && !command;
  // A project's coordinator: its instruction once, with the project's context (a command first: with the next message).
  const lead = req.coordinator ? projectOf(req.area, req.coordinator) : null;
  const coord = lead ? coordinatorBlock(lead) : null;
  const context = command ? null : [coord, brief].filter(Boolean).join("\n\n") || null;
  const { native, profile, slash, model } = await harness.start({ ...req, folder, worktree, context }, (n, p) => fromHarness(harness.id, n, p));
  const id = sessionKey(harness.id, native);
  const now = Date.now();
  // A pure command as the first message (/usage) started no turn: the session waits for Alex, its answer is a note.
  const idle = !!slash && slash.kind !== "send";
  file.update((v) => (v.sessions[id] = { id, harness: harness.id, native, area: req.area, title: req.title, titleSource: req.titleSource, state: idle ? "replied" : "running", ...(idle && slash.kind === "note" ? { preview: oneLine(slash.text, 160) } : {}), stateAt: now, item: req.item ?? null, buzz: null, profile, parent: req.parent ?? null, project: req.project ?? null, meeting: req.meeting ?? null, ...(req.voiceFrom ? { voiceFrom: req.voiceFrom } : {}), ...(req.call ? { call: true } : {}), ...(callLater ? { callSort: { said: [], at: now } } : {}), ...(brief ? (first ? { ctxSent: req.project } : { ctxDue: req.project }) : {}), ...(auto ? { autoPending: true } : {}), ...(sort ? { areaPending: true } : {}), ...(req.ghost ? { ghost: true, archived: true } : {}), ...(model ? { model } : {}), ...(req.coordinator ? { coordinator: req.coordinator, ...(coord && !command ? { coordVer: COORD_VERSION } : {}) } : {}), createdAt: now, updatedAt: now }));
  if (first || req.coordinator || req.ghost) file.flush();
  if (req.ghost) onlyGhost(id);
  publish({ t: "session.changed", session: file.value.sessions[id] });
  if (auto) void autoLater(id, req.area!, req.prompt);
  if (sort) void triageLater(id, req.prompt);
  // A placeholder title (the prompt's first words): Hermes names its own sessions (server/sessions/hermes.ts);
  // any other harness gets a short one from Hermes' title model, once.
  if (req.titleSource === "derived" && harness.id !== "hermes") void nameSession(id, req.prompt);
  // Started from a Buzz thread: that thread is the session's source. Its replies so far are in the prompt;
  // later replies come in as input. Nothing is posted back.
  if (req.thread) {
    const t = req.thread;
    file.update((v) => Object.assign(v.sessions[id], { buzz: t, buzzSeen: Math.floor(now / 1000) }));
    publish({ t: "session.changed", session: file.value.sessions[id] });
    return file.value.sessions[id];
  }
  return file.value.sessions[id];
}

/** "Automatisch" after the start (Alex, 22 Dec): the model gets up to AUTO_LATER_MS; its project is set only while
 *  nothing else decided in the meantime: Alex chose a project or "Ohne Projekt", moved or archived the session (any
 *  of these clears `autoPending`), or the project was closed. Its context then goes once with the next message
 *  (ctxDue, the same rule as a move). Unter-Sessions started meanwhile without a project move along. Never throws. */
let autoLimit: number | null = null;
/** Tests only: the background limit. */
export const _testAutoLimit = (ms: number | null) => void (autoLimit = ms);
export async function autoLater(id: string, area: string, prompt: string) {
  const r = await autoProject(area, prompt, autoLimit ?? AUTO_LATER_MS);
  const s = file.value.sessions[id];
  const p = r.project ? projectOf(area, r.project) : null;
  const ok = !!s && !!s.autoPending && !s.archived && s.area === area && !s.project && !!p && !p.closed;
  console.log(`[sessions] auto project ${area}: ${r.why}${r.project ? ` ${r.project}` : ""} in ${r.ms} ms${r.project && !ok ? " (verworfen)" : ""}`);
  if (!s) return r;
  if (!ok) {
    if (s.autoPending) update(s.harness, s.native, { autoPending: false });
    return r;
  }
  update(s.harness, s.native, { project: p.id, projectAuto: true, ctxDue: p.id, autoPending: false });
  for (const k of Object.values(file.value.sessions))
    if (k.parent === id && !k.project && !k.archived && k.area === area) update(k.harness, k.native, { project: p.id, ctxDue: p.id });
  file.flush();
  return r;
}

/** "Automatisch" on Jeff's page, after the start (Alex, 29 Dec; server/projects/triage.ts): sets the Bereich (and its
 *  project) when clear, marks a throwaway question, or leaves Alex two or three suggestions. Only while nothing else
 *  decided meanwhile (`areaPending`). Time limit, error, an answer in another form: it stays under "Ohne Bereich".
 *
 *  What a Bereich given afterwards does (checked 29 Dec): with the next message the app's note names it, and a
 *  project's context goes along once (ctxDue); the terminal, when Alex opens it, starts in its folder; the lists,
 *  project pages and agents' session lists show it there. The profile, the rights, the running turn and what was
 *  already said stay as they are, and nothing starts: no T3, no coordinator. Never throws. */
export async function triageLater(id: string, prompt: string, o: { /** Alex kept it: never put away again as a throwaway question. */ kept?: boolean } = {}) {
  const r = await triage(prompt, recentAreas(), autoLimit ?? AUTO_LATER_MS);
  const s = file.value.sessions[id];
  const t = r.triage;
  const ok = !!s?.areaPending && !s.archived && !s.area && !s.project;
  console.log(`[sessions] auto area: ${r.why}${t ? ` ${t.k}${t.k === "klar" ? ` ${t.at.area}${t.at.project ? `/${t.at.project}` : ""}` : ""}` : ""} in ${r.ms} ms${ok ? "" : " (verworfen)"}`);
  if (!s) return r;
  update(s.harness, s.native, { areaPending: undefined, ...(ok && !(o.kept && t?.k === "wegwerf") ? placed(t) : {}) });
  file.flush();
  return r;
}

/** The Bereiche by their newest session, for the suggestions. */
const recentAreas = () => [...new Set(Object.values(file.value.sessions).filter((s) => s.area && !s.parent).sort((a, b) => b.createdAt - a.createdAt).map((s) => s.area!))];

/** What a sorting result changes on the record. */
function placed(t: Triage | null): Partial<SessionRecord> {
  const open = (o: Place) => { const p = projectOf(o.area, o.project); return p && !p.closed ? p : null; };
  if (t?.k === "wegwerf") return { throwaway: true };
  if (t?.k === "unklar" && t.options.length) return { areaAsk: t.options.map((o) => { const p = open(o); return p ? { ...o, projectName: p.name } : { area: o.area, project: null }; }) };
  if (t?.k !== "klar") return {};
  const p = open(t.at);
  return { area: t.at.area, areaAuto: true, ...(p ? { project: p.id, projectAuto: true, ctxDue: p.id } : {}) };
}

/* ---------- A call finds its Bereich ----------
 * Alex, 29 Dec: calls are sorted too, but only after a few sentences, since the first message is often just "Kannst du
 * mich hören". What he says is kept on the record until then (`callSort`), so a restart loses nothing and sorts nothing
 * twice: with enough said (callTopic.ts) in the background, else once when the call ends (his client says so, the watch's
 * socket closes, or nothing was said for CALL_QUIET_MS). The same model and the same care as triageLater. With a Bereich
 * only the project is looked for, set when both answers name it. Never a throwaway question, and the call's
 * Unter-Sessions stay where they are. One answered try ends it; a failed one (time limit, error, another form) may be
 * repeated twice. Nothing of it reaches the voice. */
/** Nothing said for this long: the call is over, or its broken line did not come back (web phone.ts GOES_ON_MS). */
export const CALL_QUIET_MS = 10 * 60_000;
const CALL_TRIES = 3;
const callsSorting = new Set<string>();

/** Alex said `text` in a call that is not sorted yet. */
export function callSaid(id: string, text: string) {
  const s = file.value.sessions[id];
  const t = spokenText(text).slice(0, 1000);
  if (!s?.callSort || !t) return;
  file.update((v) => (v.sessions[id].callSort = { ...s.callSort!, said: [...s.callSort!.said, t].slice(-12), at: Date.now() }));
  if (enough(file.value.sessions[id].callSort!.said)) void sortCall(id);
}

/** The call is over: sorted by what was said, when that is more than a hearing check. */
export function callEnded(id: string) {
  const c = file.value.sessions[id]?.callSort;
  if (c && something(c.said)) void sortCall(id);
}

/** Calls whose client never said that they ended (closed, crashed, a restart in between). */
export function sweepCalls(now = Date.now()) {
  for (const s of Object.values(file.value.sessions)) if (s.callSort && now - s.callSort.at > CALL_QUIET_MS) callEnded(s.id);
}

async function sortCall(id: string) {
  if (callsSorting.has(id)) return;
  callsSorting.add(id);
  try {
    const s = file.value.sessions[id];
    const c = s?.callSort;
    if (!s || !c) return;
    const { area, project = null } = s;
    const text = area ? callText(c.said, 680) : callText(c.said);
    const r = area ? await autoProject(area, text, autoLimit ?? AUTO_LATER_MS, true) : await triage(text, recentAreas(), autoLimit ?? AUTO_LATER_MS, true);
    const now = file.value.sessions[id];
    // Alex chose meanwhile (a place, "Ohne Bereich", the archive): that stays.
    const ok = !!now?.callSort && now.area === area && (now.project ?? null) === project;
    console.log(`[sessions] call ${area ? "project" : "area"}: ${r.why} in ${r.ms} ms${ok ? "" : " (verworfen)"}`);
    if (!ok) return;
    if (["timeout", "error", "invalid"].includes(r.why)) {
      const tries = (now.callSort!.tries ?? 0) + 1;
      update(now.harness, now.native, { callSort: tries < CALL_TRIES ? { ...now.callSort!, tries } : undefined });
      return;
    }
    const patch: Partial<SessionRecord> = { callSort: undefined };
    if ("triage" in r) Object.assign(patch, r.triage?.k === "wegwerf" ? {} : placed(r.triage));
    else {
      const p = projectOf(area, r.project);
      if (p && !p.closed) Object.assign(patch, { project: p.id, projectAuto: true, ctxDue: p.id });
    }
    update(now.harness, now.native, patch);
    file.flush();
  } finally {
    callsSorting.delete(id);
  }
}

/** How long a throwaway question stays in the lists after its last activity (Jeff's proposal, not Alex's number). */
export const THROWAWAY_MS = 86_400_000;

/** Puts throwaway questions away that nobody touched for THROWAWAY_MS: archived (never deleted), so search still finds
 *  them and "Aus dem Archiv holen" or a new message brings them back. Not while one runs or waits for Alex: a question
 *  or choices in its last answer, a fresh failure, an answer he has not opened yet, a process or a session under it. */
export function hideThrowaways(now = Date.now()) {
  const all = Object.values(file.value.sessions);
  let n = 0;
  for (const s of all) {
    const ghost = openGhost(s);
    if (!(ghost || (s.throwaway && !s.archived)) || s.area || s.state === "running" || s.state === "waiting" || s.asks || s.workers?.length || s.conversation) continue;
    const v = { ...s, archived: false } as unknown as ViewSession;
    if (isNew(v) || ownKind(v, now).k === "need" || all.some((k) => k.parent === s.id && !k.archived)) continue;
    if (now - Math.max(s.createdAt, s.stateAt ?? 0, s.activeAt ?? 0, s.seenAt ?? 0, s.wrote?.at ?? 0) < THROWAWAY_MS) continue;
    if (ghost) endGhost(s.id);
    else update(s.harness, s.native, { archived: true, autoHidden: true });
    n++;
  }
  if (n) console.log(`[sessions] ${n} throwaway question(s) put away`);
  return n;
}

/* ---------- Wegwerf-Chat ----------
 * The ghost in an empty new chat (Alex, 29 Dec): an ordinary Hermes session with every tool and Jeff's memory, only
 * kept out of the lists, the counts and the sorting (SessionRecord.ghost). Nothing here deletes or stops anything. */
export const openGhost = (s: SessionRecord) => !!s.ghost && !s.ghostEnded && !s.side;

/** Puts it away. A running answer goes on to its end and is found with the chat. */
export function endGhost(id: string) {
  const { s } = byId(id);
  if (openGhost(s)) update(s.harness, s.native, { ghostEnded: Date.now(), archived: true, autoHidden: true });
  return file.value.sessions[s.id];
}

/** At most one is open: every other one is put away. */
function onlyGhost(id: string) {
  for (const s of Object.values(file.value.sessions)) if (s.id !== id && openGhost(s) && harnesses.has(s.harness)) endGhost(s.id);
}

/** "Behalten": an ordinary session from now on, sorted like one that starts on Jeff's page. It never goes away by itself. */
export function keepGhost(id: string) {
  const { s, h } = byId(id);
  if (!s.ghost || s.side) return s;
  update(s.harness, s.native, { ...normal(s), throwaway: undefined, areaPending: true });
  for (const k of Object.values(file.value.sessions)) if (k.parent === s.id && k.ghost) update(k.harness, k.native, normal(k));
  file.flush();
  void (async () => {
    const read = (h as Partial<HermesHarness>).messages;
    const msgs = (await read?.call(h, s.native, s.profile).catch(() => [])) ?? [];
    const first = msgs.filter((m) => m.role === "user").map((m) => userTurn(m.text).text).find((t) => t && !isSlash(t));
    await triageLater(s.id, first ?? s.title, { kept: true });
  })();
  return file.value.sessions[s.id];
}

export { sideTitle } from "../../web/src/lib/btw.ts";

/* ---------- /btw and /branch ----------
 * /btw: a side question beside a session. The harness copies the session (Hermes' own branch, T3's side chat)
 * and the question goes to the copy; the original gets nothing, now or later (side: never reports back, never
 * "Braucht dich"). /branch: a full copy as Alex's own new session (branch: not nested, no reports). */
export async function branchSession(id: string, o: { side: boolean; prompt?: string; title?: string }) {
  const { s, h } = byId(id);
  const t3 = s.harness.startsWith("t3");
  const who = t3 ? "T3" : "Hermes";
  if (!h.branch) throw new HttpError(400, "Diese Session lässt sich nicht kopieren.");
  const what = o.side ? "Die Nebenfrage" : "Der Abzweig";
  if (!h.online()) throw new HttpError(503, `${who} ist gerade nicht erreichbar. ${what} konnte nicht starten.`);
  const prompt = o.prompt?.trim() || undefined;
  if (o.side && !prompt) throw new HttpError(400, "prompt: die Nebenfrage fehlt");
  const title = (o.title?.trim() || (o.side ? sideTitle(prompt!) : `${s.title} (Abzweig)`)).slice(0, 120);
  let r: { native: string; profile?: string; copied: boolean };
  try {
    r = await h.branch(s.native, { title, prompt, side: o.side, area: s.area, from: s.title }, (n, p) => fromHarness(h.id, n, p));
  } catch (e) {
    const m = (e as Error).message;
    const down = /not connected|disconnected|cannot reach|nicht erreichbar|ECONNREFUSED|timed out/i.test(m);
    throw new HttpError(down ? 503 : 502, down ? `${who} ist gerade nicht erreichbar. ${what} konnte nicht starten.` : `${what} konnte nicht starten: ${m}`);
  }
  const nid = sessionKey(h.id, r.native);
  const now = Date.now();
  const rec: SessionRecord = { id: nid, harness: h.id, native: r.native, area: s.area, title, titleSource: o.side ? "derived" : "user", state: prompt ? "running" : "replied", stateAt: now, item: null, buzz: null, profile: r.profile ?? s.profile, parent: s.id, project: s.project ?? null, createdAt: now, updatedAt: now, ...(o.side ? { side: true, forkQuestion: prompt, ...(s.ghost ? { ghost: true, archived: true } : {}) } : { branch: true }) };
  file.update((v) => (v.sessions[nid] = { ...rec, ...v.sessions[nid], ...rec }));
  publish({ t: "session.changed", session: file.value.sessions[nid] });
  if (o.side) void nameSession(nid, prompt!);
  return { ...file.value.sessions[nid], copied: r.copied };
}

/** Names a session by its first message with a small model (Hermes' title model). Kept only while the
 *  session's title is still a placeholder: a name Alex gave it in the meantime wins. */
let namer: (text: string) => Promise<string | null> = (text) => modelTitle(text);
const naming = new Set<string>();
export async function nameSession(id: string, text: string) {
  if (naming.has(id)) return;
  naming.add(id);
  try {
    const title = await namer(text);
    const s = file.value.sessions[id];
    if (title && s) update(s.harness, s.native, { title, titleSource: "llm" });
  } finally {
    naming.delete(id);
  }
}
/** Tests only: the title model. */
export const _testNamer = (fn: typeof namer) => (namer = fn);

/** Alex names a session: his title is never replaced. The harness keeps it too where it can (Hermes). */
export async function renameSession(id: string, title: string) {
  const { s, h } = byId(id);
  const t = title.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!t) throw new HttpError(400, "title: leer");
  update(s.harness, s.native, { title: t, titleSource: "user" });
  await h.rename?.(s.native, t).catch((e: Error) => console.warn(`[sessions] rename ${id} in ${s.harness}: ${e.message}`));
  return file.value.sessions[id];
}

/** The one-time title backfill (scripts/backfill-titles.ts --apply): each session gets the model's title
 *  only while it still has the placeholder the plan saw and no title of a model or of Alex. Run twice, the
 *  second run changes nothing. */
export function backfillTitles(plan: { id: string; old: string; title: string }[]) {
  const results: Record<string, "set" | "done" | "changed" | "missing"> = {};
  for (const x of plan) {
    const s = file.value.sessions[x.id];
    if (!s) results[x.id] = "missing";
    else if (s.title === x.title && s.titleSource === "llm") results[x.id] = "done";
    else if (s.title !== x.old || rankOf(s.titleSource) > 0 || !x.title?.trim()) results[x.id] = "changed";
    else update(s.harness, s.native, { title: x.title.trim(), titleSource: "llm" }), (results[x.id] = "set");
  }
  return results;
}

/** Closes a session: a running turn is stopped, it becomes done (closedAt), and a T3 thread is settled in T3
 *  too. Alex's "Erledigt" and an orchestrator closing its own child (agent.ts) both go through here. With
 *  unlessAsking it stays open while its last answer asks Alex something. `note`: a short reason, shown as the
 *  session's status line (a later T3 status refresh may replace it with the PR line again). */
export async function closeSession(id: string, o: { unlessAsking?: boolean; note?: string; force?: boolean } = {}) {
  const { s, h } = byId(id);
  if (staysOpen(s, !!o.unlessAsking)) return s;
  // "Erledigt" on a Wegwerf-Chat is its "Beenden": put away, a running answer is not stopped.
  if (s.ghost && !s.side) return endGhost(id);
  // `force`: a Hermes turn that waits for an answer is stopped too, and one that cannot be stopped stays open.
  const hard = !!o.force && s.harness === "hermes";
  if (s.state === "running" || (hard && s.state === "waiting"))
    await h.stop(s.native).catch((e: Error) => {
      if (hard) throw stopFailed(s, e);
      console.warn(`[sessions] close ${s.id}: stop failed: ${e.message}`);
    });
  const note = o.note?.trim().replace(/\s+/g, " ").slice(0, 200);
  update(s.harness, s.native, { state: "done", closedAt: Date.now(), ...(note ? { note } : {}) });
  mirror(s, { type: "settle" });
  return file.value.sessions[s.id];
}

/** "Wieder öffnen": a closed session goes back to waiting for Alex (T3: unsettled in T3 too). */
export function reopenSession(id: string) {
  const { s } = byId(id);
  update(s.harness, s.native, { state: "replied", closedAt: undefined });
  mirror(s, { type: "unsettle" });
  return file.value.sessions[s.id];
}

/** Archive (true) or bring back (false); T3 mirrors it. Sessions are never deleted by agents. By hand it stays that
 *  way: brought back, a throwaway question is not put away again. */
export function archiveSession(id: string, archived: boolean) {
  const { s } = byId(id);
  if (s.ghost && !s.side) return archived ? endGhost(id) : keepGhost(id);
  update(s.harness, s.native, { archived, autoHidden: undefined, areaPending: undefined, callSort: undefined, ...(archived ? { areaAsk: undefined } : { throwaway: undefined }) });
  mirror(s, { type: archived ? "archive" : "unarchive" });
  return file.value.sessions[s.id];
}

/** Opened (page, iPhone, or an agent on Alex' word): a replied session is no longer "neu". */
export function markSeen(id: string) {
  const { s } = byId(id);
  update(s.harness, s.native, { seenAt: Date.now() });
  return file.value.sessions[s.id];
}

/** Alex read the answer shown with `stateAt` (its end in view for 2 s, window in front). Taken only while that is
 *  still the current answer: one that came in meanwhile is never read by it. */
export function markRead(id: string, stateAt: number) {
  const { s } = byId(id);
  if (s.stateAt === stateAt && s.readStateAt !== stateAt) update(s.harness, s.native, { readStateAt: stateAt });
  return file.value.sessions[s.id];
}

/** "Als ungelesen markieren": the answer is unread and the session "neu" again. */
export function markUnread(id: string) {
  const { s } = byId(id);
  update(s.harness, s.native, { readStateAt: undefined, seenAt: undefined });
  return file.value.sessions[s.id];
}

/** Alex wrote to the session (a message or an answer): what was there counts as read at once. `turn`: it starts a
 *  turn, so the session runs from now, with a new stateAt even while workers already hold it as running, so the
 *  next answer is new even when its words are the same. */
export function alexWrote(id: string, turn: boolean, text?: string) {
  const s = file.value.sessions[id];
  if (!s) return;
  const at = s.stateAt ?? s.updatedAt;
  // Until a history read holds his message, the reads before it are stale (afterWrite). Kept from the first write
  // while the wait lasts, so a second message does not move the mark past the first one's.
  const sure = s.users != null && s.usersAt != null && s.usersAt === (s.stateAt ?? s.updatedAt);
  const wrote = s.wrote ?? { at: Date.now(), users: sure ? s.users : undefined, preview: s.preview, ...(text ? { text } : {}) };
  // Once he wrote, what he saw counts as read; a write while a turn already runs keeps the earlier mark.
  const read = s.state === "running" && s.wrote ? {} : { readStateAt: at };
  update(s.harness, s.native, turn ? { ...read, wrote, state: "running", stateAt: Math.max(Date.now(), at + 1) } : { ...read, wrote });
  if (wrote.users == null) void pinWrote(id);
  // Writing goes on with a Wegwerf-Chat that was put away: it is the open one again, still in no list.
  if (s.ghostEnded && !s.side) update(s.harness, s.native, { ghostEnded: undefined, autoHidden: undefined }), onlyGhost(id);
}

/** A turn Alex stopped: no answer comes. Back to replied, the answer he read before writing stays read. */
function stopped(id: string) {
  const s = file.value.sessions[id];
  if (s && ((s.state === "running" && !s.heldByWorkers) || (s.state === "waiting" && s.harness === "hermes"))) update(s.harness, s.native, { state: "replied", ...(s.wrote ? {} : { keepRead: s.readStateAt != null }) });
}

const stopFailed = (s: SessionRecord, e: Error) => (e instanceof HttpError ? e : new HttpError(502, `„${s.title}“ ist nicht gestoppt: ${e.message}`));

/** Stops the running turn. `idle`: nothing was running, which is fine too. */
export async function stopSession(id: string) {
  const { s, h } = byId(id);
  const r = await h.stop(s.native).catch((e: Error) => Promise.reject(stopFailed(s, e)));
  stopped(s.id);
  return { session: file.value.sessions[s.id], idle: r === "idle" };
}

/** Nobody knows whether the message arrived: it never goes again by itself. */
const UNCLEAR = "Unklar, ob die Nachricht angekommen ist: Hermes hat nicht rechtzeitig geantwortet. Bitte erst im Verlauf nachsehen, nicht gleich nochmal senden.";

export type Delivery = "steered" | "next" | "unclear";
/** An agent's message into a session: into the running turn when one runs (Hermes), else as its next message (Alex,
 *  29 Dec: never behind a working turn). `asking`: the session waits for an answer or approval; the message does not
 *  answer it and is read afterwards. Reports and notes from Jeff do not come this way (tellSession, reportToParent). */
export async function deliver(id: string, text: string): Promise<{ delivery: Delivery; asking: boolean; say: string }> {
  const { s, h } = byId(id);
  const was = s.state;
  let asking = was === "waiting";
  if (h.steer) {
    const r = await h.steer(s.native, () => text).catch((e: Error) => Promise.reject(new HttpError(502, `Nichts gesendet, Hermes hat „${s.title}“ nicht geöffnet: ${e.message}`)));
    asking = r.asking;
    if (r.status === "unclear") return { delivery: "unclear", asking, say: UNCLEAR };
    if (r.status === "steered") {
      // A turn known to run stays as it is: when it ended just now, its answer counts.
      if (was !== "running" && !asking) markRunning(s.id);
      return { delivery: "steered", asking, say: asking ? `„${s.title}“ wartet gerade auf eine Antwort oder Freigabe. Die Nachricht beantwortet sie nicht, sie wird danach im selben Zug gelesen.` : `Eingesteuert: „${s.title}“ liest die Nachricht nach dem aktuellen Schritt.` };
    }
  }
  try {
    await h.send(s.native, text, s.area);
  } catch (e) {
    if (h.steer && unsure(e)) return { delivery: "unclear", asking, say: UNCLEAR };
    throw e;
  }
  if (!(h.steer && asking)) markRunning(s.id);
  return { delivery: "next", asking, say: was === "running" && !h.steer ? `„${s.title}“ arbeitet noch und bekommt das als nächste Nachricht, sobald der Zug fertig ist.` : `„${s.title}“ hat das als nächste Nachricht bekommen.` };
}

/** Alex's message into the running turn, if one runs. Files go by their path. */
async function steerOwn(h: Harness, s: SessionRecord, text: string, files: Upload[]) {
  if (!h.steer) return null;
  let c: Carried | null = null;
  const words = async () => {
    const refs: string[] = [];
    for (const f of files) {
      const k = await keepUpload(f).catch((e) => (f.optional ? null : Promise.reject(e)));
      if (k) refs.push(fileRef(k));
    }
    try {
      c = takeContext(s, text, { alex: true, steer: true });
    } catch (e) {
      console.warn(`[sessions] context ${s.id}: ${(e as Error).message}`); // the vault never stops a message
    }
    return (refs.length ? `${text.trim() || ATTACHMENT_ONLY}\n\n${refs.join("\n")}` : text) + (c ? NOTE_MARKER + c.text : "");
  };
  const r = await h.steer(s.native, words);
  if (r.status !== "steered") (c as Carried | null)?.undo();
  return r;
}

/** A message as Alex's own (the app's send): a slash command runs as a command, anything else joins the running turn or
 *  starts one. */
export async function sendAsAlex(id: string, text: string, files: Upload[] = [], voice = false) {
  const { s, h } = byId(id);
  const command = (h as Harness).command?.bind(h);
  if (!files.length && command && isSlash(text.trim())) {
    const r = await command(s.native, text, s.area);
    alexWrote(s.id, r.kind === "send");
    return { ok: true, slash: r.kind === "send" ? { kind: "send" as const, display: r.display } : r };
  }
  const r = await steerOwn(h, s, text, files);
  if (r?.status === "unclear") throw new HttpError(504, UNCLEAR);
  if (r?.status !== "steered") await sendOwn(h, s, text, files).catch((e) => Promise.reject(h.steer && unsure(e) ? new HttpError(504, UNCLEAR) : e));
  // An open question stays open: a message does not answer it.
  alexWrote(s.id, !r?.asking, text);
  if (voice) markVoice(s.id, text);
  return { ok: true };
}

/** A line from the app into a session's next turn (not from Alex): a report, a note. It runs from here. */
export async function tellSession(id: string, text: string) {
  const { s, h } = byId(id);
  await h.send(s.native, text, s.area);
  markRunning(s.id);
}

/** A session and its harness (404 when Jeff does not know it). */
export function byId(id: string) {
  const s = file.value.sessions[id];
  if (!s) throw new HttpError(404, "unknown session");
  const h = harnesses.get(s.harness);
  if (!h) throw new HttpError(503, `${s.harness} is not configured`);
  return { s, h };
}

/** Hermes has no such session (any more): the gateway says not_found, REST answers 404. */
export const missingHistory = (e: unknown) => /^not_found$|\/messages\S*: 404\b/.test(String((e as Error)?.message ?? e));

/** A client from before `call`: only its calls name an origin, or start with these words while spoken (iPhone, watch). */
const oldCall = (b: any) => (typeof b.voiceFrom === "string" && !!b.voiceFrom) || b.voice === true && b.title === "Gespräch mit Jeff" && b.titleSource === "derived";

export function sessionRoutes() {
  // /api/media serves a file outside Hermes' cache only when this session's answers name it (hermes/media.ts).
  setAnswerSource(async (id) => {
    const s = file.value.sessions[id];
    if (!s || s.harness !== "hermes") return [];
    const profile = (s as { profile?: string }).profile;
    const msgs = !process.env[config().hermes.apiKeyEnv] ? await gatewayMessages(s.native, profile) : await storedMessages(s.native);
    return msgs.filter((m) => m.role === "assistant").map((m) => m.text);
  });

  route("POST", "/api/sessions/reconcile", async () => ({ changed: await reconcileSessions() }));

  /** A background worker's output (its last lines), for the side panel. */
  route("GET", "/api/sessions/:id/workers/:proc", async (req) => {
    const { s, h } = byId(req.params.id);
    if (!h.workerOutput) throw new HttpError(400, "Nur Hermes-Sessions haben Worker.");
    return h.workerOutput(s.native, req.params.proc);
  });
  /** Stops a background worker (the "Server läuft" and "Wächter" badges' stop buttons): Hermes' own kill first, then the
   *  process tree directly (the server runs beside Hermes), then the lists update at once. */
  route("POST", "/api/sessions/:id/workers/:proc/stop", async (req) => {
    const { s, h } = byId(req.params.id);
    const w = (running.get(s.native) ?? []).find((x) => x.id === req.params.proc);
    if (!w) throw new HttpError(404, "Dieser Worker läuft nicht mehr.");
    await h.stopWorker?.(s.native, w.id).catch(() => {});
    killWorker(w.pid);
    setTimeout(() => {
      try {
        pollWorkers();
      } catch {
        /* next poll */
      }
    }, 500).unref?.();
    return { ok: true };
  });
  route("GET", "/api/sessions", (req) => ({ sessions: wantsLite(req.query) ? liteSessions(sessionList()) : sessionList(), harnesses: [...harnesses.values()].map((h) => ({ id: h.id, online: h.online() })) }));

  /** `project: "@auto"`: "Automatisch" in a Bereich's start composer (server/projects/auto.ts); without a Bereich, on
   *  Jeff's page, the Bereich too (server/projects/triage.ts). */
  const AUTO = AUTO_PROJECT;
  route("POST", "/api/sessions/start", async (req) => {
    const b = await req.body();
    const files = uploads(b.files);
    if (files.length && b.harness && b.harness !== "hermes") throw new HttpError(400, "Anhänge gehen nur an Hermes.");
    const prompt = files.length ? String(b.prompt ?? "") : need(b.prompt, "prompt");
    const harness = files.length ? "hermes" : b.harness;
    // Typed in a composer: a slash command is run, not sent as text (Hermes only; T3 has no commands).
    const slash = !files.length && (!harness || harness === "hermes") && isSlash(prompt.trim());
    const started = await startSession({ area: b.area ?? null, title: need(b.title, "title"), prompt, files, slash, item: b.item ?? null, titleSource: b.titleSource, harness, scratch: b.scratch === true && !b.area, thread: threadOf(b.thread), ghost: b.ghost === true, project: typeof b.project === "string" && b.project && b.project !== AUTO ? b.project : null, autoProject: b.project === AUTO, meeting: typeof b.meeting === "string" && /^[\w-]{1,80}$/.test(b.meeting) ? b.meeting : null, voiceFrom: typeof b.voiceFrom === "string" && b.voiceFrom ? b.voiceFrom : null, call: b.call === true || oldCall(b) });
    // Spoken (GPT Live, dictation): the phone says so here; the page marks it through /api/sessions/voice.
    if (b.voice === true) return markVoice(started.id, prompt) ?? started;
    callSaid(started.id, prompt);
    return started;
  });

  /** /btw (side: true, prompt = the question) and /branch (side: false) from a session's composer. */
  route("POST", "/api/sessions/:id/branch", async (req) => {
    const b = await req.body();
    return branchSession(req.params.id, { side: b.side === true, prompt: typeof b.prompt === "string" ? b.prompt : undefined, title: typeof b.title === "string" ? b.title : undefined });
  });

  route("POST", "/api/sessions/:id/send", async (req) => {
    const { s, h } = byId(req.params.id);
    const b = await req.body();
    const files = uploads(b.files);
    if (files.length && s.harness !== "hermes" && !(h instanceof T3Harness)) throw new HttpError(400, "Anhänge gehen nur an Hermes- und T3-Sessions.");
    const text = files.length ? String(b.text ?? "") : need(b.text, "text");
    // A slash command Alex typed runs as a command; only one that starts a turn makes the session run.
    return sendAsAlex(s.id, text, files, b.voice === true);
  });

  /** A message Alex spoke went to a session (the page's own Hermes line, dictation or GPT Live): { id } or { native }. */
  route("POST", "/api/sessions/voice", async (req) => {
    const b = await req.body();
    const key = String(b.id ?? b.native ?? "");
    const s = file.value.sessions[key] ?? Object.values(file.value.sessions).find((x) => x.native === key && x.harness === (b.harness ?? "hermes"));
    if (!s) return { ok: false };
    markVoice(s.id, typeof b.text === "string" ? b.text : "");
    return { ok: true };
  });

  /** "Als Gespräch speichern" ({ on: true }), "Kein Gespräch" ({ on: false }), back to by voice ({ on: null }). */
  route("POST", "/api/sessions/:id/conversation", async (req) => {
    const b = await req.body();
    return setConversation(req.params.id, b.on === true ? true : b.on === false ? false : null);
  });

  /** The page's own live connection (a Hermes session open in Jeff) reports a turn starting or ending, so
   *  every status (header, lists, counts, Eingang, rail) follows at once instead of at the next reconcile. */
  route("POST", "/api/sessions/turn", async (req) => {
    const b = await req.body();
    const native = need(b.native, "native");
    const s = Object.values(file.value.sessions).find((x) => x.native === native && x.harness === (b.harness ?? "hermes"));
    if (!s) return { ok: false };
    // Alex wrote or answered in the page's own Hermes line (composer, a widget, a question card): what was there
    // counts as read at once, and history reads without his message are stale (afterWrite).
    if (b.wrote === true) alexWrote(s.id, false, typeof b.text === "string" ? b.text : undefined);
    // He stopped the turn there: no answer comes.
    if (b.stopped === true) return (stopped(s.id), { ok: true });
    await turnReported(s, !!b.running);
    return { ok: true };
  });

  /** The one-time title backfill's write step (dry run and plan: scripts/backfill-titles.ts). */
  route("POST", "/api/sessions/titles/backfill", async (req) => {
    const b = await req.body();
    if (!Array.isArray(b.plan)) throw new HttpError(400, "plan: [{ id, old, title }]");
    return { results: backfillTitles(b.plan.filter((x: any) => typeof x?.id === "string" && typeof x.old === "string" && typeof x.title === "string")) };
  });

  /** The one-time mark for old calls (dry run: scripts/backfill-calls.ts): only the mark, no sorting. */
  route("POST", "/api/sessions/calls/backfill", async (req) => {
    const { ids } = await req.body();
    if (!Array.isArray(ids)) throw new HttpError(400, "ids fehlt");
    const open = ids.map((id) => file.value.sessions[id]).filter((s) => s?.harness === "hermes" && !s.call);
    for (const s of open) update(s.harness, s.native, { call: true });
    return { marked: open.length };
  });

  /** Alex renames a session. */
  route("POST", "/api/sessions/:id/title", async (req) => renameSession(req.params.id, need((await req.body()).title, "title")));

  /** "Wieder öffnen": a closed session goes back to waiting for Alex. */
  route("POST", "/api/sessions/:id/reopen", async (req) => reopenSession(req.params.id));

  /** Move to another Bereich (null = no Bereich, Jeff's own list). The Buzz thread stays where it is. */
  route("POST", "/api/sessions/:id/move", async (req) => {
    const { s } = byId(req.params.id);
    const b = await req.body();
    return moveSession(s.id, typeof b.area === "string" && b.area ? b.area : null, typeof b.project === "string" && b.project ? b.project : null);
  });

  /** The session's project in its Bereich (null = "Ohne Projekt"). */
  route("POST", "/api/sessions/:id/project", async (req) => {
    const b = await req.body();
    return setSessionProject(req.params.id, typeof b.project === "string" && b.project ? b.project : null);
  });

  route("POST", "/api/sessions/:id/archive", async (req) => archiveSession(req.params.id, (await req.body()).archived !== false));

  /** A Wegwerf-Chat: "Beenden" puts it away, "Behalten" makes it an ordinary session. */
  route("POST", "/api/sessions/:id/end", async (req) => endGhost(req.params.id));
  route("POST", "/api/sessions/:id/keep", async (req) => keepGhost(req.params.id));

  /** Removes the session from Jeff (a running turn is stopped first). Hermes keeps its own history and the
   *  Buzz thread stays in Buzz; Jeff only forgets the session. */
  route("POST", "/api/sessions/:id/delete", async (req) => {
    const s = file.value.sessions[req.params.id];
    if (!s) throw new HttpError(404, "unknown session");
    const h = harnesses.get(s.harness);
    if (s.state === "running" && h) await h.stop(s.native).catch(() => {});
    file.update((v) => delete v.sessions[s.id]);
    publish({ t: "session.removed", id: s.id });
    return { ok: true };
  });

  /** Alex closes a session ("Erledigt"): only now is it done. A new message opens it again. With
   *  ?unlessAsking=1 (putting its Eingang card away) it stays open while Jeff's last answer asks Alex something. */
  route("POST", "/api/sessions/:id/close", async (req) => closeSession(req.params.id, { unlessAsking: !!req.query.get("unlessAsking") }));

  /** Alex opened the session (page or iPhone): a replied one is no longer "neu" on Jeff's main view. */
  route("POST", "/api/sessions/:id/seen", async (req) => markSeen(req.params.id));

  /** Alex read the answer on screen ({ stateAt } of that answer, PRODUCT.md §8 "Gelesen"); ignored when a newer one
   *  came in meanwhile. Without a stateAt (Alex wrote in the page's own Hermes line): the current one. */
  route("POST", "/api/sessions/:id/read", async (req) => {
    const b = await req.body();
    if (b.wrote === true) return (alexWrote(byId(req.params.id).s.id, false), file.value.sessions[req.params.id]);
    if (typeof b.stateAt !== "number") throw new HttpError(400, "stateAt");
    return markRead(req.params.id, b.stateAt);
  });

  /** "Als ungelesen markieren": back into the Eingang, "neu" again. */
  route("POST", "/api/sessions/:id/unread", async (req) => markUnread(req.params.id));

  route("POST", "/api/sessions/:id/stop", async (req) => ({ ok: true, idle: (await stopSession(req.params.id)).idle }));

  /** Puts a session under another one (its orchestrator), or takes it out again ({ parent: null }). */
  route("POST", "/api/sessions/:id/parent", async (req) => {
    const b = await req.body();
    return setParent(req.params.id, typeof b.parent === "string" && b.parent ? b.parent : null);
  });

  route("POST", "/api/sessions/:id/answer", async (req) => {
    const { s, h } = byId(req.params.id);
    if (!h.answer) throw new HttpError(400, `${s.harness} cannot be answered from Jeff yet`);
    const b = await req.body();
    const choice = typeof b.choice === "string" && ["once", "session", "always", "deny"].includes(b.choice) ? b.choice : undefined;
    const text = typeof b.text === "string" ? b.text : undefined;
    // A choice from a plain-text question (Jeff's "A) … B) …") is his next message, not an open prompt.
    if (s.state === "replied" && text && !choice) await sendOwn(h, s, text);
    else await h.answer(s.native, { choice, text });
    alexWrote(s.id, true);
    if (b.voice === true && text) markVoice(s.id, text);
    return { ok: true };
  });

  /** A Hermes session's transcript (user and Jeff turns, stored in Hermes). The iPhone reads sessions this way;
   *  T3 sessions have their own live stream below. */
  route("GET", "/api/sessions/:id/messages", async (req) => {
    const { s, h } = byId(req.params.id);
    if (s.harness !== "hermes") return { messages: null };
    // The gateway (as the Mac's chat does) when there is no REST key; same turns, Jeff's note removed.
    const raw = await (h as HermesHarness).raw?.(s.native, s.profile ?? profileOf(s.native)).catch((e) => {
      if (missingHistory(e)) return null;
      throw e;
    });
    if (!raw && !openerText(s.native)) return { messages: [{ role: "note", text: "Hermes hat den Verlauf dieser Session nicht mehr." }] };
    // `steps=1` (iPhone): every answer with its steps and time (turns.ts); without it the words alone.
    const msgs = req.query.has("steps") ? stepTurns(raw ?? []) : turnsOf(raw ?? []);
    // A session just started: its first message before Hermes has stored it (server/hermes/openers.ts).
    const opener = openerFor(s.native, msgs.some((m) => m.role === "user"));
    const turns = opener ? [{ role: "user" as const, text: opener }, ...msgs] : msgs;
    return { messages: withNotes(turns, notesOf(s.native)).map(phoneTurn) };
  });

  /** A T3 session's transcript, live (snapshot, then items), streamed from the machine it runs on. */
  route("GET", "/api/sessions/:id/t3/events", async (req, res) => {
    const { s, h } = byId(req.params.id);
    if (!(h instanceof T3Harness)) throw new HttpError(400, "keine T3-Session");
    mirror(s, { type: "visit" });
    await h.pipeEvents(s.native, req, res);
  });

  /** A file from a T3 session's transcript (screenshots, attachments, documents for the viewer), fetched from
   *  its machine; inline, or with `download=1` as a download. */
  route("GET", "/api/sessions/:id/file", async (req, res) => {
    const { h } = byId(req.params.id);
    if (!(h instanceof T3Harness)) throw new HttpError(400, "keine T3-Session");
    await h.pipeFile(need(req.query.get("path"), "path"), res, req.query.has("download"));
  });

  /** A T3 session's work: the worktree's branch and changed files, its PR and checks. */
  route("GET", "/api/sessions/:id/work", async (req) => {
    const { s, h } = byId(req.params.id);
    if (!(h instanceof T3Harness)) return { work: null };
    return { host: h.label, work: await h.work(s.native) };
  });

  /** A T3 question answered from Jeff (the choices T3 offered, or Alex' own words). */
  route("POST", "/api/sessions/:id/respond", async (req) => {
    const { s, h } = byId(req.params.id);
    if (!(h instanceof T3Harness)) throw new HttpError(400, "keine T3-Session");
    const b = await req.body();
    if (!b.answers || typeof b.answers !== "object") throw new HttpError(400, "answers: { Frage: Antwort }");
    await h.respond(s.native, need(b.request, "request"), b.answers);
    // Alex answered: what was there counts as read (as for a message).
    alexWrote(s.id, true);
    return { ok: true };
  });

  /** A T3 secret card answered from Jeff: the value passes through to T3's secret store, never stored or logged. */
  route("POST", "/api/sessions/:id/secret", async (req) => {
    const { s, h } = byId(req.params.id);
    if (!(h instanceof T3Harness)) throw new HttpError(400, "keine T3-Session");
    const b = await req.body();
    const answer = secretAnswer(b.answer);
    if (!answer) throw new HttpError(400, "answer: { secret } | { values } | { decline: true }");
    const r = await h.secret(s.native, need(b.item, "item"), answer, vaultCopy(b.vault) ?? undefined);
    // Alex answered: what was there counts as read (as for a message).
    alexWrote(s.id, true);
    return { ok: true, ...r };
  });

  /** A queued message withdrawn before T3 got to it. */
  route("POST", "/api/sessions/:id/unqueue", async (req) => {
    const { s, h } = byId(req.params.id);
    if (!(h instanceof T3Harness)) throw new HttpError(400, "keine T3-Session");
    const b = await req.body();
    await h.unqueue(s.native, need(b.run, "run"));
    return { ok: true };
  });

  /** A T3 approval answered from Jeff. */
  route("POST", "/api/sessions/:id/approve", async (req) => {
    const { s, h } = byId(req.params.id);
    if (!(h instanceof T3Harness)) throw new HttpError(400, "keine T3-Session");
    const b = await req.body();
    if (b.decision !== "allow" && b.decision !== "deny") throw new HttpError(400, "decision: allow | deny");
    await h.approve(s.native, need(b.request, "request"), b.decision);
    // Alex answered: what was there counts as read (as for a message).
    alexWrote(s.id, true);
    return { ok: true };
  });

  /** Link a session to an Eingang item (or unlink with item: null). */
  route("POST", "/api/sessions/:id/link", async (req) => {
    const { s } = byId(req.params.id);
    const b = await req.body();
    file.update((v) => (v.sessions[s.id].item = typeof b.item === "string" ? b.item : null));
    publish({ t: "session.changed", session: file.value.sessions[s.id] });
    return file.value.sessions[s.id];
  });
}

onHello((q) => ({ t: "session.list", sessions: wantsLite(q) ? liteSessions(sessionList()) : sessionList() }));

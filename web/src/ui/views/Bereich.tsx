// Bereich (an area page, features.redesign): what runs in this area, what needs Alex there, what finished
// today, and a composer that starts a new session in the area. Sessions come from the Session interface.
// The context column beside it (Eingang, Termine, Memory, Crons, Skills) is views/Side.tsx.
import { shortDate } from "../../lib/dates.ts";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cleanPreview } from "../../lib/preview.ts";
import { countParts, homeGroups, kindOf, ownKind, totals, type NeedKind } from "../../lib/homeStatus.ts";
import { HomeGroups } from "./Home.tsx";
import { NarrowList, type NarrowGroup } from "./NarrowList.tsx";
import { askSession, waitAnswer, archiveSession, closeSession, deleteSession, harnessLabel as hl, moveSession, reopenSession, setConversation, setSessionProject, type Session } from "../../lib/sessions.ts";
import { closeProject, createProject, pickable, useDocuments, useProjects, type Project } from "../../lib/projects.ts";
import { dayLabel, generic, hm, isTalk, names, shortDay, startMs, titleOf, useMeetings, whenOf, type MeetingRow } from "../../lib/meetings.ts";
import { QuickButtons, QuickReply, useQuickAnswer } from "./QuickAnswer.tsx";
import { AskField, useContextMenu, type CtxItem } from "../ContextMenu.tsx";
import type { AreaLook } from "../areas.ts";
import { fileRef, fresh, upload } from "../../lib/attach.ts";
import { askAndWait, useCommands, type Attachment } from "../../lib/hermes.ts";
import { startSession } from "../data.ts";
import { info } from "../eingang/store.ts";
import { type IconName, Button, Composer, Dot, Field, Icon, IconButton, Logo, Menu, MenuItem, RowMark, StatusLabel, Swatch, Toast, cx } from "../ui.tsx";
import { activeOf, btwTitle, byActivity, lastActive } from "../../lib/sessionOrder.ts";
import { projectColor } from "../../lib/projectColor.ts";
import { Glyph } from "./SessionTree.tsx";
import { useHeldOrder, useHover } from "../../lib/stableOrder.ts";

export const harnessLabel = (s: Session) => hl(s.harness);
export const isT3 = (s: Session | null | undefined) => !!s?.harness.startsWith("t3");
// One formatter each (toLocale…String builds a new one per call, many times per render).
const HHMM = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" });
const FULL = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short", year: "numeric" });
const hhmm = (ms: number) => HHMM.format(ms);
/** When the agent last did something (T3's own time; else when its state changed). */
export { activeOf };
/** "jetzt", "12 Min", today's time, "gestern", else the date: short enough for the row's last column. */
export function since(ms: number, now = Date.now()) {
  const m = Math.round((now - ms) / 60_000);
  if (m < 1) return "jetzt";
  if (m < 60) return `${m} Min`;
  const d = new Date(ms), t = new Date(now);
  if (d.toDateString() === t.toDateString()) return hhmm(ms);
  if (d.toDateString() === new Date(now - 86_400_000).toDateString()) return "gestern";
  return shortDate(ms, now);
}
const fullTime = (ms: number) => FULL.format(ms);
/** The narrow list has no time column: the title's tooltip says it ("Zuletzt aktiv vor 4 Min · Di., 15. Dez., 10:12"). */
export const activeTip = (title: string, ms: number) => {
  const w = since(ms);
  return `${title}\nZuletzt aktiv ${w === "jetzt" ? "gerade eben" : w.endsWith("Min") ? `vor ${w}` : w} · ${fullTime(ms)}`;
};
const fail = (e: unknown) => info(`Hat nicht geklappt: ${e instanceof Error ? e.message : String(e)}`);
/** A new project (a folder with context.md in the Bereich's vault folder) from what Alex typed: says so, or shows
 *  the server's error and gives null. The one way for the "+" over the project list, the composer's project menu
 *  and a session's "Neues Projekt …". */
const newProject = (area: string, name: string) =>
  createProject(area, name.trim()).then(
    (p) => (info(`Projekt „${p.name}“ angelegt.`), p),
    (e: Error) => (info(e.message), null),
  );

/** Right-click on a session: everything Alex does with one, in one place (also behind the row's "…"). */
/** `canAdd`: the Bereich has a vault folder, so "Neues Projekt …" can make one and put the session in it. */
export function sessionMenu(s: Session, o: { areas: AreaLook[]; projects?: Project[]; canAdd?: boolean; onOpen: () => void; onBuzz?: () => void }): CtxItem[] {
  const closed = s.state === "done";
  const others = o.areas.filter((a) => a.id !== (s.area ?? ""));
  return [
    { label: "Öffnen", icon: "right", run: o.onOpen },
    ...(s.buzz && o.onBuzz ? [{ label: "Thread in Buzz öffnen", icon: "buzz" as const, run: o.onBuzz }] : []),
    { sep: true },
    closed
      ? { label: "Wieder öffnen", icon: "reload", run: () => void reopenSession(s.id).catch(fail) }
      : { label: "Erledigt", icon: "check", run: () => void closeSession(s.id).then(() => info(`„${s.title}“ ist erledigt.`)).catch(fail) },
    s.archived
      ? { label: "Aus dem Archiv holen", icon: "archive", run: () => void archiveSession(s.id, false).catch(fail) }
      : { label: "Archivieren", icon: "archive", run: () => void archiveSession(s.id).then(() => info(`„${s.title}“ ist archiviert.`)).catch(fail) },
    // Gespräch mit Jeff (server/meetings/talk.ts): a Hermes session as a meeting to read again; off again here.
    ...(s.harness === "hermes" && !s.side
      ? [
          s.conversation === true || (s.conversation == null && (s.voice ?? 0) > 0)
            ? { label: "Nicht mehr als Gespräch", icon: "talk" as IconName, run: () => void setConversation(s.id, false).then(() => info("Nicht mehr unter Meetings.")).catch(fail) }
            : { label: "Als Gespräch speichern", icon: "talk" as IconName, run: () => void setConversation(s.id, true).then(() => info("Gespeichert. Das Gespräch steht unter Meetings.")).catch(fail) },
        ]
      : []),
    // With a vault folder the block shows even before the first project: "Ohne Projekt" and "Neues Projekt …".
    ...(o.projects?.length || o.canAdd
      ? [
          { heading: "Projekt" } as CtxItem,
          // Closed projects are not offered, unless this session is already in one (then it says so).
          ...pickable(o.projects ?? [], s.project).map((p) => ({ label: p.closed ? `${p.name} · abgeschlossen` : p.name, icon: (s.project === p.id ? "check" : "folder") as IconName, run: () => void setSessionProject(s.id, p.id).then(() => info(`In ${p.name}.`)).catch(fail) })),
          { label: "Ohne Projekt", icon: (!s.project ? "check" : undefined) as IconName | undefined, run: () => void setSessionProject(s.id, null).catch(fail) },
          ...(o.canAdd
            ? [
                {
                  label: "Neues Projekt …",
                  icon: "plus" as IconName,
                  ask: "Name des Projekts",
                  submit: (t: string) => newProject(s.area ?? "", t).then((p) => p && setSessionProject(s.id, p.id).then(() => p, (e) => (fail(e), null))),
                },
              ]
            : []),
        ]
      : []),
    ...(others.length ? [{ heading: "Verschieben nach" } as CtxItem, ...others.map((a) => ({ label: a.name, run: () => void moveSession(s.id, a.id || null).then(() => info(`Verschoben nach ${a.name}.`)).catch(fail) }))] : []),
    { sep: true },
    { label: "Session-ID kopieren", icon: "clip", run: () => void navigator.clipboard.writeText(s.id).then(() => info("Session-ID kopiert.")).catch(fail) },
    { sep: true },
    { label: "Löschen", icon: "trash", danger: "Wirklich löschen? Jeff vergisst die Session.", run: () => void deleteSession(s.id).then(() => info(`„${s.title}“ ist gelöscht.`)).catch(fail) },
  ];
}

/** One project of the Bereich in the list: its sessions (and how many documents it has). Only sessions: meetings
 *  live in the context column (Side.tsx) and the meeting view, not as rows here (Alex, 14 Dec). */
type Group = { id: string | null; name: string; sessions: Session[]; docs: number; waits: boolean; last: number; repo?: string; closed?: number | null };
const dayOf = (ms: number) => DAY.format(ms);
/** Coming ones first (soonest on top), then the past (newest on top). */
const meetingOrder = (a: MeetingRow, b: MeetingRow) => (a.upcoming === b.upcoming ? (a.upcoming ? startMs(a.start) - startMs(b.start) : startMs(b.start) - startMs(a.start)) : a.upcoming ? -1 : 1);
const counts = (g: Group) => [g.sessions.length && `${g.sessions.length} ${g.sessions.length === 1 ? "Session" : "Sessions"}`, g.docs && `${g.docs} ${g.docs === 1 ? "Dokument" : "Dokumente"}`].filter(Boolean).join(" · ");

/** `open` = the session shown in the thread pane beside the list, `openMeeting` the meeting: the list is then a
 *  narrow column. `project` narrows the whole Bereich (this list and the side column) to one project. */
/** `groupsOpen`: start with every project group open (true) or folded (false); unset = as Alex left them on this device
 *  (localStorage), else open when a session is in it. For Elyx and previews. */
export function Bereich({ area, areas, sessions, agent, fromEingang, onSession, onBuzz, open, openMeeting, project, onProject, onMeeting, groupsOpen, dash }: { area: AreaLook; areas: AreaLook[]; sessions: Session[]; agent: string; fromEingang: Set<string>; onSession: (id: string) => void; onBuzz?: (s: Session) => void; open?: string | null; openMeeting?: string | null; project?: string | null; onProject?: (id: string | null) => void; onMeeting?: (id: string) => void; groupsOpen?: boolean; /** The Bereich as its dashboard (Alex, 19 Dec). */ dash?: boolean }) {
  const narrow = !!open || !!openMeeting;
  const overview = area.id === "";
  const [doneOpen, setDoneOpen] = useState(false);
  const [archOpen, setArchOpen] = useState(false);
  const [text, setText] = useState("");
  const ctx = useContextMenu();
  const pj = useProjects(area.id);
  const projects = pj?.projects ?? [];
  const meetings = useMeetings(area.id)?.list ?? [];
  const docs = useDocuments(overview ? "" : area.id, null) ?? [];
  const filter = overview ? null : (project ?? null);
  const fp = projects.find((p) => p.id === filter);
  const projectName = (id: string | null | undefined) => (id ? (projects.find((p) => p.id === id)?.name ?? null) : null);
  // Main session → orchestrator → worker: a session another one started (a T3 run) sits under its parent,
  // not in the lists itself. A child that waits makes its parent "braucht dich" (lib/homeStatus.ts), so the
  // decision shows up top under that parent.
  const byId = new Map(sessions.map((s) => [s.id, s]));
  // A side question (/btw, a T3 side chat) and a worker always sit under their session; a /branch copy is a
  // session of its own. A waiting worker makes its parent "braucht dich" (lib/homeStatus.ts).
  const nested = (s: Session) => !!s.parent && !s.branch && !!byId.get(s.parent) && !byId.get(s.parent)!.archived;
  // Children newest activity first; a parent counts its children's activity (lib/sessionOrder.ts, DESIGN.md).
  // Children per parent and each session's last activity, worked out once per render (a sort used to
  // filter the whole list again on every comparison).
  const kidsBy = new Map<string, Session[]>();
  for (const k of sessions) if (k.parent && !k.branch && !k.archived) kidsBy.set(k.parent, [...(kidsBy.get(k.parent) ?? []), k]);
  for (const ks of kidsBy.values()) ks.sort(byActivity());
  const kidsOf = (id: string) => kidsBy.get(id) ?? [];
  const lastBy = new Map(sessions.map((s) => [s.id, lastActive(s, kidsOf(s.id))]));
  const lastOf = (s: Session) => lastBy.get(s.id) ?? lastActive(s, kidsOf(s.id));
  const newest = byActivity(lastOf);
  const known = new Set(projects.map((p) => p.id));
  const projOf = (s: Session) => (s.project && (known.has(s.project) || !pj) ? s.project : null);
  const inScope = (s: Session) => !filter || s.project === filter;
  const all = sessions.filter((s) => (s.area ?? "") === area.id && !nested(s) && inScope(s));
  const mine = all.filter((s) => !s.archived);
  const archived = all.filter((s) => s.archived);
  // "Braucht dich" only for what really waits for Alex (lib/homeStatus.ts): a question, an approval, a fresh
  // failure, or a child that waits. A plain answer (replied) is "neu", never "braucht dich": it sits with the
  // running ones in its project. Jeff's own page groups everything by Bereich (Home.tsx).
  const kindHere = (s: Session) => kindOf(s, kidsOf(s.id));
  const needOf = (s: Session) => { const k = kindHere(s); return k.k === "need" ? k.need : undefined; };
  const waits = (s: Session) => kindHere(s).k === "need";
  const lively = (s: Session) => ["neu", "seen", "run"].includes(kindOf(s, kidsOf(s.id)).k);
  const need = (overview ? sessions.filter((s) => !s.archived && waits(s) && !nested(s)) : mine.filter(waits)).sort(newest);
  const areaOfS = (s: Session) => (overview && s.area ? areas.find((a) => a.id === s.area) : undefined);
  const run = (overview ? sessions.filter((s) => !s.archived && !nested(s) && !waits(s) && lively(s)) : mine.filter((s) => !waits(s) && (s.state === "running" || s.state === "idle" || s.state === "replied"))).sort(newest);
  const done = mine.filter((s) => !waits(s) && (s.state === "done" || s.state === "failed")).sort(newest);
  // The wide list holds its order while the pointer is over it or it scrolls (lib/stableOrder.ts, DESIGN.md
  // "Sessionliste: Ordnung"): live status changes in place; it sorts again a moment after the pointer leaves.
  const [wideEl, setWideEl] = useState<HTMLDivElement | null>(null);
  const arrange = useHeldOrder(useHover(wideEl));
  const kidsHeld = (id: string) => arrange(`k:${id}`, kidsOf(id), (k) => k.id);
  const home = overview
    ? arrange("home", homeGroups(sessions, areas.filter((a) => a.id !== "")), (g) => g.id).map((g) => ({
        ...g,
        rows: arrange(`home:${g.id}`, g.rows, (r) => r.s.id).map((r) => ({ ...r, kids: arrange(`k:${r.s.id}`, r.kids, (k) => k.id) })),
      }))
    : [];
  const menu = (s: Session) => sessionMenu(s, { areas, projects: s.area === area.id ? projects : undefined, canAdd: s.area === area.id && !!pj?.vault, onOpen: () => onSession(s.id), onBuzz: onBuzz && (() => onBuzz(s)) });
  // Children that work under a session shown here (in "Braucht dich" or "Läuft") count as running too.
  const busyKids = [...new Set([...need, ...run].flatMap((s) => kidsOf(s.id)))].filter((k) => k.state === "running" && nested(k));
  const tot = totals(home);
  const homeSub = countParts({ ...tot, need: tot.need + tot.blocked, blocked: 0 }).map((p) => p.text).join(" · ") || "Alles ruhig";
  // A Bereich counts like Jeff's page (lib/homeStatus.ts): rows that show the word, child rows included.
  const here = overview ? tot : totals(homeGroups(sessions.filter((s) => (s.area ?? "") === area.id && inScope(s)), areas.filter((a) => a.id === area.id)));
  const hereSub = countParts({ ...here, need: here.need + here.blocked, blocked: 0 }).map((p) => p.text).join(" · ");
  const asDash = !!dash && !overview && !filter;
  const dayStart = new Date().setHours(0, 0, 0, 0);
  const doneToday = mine.filter((s) => (s.state === "replied" || s.state === "done") && !waits(s) && activeOf(s) >= dayStart).length;
  const dashSub = [need.length && `${need.length} ${need.length === 1 ? "braucht" : "brauchen"} dich`, run.filter((s) => s.state === "running").length && `${run.filter((s) => s.state === "running").length} läuft`, doneToday && `${doneToday} heute fertig`].filter(Boolean).join(" · ") || "Alles ruhig";
  const sub = overview ? homeSub : asDash ? dashSub : `${agent} · ${hereSub || "Hier läuft gerade nichts"}`;
  const scoped = meetings.filter((m) => !filter || m.project === filter).sort(meetingOrder);
  // The project list: every open project of the Bereich, then "Ohne Projekt"; the most recently active first.
  // Sessions only: meetings sit in the context column and the meeting view, never as rows or in counts here.
  // Closed ones (Abschließen) leave it and sit folded under "Abgeschlossen (N)" at the bottom, most recently closed first.
  const [groups, closedGroups]: [Group[], Group[]] = (() => {
    if (overview) return [[], []];
    const active = [...need, ...run];
    const of = (id: string | null) => {
      const ss = active.filter((s) => projOf(s) === id).sort(newest);
      return { sessions: ss, docs: docs.filter((d) => d.project === id).length, waits: ss.some(waits), last: Math.max(0, ...ss.map(lastOf)) };
    };
    // A project with sessions sorts by their newest activity (a child's counts), never by its folder's date; "Ohne
    // Projekt" takes its place among them. Projects without a session follow, most recently changed first.
    const all: Group[] = projects.map((p) => {
      const g = of(p.id);
      return { id: p.id, name: p.name, ...g, last: g.sessions.length ? g.last : p.updated, closed: p.closed };
    });
    const rest = of(null);
    const open = all.filter((g) => !g.closed);
    if (rest.sessions.length || !open.length) open.push({ id: null, name: "Ohne Projekt", ...rest, docs: 0 });
    const list = open.sort((a, b) => Number(!b.sessions.length) - Number(!a.sessions.length) || b.last - a.last);
    const held = arrange("projects", list, (g) => g.id ?? "-").map((g) => ({ ...g, sessions: arrange(`p:${g.id ?? "-"}`, g.sessions, (s) => s.id) }));
    return [held, all.filter((g) => g.closed).sort((a, b) => b.closed! - a.closed!)];
  })();
  // Folded or open: open by default when a session is in it; Alex's own choice is kept.
  const [fold, setFold] = useState<Record<string, boolean>>(() => {
    if (groupsOpen !== undefined) return {};
    try {
      return JSON.parse(localStorage.getItem(`jeff.fold.${area.id}`) ?? "{}");
    } catch {
      return {};
    }
  });
  const gkey = (g: Group) => g.id ?? "-";
  // A closed project stays folded until Alex opens it; so does the "Abgeschlossen" block itself.
  const isOpen = (g: Group) => fold[gkey(g)] ?? groupsOpen ?? (!g.closed && g.sessions.length > 0);
  const CLOSED = "~abgeschlossen";
  const closedOpen = fold[CLOSED] ?? false;
  const toggle = (g: Group | typeof CLOSED) => {
    const k = g === CLOSED ? g : gkey(g);
    const next = { ...fold, [k]: g === CLOSED ? !closedOpen : !isOpen(g) };
    setFold(next);
    try {
      localStorage.setItem(`jeff.fold.${area.id}`, JSON.stringify(next));
    } catch {
      /* private window */
    }
  };
  // Abschließen / Wieder öffnen: right away, no question; the toast says it (and how many sessions still run in
  // it, since closing does not stop them) and takes it back for 8 s.
  const [undoP, setUndoP] = useState<{ p: Project; closed: boolean; text: string; t0: number } | null>(null);
  useEffect(() => {
    if (!undoP) return;
    const t = setTimeout(() => setUndoP(null), 8000);
    return () => clearTimeout(t);
  }, [undoP]);
  const setClosed = (p: Project, closed: boolean) =>
    void closeProject(area.id, p.id, closed).then(() => {
      const busy = sessions.filter((s) => s.area === area.id && s.project === p.id && !s.archived && (s.state === "running" || s.state === "waiting")).length;
      const still = closed && busy ? ` ${busy === 1 ? "Eine Session läuft" : `${busy} Sessions laufen`} noch.` : "";
      setUndoP({ p, closed, text: `„${p.name}“ ${closed ? "abgeschlossen" : "wieder geöffnet"}.${still}`, t0: Date.now() });
    }, fail);
  const undoClose = () => {
    const u = undoP;
    setUndoP(null);
    if (u) void closeProject(area.id, u.p.id, !u.closed).catch(fail);
  };
  /** The project's own menu (right-click on its row, its "…", or the "…" beside its name when the Bereich is narrowed to it). */
  const projectMenu = (p: Project): CtxItem[] => [
    ...(filter === p.id ? [] : [{ label: `Nur ${p.name} zeigen`, icon: "right" as IconName, run: () => onProject?.(p.id) }, { sep: true } as CtxItem]),
    p.closed ? { label: "Wieder öffnen", icon: "reload", run: () => setClosed(p, false) } : { label: "Projekt abschließen", icon: "check", run: () => setClosed(p, true) },
  ];
  const projectById = (id: string | null) => (id ? (projects.find((p) => p.id === id) ?? null) : null);
  // "+": a new project (a folder with context.md in the Bereich's vault folder).
  const [adding, setAdding] = useState<string | null>(null);
  const addProject = (name: string) => {
    if (!name.trim()) return setAdding(null);
    void newProject(area.id, name).then((p) => p && (setAdding(null), onProject?.(p.id)));
  };
  // Hermes by default; T3 only where a Bereich has its repository. In a Bereich that is its own repo, on
  // Jeff's page the repo picks the Bereich (one repo belongs to one Bereich, so nothing is offered twice).
  const t3Areas = areas.filter((a) => a.repo);
  const [t3, setT3] = useState<string | null>(null); // the Bereich whose repo a T3 session works in
  // The slash menu of the start composer: Hermes' commands (a new session starts on the default profile), and
  // Jeff's own /t3 where a repo is there for it. With T3 picked there is no menu: T3 offers no commands.
  const hermesCommands = useCommands("default");
  const canT3 = overview ? t3Areas.length === 1 : !!area.repo;
  const startCommands = hermesCommands && canT3 ? [{ name: "t3", desc: "Den Auftrag in T3 Code starten" }, ...hermesCommands] : hermesCommands;
  const [pick, setPick] = useState<string | null>(null); // the project of the next session
  useEffect(() => setPick(filter), [filter, area.id]);
  // Files for the new session: uploaded to mini1 right away (any size), named by path in the first message.
  const [atts, setAtts] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState<string[]>([]);
  const fileIn = useRef<HTMLInputElement>(null);
  const addFiles = (files: File[]) => {
    for (const f of fresh(files, atts)) {
      setUploading((u) => [...u, f.name]);
      upload(f, f.name)
        .then((a) => setAtts((x) => [...x, a]))
        .catch((e: Error) => info(e.message))
        .finally(() => setUploading((u) => u.filter((n) => n !== f.name)));
    }
  };
  useEffect(() => setT3(null), [area.id]);
  // GPT Live only on Jeff's own page, always into his main session: the one the first call started
  // (remembered on this Mac) as long as it is still there, else a new one.
  const liveSes = useRef<Session | null>(null);
  const liveAsk = async (t: string) => {
    const kept = localStorage.getItem("jeff.live.session");
    const s = liveSes.current ?? sessions.find((x) => x.id === kept && x.state !== "failed") ?? null;
    if (s) {
      liveSes.current = s;
      return s.harness === "hermes" ? askAndWait(s.native, t) : askSession(s.id, t);
    }
    const t0 = Date.now();
    const r = await startSession({ title: "Gespräch mit Jeff", titleSource: "derived", area: null, prompt: t });
    liveSes.current = r as unknown as Session;
    localStorage.setItem("jeff.live.session", r.id);
    onSession(r.id);
    return waitAnswer(r.id, t0);
  };
  const start = async (raw: string) => {
    let t = raw;
    let target = t3;
    if (/^\/t3\b/i.test(t)) {
      t = t.replace(/^\/t3\b\s*/i, "");
      target = overview ? (t3 ?? (t3Areas.length === 1 ? t3Areas[0].id : null)) : area.repo ? area.id : null;
      if (!target) return info(overview ? "Wähl im Composer, in welchem Repo T3 arbeiten soll." : `Für ${area.name} ist kein Repo für T3 eingetragen.`);
      if (!t.trim()) return setT3(target);
    }
    setText("");
    const files = atts;
    try {
      if (target && files.length) throw new Error("T3 nimmt noch keine Dateien. Nimm Hermes oder schick sie in der Session.");
      const prompt = files.length ? `${t.trim() || "Schau dir die angehängten Dateien an."}\n\n${files.map(fileRef).join("\n")}` : t;
      // SCRATCH: a T3 "No project" thread (its own folder under ~/.t3/scratch), on Jeff's page without a Bereich.
      const scratch = target === SCRATCH;
      const inArea = scratch ? null : (target ?? (area.id || null));
      const r = await startSession({ title: (t.split("\n").filter((l) => !l.startsWith(">")).join(" ").trim() || files[0]?.name || "Zitat").split(/\s+/).slice(0, 8).join(" "), titleSource: "derived", area: inArea, prompt, ...(target ? { harness: "t3" } : {}), ...(scratch ? { scratch: true } : {}), ...(inArea === area.id && pick ? { project: pick } : {}) });
      setAtts([]);
      onSession(r.id);
    } catch (e) {
      setText(t);
      info(e instanceof Error ? e.message : String(e));
    }
  };
  // The narrow list beside an open session (NarrowList.tsx): Bereiche on Jeff's page, projects in a Bereich.
  const narrowGroups: NarrowGroup[] = (() => {
    if (!narrow) return [];
    const top = sessions.filter((s) => !s.archived && !nested(s));
    if (overview) {
      const by = new Map<string, NarrowGroup>();
      for (const s of top) {
        const a = s.area ? areas.find((x) => x.id === s.area && x.id !== "") : undefined;
        const key = a?.id ?? "";
        if (!by.has(key)) by.set(key, { key: key || "-", name: a?.name ?? "Ohne Bereich", sessions: [] });
        by.get(key)!.sessions.push(s);
      }
      return [...by.values()];
    }
    const mineTop = top.filter((s) => (s.area ?? "") === area.id && inScope(s));
    if (filter) return [{ key: filter, name: null, sessions: mineTop }];
    const by = new Map<string, NarrowGroup>();
    for (const s of mineTop) {
      const p = projOf(s);
      const key = p ?? "-";
      if (!by.has(key)) by.set(key, { key, name: p ? (projectName(p) ?? p) : "Ohne Projekt", sessions: [] });
      by.get(key)!.sessions.push(s);
    }
    return [...by.values()];
  })();
  const row = (s: Session, compact = narrow) => (
          <Fragment key={s.id}>
          <button type="button" data-id={s.id} className={"rd-run" + (s.id === open ? " on" : "")} aria-current={s.id === open || undefined} onClick={() => onSession(s.id)} onContextMenu={(e) => ctx.show(e, menu(s))} title={compact ? activeTip([s.title, s.where && `${isT3(s) ? "T3" : "Hermes"} · ${s.where}`].filter(Boolean).join("\n"), lastOf(s)) : undefined}>
            {btwTitle(s).btw && <span className="rd-btw-tag">btw</span>}
            {compact ? (
              <span className="rd-t2">{btwTitle(s).title}</span>
            ) : (
              <span className="rd-tr" style={{ flex: "0 1 auto", maxWidth: "60%" }}>
                {btwTitle(s).title}
              </span>
            )}
            {!compact && (
              <span className="rd-tr rd-sp" style={{ color: "var(--ink3)" }}>
                {cleanPreview(s.preview)}
              </span>
            )}
            {!compact && fromEingang.has(s.id) && (
              <span className="rd-omark">
                <Icon name="inbox" size={12} />
                Aus dem Eingang
              </span>
            )}
            {!compact && overview && <Where s={s} area={areaOfS(s)} />}
            {!compact && !overview && <span className="rd-t3slot">{isT3(s) && <span className="rd-t3b" data-tip={s.where ? `T3 Code · ${s.where}` : "T3 Code"}>T3</span>}</span>}
            {compact ? (
              <RowMark state={s.state} need={needOf(s)} />
            ) : (
              <>
                <StatusLabel state={s.state} need={needOf(s)} />
                <span className="rd-ntime" title={fullTime(activeOf(s))}>
                  {since(activeOf(s))}
                </span>
              </>
            )}
          </button>
          <Kids kids={kidsHeld(s.id)} open={open} narrow={compact} onOpen={onSession} onMenu={(e, k) => ctx.show(e, menu(k))} />
          </Fragment>
  );
  const mrow = (m: MeetingRow) => <MeetingLine key={m.id} m={m} on={m.id === openMeeting} narrow={narrow} onOpen={() => onMeeting?.(m.id)} />;
  // One project with its sessions, folded or open, under the shared tree line.
  const group = (g: Group) => {
    const opened = isOpen(g);
    const sesList = narrow ? g.sessions : g.sessions.filter((s) => !waits(s));
    return (
      <div key={gkey(g)} className={cx("rd-pgroup", !!g.closed && "closed")} style={g.id ? ({ "--p": projectColor(g.id) } as React.CSSProperties) : undefined}>
        <div className="rd-pg-h" onContextMenu={(e) => { const p = projectById(g.id); if (p) ctx.show(e, projectMenu(p)); }}>
          <button type="button" className="rd-pg-fold" onClick={() => toggle(g)} aria-expanded={opened} aria-label={opened ? `${g.name} zuklappen` : `${g.name} aufklappen`}>
            <Icon name={opened ? "down" : "right"} size={12} />
          </button>
          {g.id ? (
            <button type="button" className="rd-pg-name" onClick={() => onProject?.(g.id)} data-tip={`Nur ${g.name} zeigen`}>
              <Icon name="folder" size={13} />
              <span className="rd-tr">{g.name}</span>
            </button>
          ) : (
            <span className="rd-pg-name static">
              <span className="rd-pg-ico" aria-hidden />
              <span className="rd-tr">{g.name}</span>
            </span>
          )}
          {g.waits && <Dot kind="b" style={{ flex: "none" }} />}
          {!narrow && <span className="rd-pg-n">{g.closed ? [counts(g), `abgeschlossen ${dayOf(g.closed)}`].filter(Boolean).join(" · ") : counts(g)}</span>}
          {narrow && <span className="rd-pgroup-n">{g.sessions.length || ""}</span>}
          {g.id && !narrow && <IconButton className="rd-pg-dots" icon="dots" size={13} label={`Mehr zu ${g.name}`} onClick={(e) => { const p = projectById(g.id); if (p) ctx.showAt(e.currentTarget, projectMenu(p)); }} />}
        </div>
        {opened && (
          <div className="rd-pg-b">
            {sesList.map((s) => row(s))}
            {!sesList.length && !narrow && <p className="rd-pg-e">{g.sessions.length ? "Wartet oben auf dich." : g.id ? "Gerade nichts offen." : "Nichts."}</p>}
          </div>
        )}
      </div>
    );
  };
  const [allMeetings, setAllMeetings] = useState(false);
  // Narrow: the list's end keeps the composer's height free (--comp-h), so the last row is never flush under it.
  const pad = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = pad.current;
    const cw = el?.querySelector<HTMLElement>(":scope > .rd-cw");
    if (!narrow || !el || !cw) return;
    const set = () => el.style.setProperty("--comp-h", `${Math.ceil(cw.getBoundingClientRect().height)}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(cw);
    return () => {
      ro.disconnect();
      el.style.removeProperty("--comp-h");
    };
  }, [narrow]);
  return (
    <div ref={pad} className={"rd-pad" + (narrow ? " rd-narrow" : "")}>
      {fp || filter ? (
        <>
          <div className="rd-row" style={{ gap: 8 }}>
            <button type="button" className="rd-back" onClick={() => onProject?.(null)} aria-label={`Zurück zu ${area.name}`} data-tip={`Alle Projekte in ${area.name}`}>
              <Icon name="left" size={14} />
              {area.logo ? <Swatch color={area.color} logo={area.logo} size={16} /> : <span className="rd-swq" style={{ background: area.color, width: 10, height: 10 }} />}
              <span className="rd-tr">{area.name}</span>
            </button>
          </div>
          <div className="rd-row" style={{ gap: 10, marginTop: 6 }}>
            <Icon name="folder" size={narrow ? 16 : 20} />
            <h1 className="rd-h1 rd-tr">{fp?.name ?? filter}</h1>
            {fp && <IconButton icon="dots" size={14} label={`Mehr zu ${fp.name}`} onClick={(e) => ctx.showAt(e.currentTarget, projectMenu(fp))} />}
          </div>
          {fp?.closed && <p className="rd-pg-e" style={{ paddingBottom: 0 }}>Abgeschlossen am {dayOf(fp.closed)}. Sessions, Meetings und Dokumente bleiben hier.</p>}
        </>
      ) : (
        <div className="rd-row" style={{ gap: 12 }}>
          {area.logo ? <Swatch color={area.color} logo={area.logo} size={24} /> : <span className="rd-swq" style={{ background: area.color, width: 14, height: 14 }} />}
          <h1 className="rd-h1">{area.name}</h1>
        </div>
      )}
      <p className={overview && !narrow ? "jh-sub" : undefined} style={{ fontSize: 13, color: "var(--ink3)", marginTop: 8 }}>{sub}</p>
      {narrow ? (
        <div className="rd-bscroll nl-scroll">
          <NarrowList groups={narrowGroups} all={sessions} open={open} onOpen={onSession} onMenu={(e, s) => ctx.show(e, menu(s))} tip={activeTip} />
        </div>
      ) : asDash ? (
        <div ref={setWideEl} className="rd-bscroll bd">
          <BereichDash area={area} agent={agent} sessions={sessions} mine={mine} need={need} projects={projects} kidsOf={kidsOf} lastOf={lastOf} needOf={needOf} onSession={onSession} onProject={onProject} onMenu={(e, s) => ctx.show(e, menu(s))} onAdd={pj?.vault ? () => setAdding("") : undefined}
            addForm={adding !== null && (
              <form className="rd-pg-add" onSubmit={(e) => (e.preventDefault(), addProject(adding))}>
                <Field autoFocus value={adding} onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setAdding(null))} placeholder="Name des Projekts" aria-label="Name des Projekts" />
                <Button type="submit" size="sm" variant="primary" disabled={!adding.trim()}>
                  Anlegen
                </Button>
                <Button size="sm" variant="quiet" onClick={() => setAdding(null)}>
                  Abbrechen
                </Button>
              </form>
            )}
          />
        </div>
      ) : (
      <div ref={setWideEl} className={"rd-bscroll" + (overview && !narrow ? " jh-scroll" : "")}>
      {need.length > 0 && !narrow && !overview && (
        <div className="rd-need">
          <span className="rd-lbl" style={{ paddingBottom: 4 }}>
            Braucht dich
          </span>
          {arrange("need", need, (x) => x.id).map((x) => (
            <Fragment key={x.id}>
              <NeedRow s={x} need={needOf(x)} agent={agent} area={overview && x.area ? areas.find((a) => a.id === x.area) : undefined} project={filter ? null : projectName(projOf(x))} onOpen={() => onSession(x.id)} onMenu={(e) => ctx.show(e, menu(x))} />
              <Kids kids={kidsHeld(x.id)} open={open} onOpen={onSession} onMenu={(e, k) => ctx.show(e, menu(k))} />
            </Fragment>
          ))}
        </div>
      )}
      {overview && !narrow ? (
        <HomeGroups groups={home} open={open} onOpen={onSession} onMenu={(e, s) => ctx.show(e, menu(s))} onArea={(id) => (location.hash = `bereich:${id}`)} />
      ) : overview ? (
        <div className="rd-col" style={{ marginTop: 32 }}>
          {!narrow && (
            <span className="rd-lbl" style={{ paddingBottom: 4 }}>
              Läuft
            </span>
          )}
          {!run.length && !(narrow && need.length) && (
            <p className="rd-i3" style={{ fontSize: 13.5, padding: "8px 0" }}>
              {busyKids.length ? `${busyKids.length === 1 ? "Eine Unter-Session arbeitet" : `${busyKids.length} Unter-Sessions arbeiten`}, oben unter ihrer Session.` : need.length ? "Sonst läuft gerade nichts." : `Noch keine Sessions. Schreib ${agent}, womit er anfangen soll.`}
            </p>
          )}
          {arrange("run", narrow ? [...need, ...run] : run, (x) => x.id).map((s) => row(s))}
        </div>
      ) : filter ? (
        <>
          <div className="rd-col" style={{ marginTop: 32 }}>
            <span className="rd-lbl" style={{ paddingBottom: 4 }}>
              Sessions
            </span>
            {arrange("run", narrow ? [...need, ...run] : run, (x) => x.id).map((s) => row(s))}
            {!run.length && !(narrow && need.length) && <p className="rd-i3" style={{ fontSize: 13.5, padding: "8px 0" }}>{need.length ? "Sonst läuft gerade nichts." : `Noch keine Session in ${fp?.name ?? "diesem Projekt"}.`}</p>}
          </div>
          <div className="rd-col" style={{ marginTop: 24 }}>
            <span className="rd-lbl" style={{ paddingBottom: 4 }}>
              Meetings
            </span>
            {(allMeetings ? scoped : scoped.slice(0, 8)).map(mrow)}
            {scoped.length > 8 && !allMeetings && (
              <button type="button" className="rd-run rd-pg-more" onClick={() => setAllMeetings(true)}>
                Alle {scoped.length} Meetings
              </button>
            )}
            {!scoped.length && <p className="rd-i3" style={{ fontSize: 13.5, padding: "8px 0" }}>Noch kein Meeting zu {fp?.name ?? "diesem Projekt"}.</p>}
          </div>
        </>
      ) : (
        <div className="rd-col" style={{ marginTop: 32 }}>
          <div className="rd-row rd-pg-top">
            <span className="rd-lbl">Projekte</span>
            <span className="rd-sp" />
            {!narrow && pj?.vault && <IconButton icon="plus" size={13} label="Neues Projekt" onClick={() => setAdding("")} />}
          </div>
          {adding !== null && (
            <form className="rd-pg-add" onSubmit={(e) => (e.preventDefault(), addProject(adding))}>
              <Field autoFocus value={adding} onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setAdding(null))} placeholder="Name des Projekts" aria-label="Name des Projekts" />
              <Button type="submit" size="sm" variant="primary" disabled={!adding.trim()}>
                Anlegen
              </Button>
              <Button size="sm" variant="quiet" onClick={() => setAdding(null)}>
                Abbrechen
              </Button>
            </form>
          )}
          {adding !== null && <p className="rd-pg-e">Legt den Ordner {pj?.vault}/… mit einer context.md an.</p>}
          {(narrow ? groups.filter((g) => g.sessions.length || g.id === projOf(byId.get(open ?? "") ?? ({} as Session))) : groups).map(group)}
          {!projects.length && pj && !narrow && (
            <p className="rd-pg-e">{pj.vault ? "Noch keine Projekte. Mit + legst du eins an." : `Für ${area.name} gibt es in /ops noch keinen Ordner (${pj.vaultWant}).`}</p>
          )}
          {projects.length > 0 && !projects.some((p) => !p.closed) && !narrow && <p className="rd-pg-e">Keine offenen Projekte. Mit + legst du ein neues an.</p>}
          {closedGroups.length > 0 && (
            <div className="rd-pg-closed">
              <button type="button" className="rd-pg-closed-h" onClick={() => toggle(CLOSED)} aria-expanded={closedOpen}>
                <Icon name={closedOpen ? "down" : "right"} size={12} />
                <span>Abgeschlossen ({closedGroups.length})</span>
              </button>
              {closedOpen && closedGroups.map(group)}
            </div>
          )}
        </div>
      )}
      {done.length > 0 && (
        <>
          <button type="button" className="rd-row rd-qlink" style={{ display: "flex", marginTop: 20, gap: 6, fontSize: 12.5, width: "max-content" }} onClick={() => setDoneOpen(!doneOpen)} aria-expanded={doneOpen}>
            <span>{done.length} erledigt</span>
            <Icon name={doneOpen ? "down" : "right"} size={12} />
          </button>
          {doneOpen && (
            <div className="rd-col" style={{ marginTop: 6 }}>
              {arrange("done", done, (x) => x.id).map((s) => (
                <Fragment key={s.id}>
                  <button type="button" className={"rd-run" + (s.id === open ? " on" : "")} aria-current={s.id === open || undefined} style={narrow ? { color: "var(--ink3)" } : { color: "var(--ink3)", height: 34 }} onClick={() => onSession(s.id)} onContextMenu={(e) => ctx.show(e, menu(s))} title={narrow ? activeTip(s.title, lastOf(s)) : undefined}>
                    <span className={narrow ? "rd-t2" : "rd-tr rd-sp"}>{s.title}</span>
                    {!narrow && !filter && projectName(projOf(s)) && <span className="rd-pg-tag">{projectName(projOf(s))}</span>}
                    {narrow ? (
                      <RowMark state={s.state} />
                    ) : (
                      <>
                        <StatusLabel state={s.state} />
                        <span className="rd-ntime" title={fullTime(activeOf(s))}>
                          {since(activeOf(s))}
                        </span>
                      </>
                    )}
                  </button>
                  <Kids kids={kidsHeld(s.id)} open={open} narrow={narrow} onOpen={onSession} onMenu={(e, k) => ctx.show(e, menu(k))} />
                </Fragment>
              ))}
            </div>
          )}
        </>
      )}
      {archived.length > 0 && (
        <>
          <button type="button" className="rd-row rd-qlink" style={{ display: "flex", marginTop: 12, gap: 6, fontSize: 12.5, width: "max-content" }} onClick={() => setArchOpen(!archOpen)} aria-expanded={archOpen}>
            <span>{archived.length} archiviert</span>
            <Icon name={archOpen ? "down" : "right"} size={12} />
          </button>
          {archOpen && (
            <div className="rd-col" style={{ marginTop: 6 }}>
              {archived.map((s) => (
                <button key={s.id} type="button" className={"rd-run" + (s.id === open ? " on" : "")} style={narrow ? { color: "var(--ink3)" } : { color: "var(--ink3)", height: 34 }} onClick={() => onSession(s.id)} onContextMenu={(e) => ctx.show(e, menu(s))} title={narrow ? activeTip(s.title, activeOf(s)) : undefined}>
                  <Icon name="archive" size={13} />
                  <span className={narrow ? "rd-t2" : "rd-tr rd-sp"}>{s.title}</span>
                  {!narrow && (
                    <span className="rd-ntime" title={fullTime(activeOf(s))}>
                      {since(activeOf(s))}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      </div>
      )}
      {ctx.node}
      {undoP && (
        <Toast float bar action="Rückgängig" onAction={undoClose} key={undoP.t0}>
          {undoP.text}
        </Toast>
      )}
      <input ref={fileIn} type="file" multiple hidden onChange={(e) => (e.target.files && addFiles(Array.from(e.target.files)), (e.target.value = ""))} />
      <Composer
        placeholder={t3 ? `Auftrag für T3 in ${areas.find((a) => a.id === t3)?.repo ?? "eigenem Ordner"}` : `Nachricht an ${agent}${!overview && projectName(pick) ? ` · ${projectName(pick)}` : ""}`}
        value={text}
        onChange={(v) => (setText(v), !t3 && /^\/t3\s/i.test(v) && (overview ? t3Areas.length === 1 : !!area.repo) && (setT3(overview ? t3Areas[0].id : area.id), setText(v.replace(/^\/t3\s/i, ""))))}
        multiline
        stack
        onSend={(t) => void start(t)}
        commands={t3 ? null : startCommands}
        live={overview ? { ask: liveAsk, context: "Jeffs Hauptsession" } : undefined}
        attach={() => fileIn.current?.click()}
        onFiles={addFiles}
        canSend={atts.length > 0 && !uploading.length}
        disabled={uploading.length > 0}
        above={
          (atts.length > 0 || uploading.length > 0) && (
            <div className="rd-achips">
              {uploading.map((n, k) => (
                <span key={"u" + k} className="rd-achip" title={n}>
                  <Icon name="doc" size={13} />
                  <span className="rd-tr">{n} · lädt hoch …</span>
                </span>
              ))}
              {atts.map((a, k) => (
                <span key={k} className="rd-achip" title={a.name}>
                  <Icon name="doc" size={13} />
                  <span className="rd-tr">{a.name}</span>
                  <button type="button" aria-label="Entfernen" onClick={() => setAtts(atts.filter((_, j) => j !== k))}>
                    <Icon name="x" size={11} />
                  </button>
                </span>
              ))}
            </div>
          )
        }
        lead={!overview && (projects.length > 0 || !!pj?.vault) ? <ProjectPick projects={pickable(projects, pick)} value={pick} onChange={setPick} onCreate={pj?.vault ? (t) => newProject(area.id, t) : undefined} /> : undefined}
        tool={overview || area.repo ? <HarnessPick areas={overview ? t3Areas : [area]} scratch={overview} value={t3} onChange={setT3} /> : undefined}
      />
    </div>
  );
}

/** A meeting in a project's own view (the Bereich narrowed to it; never in the Bereich's project list): calendar
 *  mark, title, the people, when; the blue dot when promises of Alex's
 *  are open (the only colour, as in legacy-app). */
export function MeetingLine({ m, on, narrow, onOpen }: { m: MeetingRow; on?: boolean; narrow?: boolean; onOpen: () => void }) {
  const open = m.summary.mineOpen;
  const sub = generic(m) && m.people.length ? m.title : names(m.people, 3);
  return (
    <button type="button" className={cx("rd-run rd-mrow", on && "on", m.empty && !m.upcoming && "dim")} aria-current={on || undefined} onClick={onOpen} data-tip={narrow && sub ? sub : undefined}>
      <Icon name={isTalk(m) ? "talk" : "cal"} size={13} />
      <span className={"rd-tr" + (narrow ? " rd-sp" : "")} style={narrow ? undefined : { flex: "0 1 auto", maxWidth: "60%" }}>
        {titleOf(m)}
      </span>
      {!narrow && <span className="rd-tr rd-sp rd-mrow-sub">{sub}</span>}
      {open > 0 && <Dot kind="b" style={{ flex: "none" }} />}
      {open > 0 && !narrow && <span className="rd-mrow-w">{open === 1 ? "Eine Zusage offen" : `${open} Zusagen offen`}</span>}
      {m.upcoming && !narrow && <span className="rd-mrow-w">kommt</span>}
      <span className="rd-ntime rd-mrow-t" title={`${shortDay(m.start)} ${hm(m.start)}`}>
        {narrow ? (m.upcoming && dayLabel(m.start) === "Heute" ? hm(m.start) || "Heute" : dayLabel(m.start)) : whenOf(m)}
      </span>
    </button>
  );
}

/** Hermes or T3 for the next session. One Bereich with a repo: a toggle. Several (Jeff's page): a menu of repos,
 *  each naming its Bereich. */
const SCRATCH = "@scratch";

/** A menu that opens above its button, in the app's root (inside the narrow session column it was cut off). */
function usePop() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null);
  useEffect(() => {
    if (!open) return setAt(null);
    const r = ref.current?.getBoundingClientRect();
    if (r) setAt({ left: Math.max(8, Math.min(r.left - 8, innerWidth - Math.min(420, innerWidth - 16) - 8)), bottom: innerHeight - r.top + 10 });
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !pop.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key);
    return () => (document.removeEventListener("pointerdown", down, true), document.removeEventListener("keydown", key));
  }, [open]);
  const root = typeof document !== "undefined" ? document.querySelector(".rd-root") : null;
  const node = (children: ReactNode) =>
    open && at && root
      ? createPortal(
          <div ref={pop} style={{ position: "fixed", left: at.left, bottom: at.bottom, zIndex: 80 }}>
            {children}
          </div>,
          root,
        )
      : null;
  return { open, setOpen, ref, node };
}

function HarnessPick({ areas, scratch, value, onChange }: { areas: AreaLook[]; scratch?: boolean; value: string | null; onChange: (v: string | null) => void }) {
  const p = usePop();
  const cur = areas.find((a) => a.id === value);
  const label = value === SCRATCH ? "T3 · No project" : cur ? `T3 · ${cur.repo}` : "Hermes";
  const pick = (v: string | null) => (onChange(v), p.setOpen(false));
  return (
    <span ref={p.ref} className="rd-hpick-w">
      <button type="button" className={cx("rd-hpick", value && "t3")} onClick={() => p.setOpen(!p.open)} aria-haspopup="menu" aria-expanded={p.open} aria-label={`Läuft in: ${label}`} data-tip={`Läuft in: ${label}`}>
        <Icon name={value ? "term" : "brain"} size={13} />
        <span className="rd-hpick-t">{label}</span>
        <Icon name="down" size={11} />
      </button>
      {p.node(
        <Menu label="Wo die Session läuft" className="rd-hmenu">
          <MenuItem className="rd-hrow" onClick={() => pick(null)} aria-checked={!value}>
            <span className="rd-hlogo">
              <Logo k="jeff" size={18} />
            </span>
            <span className="rd-hname">Hermes</span>
            <span className="rd-hwhere">Jeff auf mini1</span>
            <span className="rd-hcheck">{!value && <Icon name="check" size={13} />}</span>
          </MenuItem>
          <div className="rd-sep" role="separator" />
          <div className="rd-lbl">T3 Code · Repo</div>
          {scratch && (
            <MenuItem className="rd-hrow" onClick={() => pick(SCRATCH)} aria-checked={value === SCRATCH}>
              <span className="rd-hlogo">
                <Logo k="t3" size={18} />
              </span>
              <span className="rd-hname">No project</span>
              <span className="rd-hwhere">eigener Ordner</span>
              <span className="rd-hcheck">{value === SCRATCH && <Icon name="check" size={13} />}</span>
            </MenuItem>
          )}
          {areas.map((a) => (
            <MenuItem key={a.id} className="rd-hrow" onClick={() => pick(a.id)} aria-checked={value === a.id}>
              <span className="rd-hlogo">
                <Swatch color={a.color} logo={a.logo} size={a.logo ? 16 : 10} />
              </span>
              <span className="rd-hname mono">{a.repo}</span>
              <span className="rd-hwhere">{a.name}</span>
              <span className="rd-hcheck">{value === a.id && <Icon name="check" size={13} />}</span>
            </MenuItem>
          ))}
        </Menu>,
      )}
    </span>
  );
}

/** The project the next session works in (beside Hermes/T3 in the composer). `onCreate` (only where the Bereich has a
 *  vault folder): a foot row "Neues Projekt" that turns into a field; the new project is then the pick. */
function ProjectPick({ projects, value, onChange, onCreate }: { projects: Project[]; value: string | null; onChange: (v: string | null) => void; onCreate?: (name: string) => Promise<Project | null> }) {
  const p = usePop();
  const [adding, setAdding] = useState(false);
  const [made, setMade] = useState<Project | null>(null); // shown in the pill until the list has it
  useEffect(() => void (p.open || setAdding(false)), [p.open]);
  const cur = projects.find((x) => x.id === value) ?? (made?.id === value ? made : undefined);
  const pick = (v: string | null) => (onChange(v), p.setOpen(false));
  return (
    <span ref={p.ref} className="rd-hpick-w shrink">
      <button type="button" className="rd-hpick" onClick={() => p.setOpen(!p.open)} aria-haspopup="menu" aria-expanded={p.open} aria-label={`Projekt der neuen Session: ${cur ? cur.name : "Ohne Projekt"}`} title={cur ? cur.name : "Ohne Projekt"} data-empty={cur ? undefined : ""}>
        <Icon name="folder" size={13} />
        <span className="rd-hpick-t">{cur ? cur.name : "Ohne Projekt"}</span>
        <Icon name="down" size={11} />
      </button>
      {p.node(
        <Menu label="Projekt der Session" className="rd-hmenu rd-pmenu">
          <div className="rd-lbl">Projekt</div>
          <div className="rd-pmenu-list">
            {projects.map((x) => (
              <MenuItem key={x.id} className="rd-hrow" onClick={() => pick(x.id)} aria-checked={value === x.id}>
                <span className="rd-hlogo">
                  <Icon name="folder" size={14} />
                </span>
                <span className="rd-hname">{x.name}</span>
                <span className="rd-hwhere">{x.closed ? "abgeschlossen" : ""}</span>
                <span className="rd-hcheck">{value === x.id && <Icon name="check" size={13} />}</span>
              </MenuItem>
            ))}
            {projects.length > 0 && <div className="rd-sep" role="separator" />}
            <MenuItem className="rd-hrow" onClick={() => pick(null)} aria-checked={!value}>
              <span className="rd-hlogo" />
              <span className="rd-hname">Ohne Projekt</span>
              <span className="rd-hwhere" />
              <span className="rd-hcheck">{!value && <Icon name="check" size={13} />}</span>
            </MenuItem>
          </div>
          {onCreate && (
            <div className="rd-pmenu-foot">
              <div className="rd-sep" role="separator" />
              {adding ? (
                <AskField
                  className="rd-ask rd-pmenu-ask"
                  placeholder="Name des Projekts"
                  onCancel={() => setAdding(false)}
                  submit={(t) => onCreate(t).then((n) => n && (setMade(n), pick(n.id)))}
                />
              ) : (
                <MenuItem className="rd-hrow rd-pmenu-new" onClick={() => setAdding(true)}>
                  <span className="rd-hlogo">
                    <Icon name="plus" size={14} />
                  </span>
                  <span className="rd-hname">Neues Projekt</span>
                  <span className="rd-hwhere" />
                  <span className="rd-hcheck" />
                </MenuItem>
              )}
            </div>
          )}
        </Menu>,
      )}
    </span>
  );
}

/** The sessions one session started (its workers), indented under it: state, title, PR or last line. */
/** `narrow`: the column beside a session, where a child shows only its title and time. */
function Kids({ kids, open, narrow, onOpen, onMenu }: { kids: Session[]; open?: string | null; narrow?: boolean; onOpen: (id: string) => void; onMenu: (e: React.MouseEvent, s: Session) => void }) {
  if (!kids.length) return null;
  return (
    <div className="rd-kids" role="group" aria-label="Unter-Sessions">
      {kids.map((k) => {
        const t = btwTitle(k);
        return (
        <button key={k.id} type="button" data-id={k.id} className={"rd-run rd-kid" + (k.id === open ? " on" : "")} aria-current={k.id === open || undefined} onClick={() => onOpen(k.id)} onContextMenu={(e) => onMenu(e, k)} title={narrow ? activeTip(t.title, activeOf(k)) : undefined}>
          <span className="rd-kidline" aria-hidden />
          <span className={"st-run " + (isT3(k) ? "t3" : "hermes")}>{isT3(k) ? "T3" : "Hermes"}</span>
          {t.btw && <span className="rd-btw-tag">btw</span>}
          {narrow ? <span className="rd-t2">{t.title}</span> : <span className="rd-tr" style={{ flex: "0 1 auto", maxWidth: "60%" }} title={t.title}>{t.title}</span>}
          {!narrow && <span className="rd-tr rd-sp rd-i3" style={{ fontSize: 12.5 }}>
            {k.note ?? ""}
          </span>}
          {!narrow && <span className="rd-t3slot" />}
          {narrow ? (
            <RowMark state={k.state} />
          ) : (
            <>
              <StatusLabel state={k.state} />
              <span className="rd-ntime" title={fullTime(activeOf(k))}>
                {since(activeOf(k))}
              </span>
            </>
          )}
        </button>
        );
      })}
    </div>
  );
}

/** One session that waits for Alex, in one dense row: dot, title, what it wants, and the quick actions. */
function NeedRow({ s, need, agent, area, project, onOpen, onMenu }: { s: Session; need?: NeedKind; agent: string; area?: AreaLook; project?: string | null; onOpen: () => void; onMenu: (e: React.MouseEvent) => void }) {
  const q = useQuickAnswer(s);
  const text = cleanPreview(s.preview) || (s.state === "replied" ? `${agent} hat geantwortet.` : "Wartet auf deine Antwort.");
  // A decision (approve, choices) stays in sight; a plain "Antworten" only shows on hover, in place of the time.
  const quiet = !q.approval && !q.choices.length && q.reply == null;
  return (
    <div className={"rd-nrow" + (q.reply != null ? " open" : "")} onContextMenu={onMenu}>
      <div className="rd-nline">
        <button type="button" className="rd-nmain" onClick={onOpen} title={text}>
          <span className="rd-tr rd-ntitle">{s.title}</span>
          <span className="rd-tr rd-ntext">{text}</span>
        </button>
        <Where s={s} area={area} project={project} />
        <StatusLabel state={s.state} approval={!!q.approval} need={need} />
        <span className={"rd-ntime" + (quiet ? " hov" : "")} title={fullTime(activeOf(s))}>
          {since(activeOf(s))}
        </span>
        <span className={"rd-nact" + (quiet ? " hov" : "")}>
          <QuickButtons q={q} s={s} />
          {s.state === "replied" && <IconButton icon="check" size={13} label="Erledigt" onClick={() => q.go(closeSession(s.id), `„${s.title}“ ist erledigt.`)} />}
          <IconButton icon="right" size={13} label="Session öffnen" onClick={onOpen} />
        </span>
      </div>
      <QuickReply q={q} agent={agent} />
    </div>
  );
}

/** Where a session comes from, in one quiet tag at the row's end: its project (in a Bereich), else the Bereich
 *  (logo) and the repo or "Kein Projekt"; T3 as a mark. The harness and the repo show on hover. */
function Where({ s, area, project }: { s: Session; area?: AreaLook; project?: string | null }) {
  const t3 = isT3(s);
  const place = s.where ?? (t3 ? undefined : "Jeff");
  const label = project ?? [area?.name, place && place !== area?.name ? place : null].filter(Boolean).join(" · ");
  return (
    <span className="rd-where" data-tip={`${t3 ? "T3 Code auf dem MacBook" : "Hermes auf Mini 1"}${area ? ` · Bereich ${area.name}` : ""}${s.where ? ` · ${s.where}` : ""}`}>
      {project ? <Icon name="folder" size={11} /> : area?.logo ? <Swatch color={area.color} logo={area.logo} size={12} /> : null}
      {t3 && <span className="rd-where-h">T3</span>}
      {label && <span className="rd-tr">{label}</span>}
    </span>
  );
}

// ---------------------------------------------------------------- Bereich-Dashboard (Alex, 19 Dec)
// The side list navigates; the Bereich page shows the state at a glance: Braucht dich (answerable cards), Läuft (with
// its last step, Unter-Sessions under it), the projects as tiles, Zuletzt fertig (7 days). The same marks as the
// session tree: project app icons, status glyphs, runner badges. DESIGN.md "Bereich-Dashboard".
const WEEK = 7 * 86_400_000;
function BereichDash({ area, agent, sessions, mine, need, projects, kidsOf, lastOf, needOf, onSession, onProject, onMenu, onAdd, addForm }: { area: AreaLook; agent: string; sessions: Session[]; mine: Session[]; need: Session[]; projects: Project[]; kidsOf: (id: string) => Session[]; lastOf: (s: Session) => number; needOf: (s: Session) => NeedKind | undefined; onSession: (id: string) => void; onProject?: (id: string | null) => void; onMenu: (e: React.MouseEvent, s: Session) => void; onAdd?: () => void; addForm?: ReactNode }) {
  const now = Date.now();
  const [allDone, setAllDone] = useState(false);
  const pname = (id: string | null | undefined) => (id ? (projects.find((p) => p.id === id)?.name ?? id) : null);
  const pIcon = (id: string | null | undefined, size = 18) => (
    <span className={cx("st-pi", !id && "none")} style={id ? ({ "--p": projectColor(id), width: size, height: size } as React.CSSProperties) : { width: size, height: size }} aria-hidden>
      {id ? (pname(id) ?? "?").trim().charAt(0).toUpperCase() : "–"}
    </span>
  );
  const badge = (s: Session) => <span className={"st-run " + (isT3(s) ? "t3" : "hermes")}>{isT3(s) ? "T3" : "Hermes"}</span>;
  const running = mine.filter((s) => !need.includes(s) && (s.state === "running" || kidsOf(s.id).some((k) => k.state === "running"))).sort((a, b) => lastOf(b) - lastOf(a));
  const fertig = mine.filter((s) => !need.includes(s) && !running.includes(s) && (s.state === "replied" || s.state === "done" || s.state === "idle")).sort((a, b) => activeOf(b) - activeOf(a));
  const recent = fertig.filter((s) => now - activeOf(s) < WEEK);
  const older = fertig.length - recent.length;
  // Projects: open sessions, last activity, next step. Empty ones small and grey at the end.
  const tiles = projects
    .filter((p) => !p.closed)
    .map((p) => {
      const ss = mine.filter((s) => s.project === p.id);
      const open = ss.filter((s) => kindOf(s, kidsOf(s.id), now).k !== "off");
      const last = Math.max(0, ...ss.map(lastOf));
      const w = ss.find((s) => need.includes(s));
      const r = ss.find((s) => running.includes(s));
      const n = ss.filter((s) => kindOf(s, kidsOf(s.id), now).k === "neu").sort((a, b) => activeOf(b) - activeOf(a))[0];
      const next = w ? { k: "need" as const, t: `Wartet auf dich: ${w.title}`, s: w } : r ? { k: "run" as const, t: `Läuft: ${r.title}`, s: r } : n ? { k: "neu" as const, t: `Antwort lesen: ${n.title}`, s: n } : null;
      return { p, open: open.length, last, next };
    })
    .sort((a, b) => Number(!a.open) - Number(!b.open) || b.last - a.last);
  const full = tiles.filter((t) => t.open);
  const empty = tiles.filter((t) => !t.open);
  const closed = projects.filter((p) => p.closed).sort((a, b) => b.closed! - a.closed!);
  const kidRows = (s: Session) =>
    kidsOf(s.id)
      .filter((k) => !k.side || k.state === "running")
      .slice(0, 4)
      .map((k, i, all) => (
        <button key={k.id} type="button" className={cx("bd-kid", i === all.length - 1 && "last")} onClick={() => onSession(k.id)} onContextMenu={(e) => onMenu(e, k)}>
          <span className="st-line" aria-hidden />
          <Glyph kind={ownKind(k, now)} />
          {badge(k)}
          <span className="bd-t">{btwTitle(k).title}</span>
          <span className="bd-time">{since(activeOf(k))}</span>
        </button>
      ));
  return (
    <div className="bd-wrap">
      {need.length > 0 && (
        <section className="bd-sec" aria-label="Braucht dich">
          <h2 className="bd-h">Braucht dich</h2>
          <div className="bd-cards">
            {need.map((s) => (
              <div key={s.id} className="bd-card w">
                <NeedRow s={s} need={needOf(s)} agent={agent} project={pname(s.project)} onOpen={() => onSession(s.id)} onMenu={(e) => onMenu(e, s)} />
              </div>
            ))}
          </div>
        </section>
      )}
      {running.length > 0 && (
        <section className="bd-sec" aria-label="Läuft">
          <h2 className="bd-h">Läuft</h2>
          <div className="bd-list">
            {running.map((s) => (
              <div key={s.id} className="bd-item">
                <button type="button" className="bd-row" onClick={() => onSession(s.id)} onContextMenu={(e) => onMenu(e, s)}>
                  <Glyph kind={kindOf(s, kidsOf(s.id), now)} />
                  {s.project && pIcon(s.project, 16)}
                  <span className="bd-t strong">{s.title}</span>
                  <span className="bd-time">{since(activeOf(s))}</span>
                </button>
                {cleanPreview(s.preview) && <p className="bd-step">{cleanPreview(s.preview)}</p>}
                {kidRows(s)}
              </div>
            ))}
          </div>
        </section>
      )}
      {(tiles.length > 0 || closed.length > 0 || onAdd) && (
        <section className="bd-sec" aria-label="Projekte">
          <div className="bd-hrow">
            <h2 className="bd-h">Projekte</h2>
            {onAdd && <IconButton className="bd-add" icon="plus" size={13} label="Neues Projekt" onClick={onAdd} />}
          </div>
          {addForm}
          <div className="bd-tiles">
            {full.map(({ p, open, last, next }) => (
              <button key={p.id} type="button" className="bd-tile" onClick={() => onProject?.(p.id)} style={{ "--p": projectColor(p.id) } as React.CSSProperties}>
                <span className="bd-tile-h">
                  {pIcon(p.id, 22)}
                  <span className="bd-tile-n">{p.name}</span>
                </span>
                <span className="bd-tile-m">
                  {open} offen · {since(last)}
                </span>
                {next && (
                  <span className="bd-next">
                    <Glyph kind={next.k === "need" ? { k: "need", need: "wartet" } : { k: next.k }} />
                    <span>{next.t}</span>
                  </span>
                )}
              </button>
            ))}
          </div>
          {empty.length + closed.length > 0 && (
            <div className="bd-empties">
              {empty.map(({ p }) => (
                <button key={p.id} type="button" className="bd-chip" onClick={() => onProject?.(p.id)}>
                  {pIcon(p.id, 14)}
                  <span>{p.name}</span>
                </button>
              ))}
              {closed.map((p) => (
                <button key={p.id} type="button" className="bd-chip closed" onClick={() => onProject?.(p.id)} data-tip={`Abgeschlossen am ${dayOf(p.closed!)}`}>
                  <Icon name="check" size={12} />
                  <span>{p.name}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}
      {fertig.length > 0 && (
        <section className="bd-sec" aria-label="Zuletzt fertig">
          <h2 className="bd-h">Zuletzt fertig</h2>
          <div className="bd-list compact">
            {(allDone ? fertig : recent).slice(0, allDone ? 60 : 12).map((s) => (
              <button key={s.id} type="button" className="bd-row" onClick={() => onSession(s.id)} onContextMenu={(e) => onMenu(e, s)}>
                <Glyph kind={kindOf(s, kidsOf(s.id), now)} />
                {s.project ? pIcon(s.project, 16) : <span className="bd-noicon" aria-hidden />}
                <span className="bd-t">{s.title}</span>
                {kidsOf(s.id).length > 0 && <span className="bd-kids">+{kidsOf(s.id).length}</span>}
                <span className="bd-time">{since(activeOf(s))}</span>
              </button>
            ))}
          </div>
          {(older > 0 || recent.length > 12) && (
            <button type="button" className="bd-more" onClick={() => setAllDone(!allDone)} aria-expanded={allDone}>
              {allDone ? "Weniger" : `${fertig.length - Math.min(12, recent.length)} weitere fertig`}
            </button>
          )}
        </section>
      )}
    </div>
  );
}

// A session on the harness-neutral registry (lib/sessions.ts). A Hermes session opens live through the
// page's own gateway connection (lib/hermes.ts): the transcript streams, tool steps fold, questions and
// approvals are answered in place, text mid-turn steers. A T3 Code session streams its transcript from the
// MacBook (lib/t3.ts) in the same shape; its side column shows the work: machine, worktree, changes, PR.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { get, shell } from "../../lib/api.ts";
import { keptFiles, MAX_FILES, attach, fresh, INLINE_BYTES, readFile, upload } from "../../lib/attach.ts";
import { sizeLabel } from "../../lib/fileref.ts";
import { answer, askAndWait, mediaUrl, reloadChat, sendChat, stopChat, useChat, useCommands, type Attachment, type ChatMsg } from "../../lib/hermes.ts";
import { askSession, branchSession, closeSession, markRead, markSeen, reopenSession, sendToSession, sessionBy, sessionNow, stopSession, type Session } from "../../lib/sessions.ts";
import { chatActivity, isNew } from "../../lib/homeStatus.ts";
import { endInView, readHold, readStep, type ReadClock } from "../../lib/readState.ts";
import { forkSlice, sideTitle } from "../../lib/btw.ts";
import { addQuote, composerOf, quoteImages, refOf, type Quote, type RefQuote } from "../../lib/quotes.ts";
import { shownUrl } from "../../lib/answer.ts";
import { citeOf, imagesIn, PAGE_BLOCK, splitAttached } from "../../lib/pick.ts";
import { useContextMenu, type CtxItem } from "../ContextMenu.tsx";
import { info } from "../eingang/store.ts";
import { chatKeys } from "../../lib/chatKeys.ts";
import { ChatContent, ChatItem, ChatScroll, type ChatScrollApi } from "./chat/Scroller.tsx";
import type { AreaLook } from "../areas.ts";
import type { Item } from "../eingang/model.ts";
import { Button, CallMark, Composer, StatusLabel, StatusMark, Icon, IconButton, JeffAvatar, Logo, Swatch, cx, useLeaving, type JeffMode, type RowState, type SlashCommand } from "../ui.tsx";
import { Ask } from "./chat/Ask.tsx";
import { DocContext, JumpContext, MediaSrcContext, RunContext, ZoomImg, type DocRef, type Jump, type RunTarget } from "./chat/Rich.tsx";
import { ChatEpochContext, WidgetSendContext } from "./chat/Widget.tsx";
import { AgentTurn, SteerTag } from "./chat/Turn.tsx";
import { StatusPill } from "./chat/StatusPill.tsx";
import "./chat/chat.css";
import { harnessLabel, isT3, sessionMenu, sessionProjectItems } from "./Bereich.tsx";
import { AreaAsk, areaItems } from "./AreaAsk.tsx";
import { choicesIn, withoutChoices, type TextAsk } from "../../lib/choices.ts";
import { unqueueT3, answerKey, answersFor, answerSecretT3, approveT3, respondT3, useT3Session, useT3Work, type SecretVault, type T3Question, type T3Secret } from "../../lib/t3.ts";
import { useSessionAgents } from "../../lib/context.ts";
import { branchOf, limitOf, t3Pill, tasksOf, type PillInput } from "../../lib/statusPill.ts";
import { SessionSide, T3Side, teamOf, type SessionFile, type TeamRow } from "./Side.tsx";
import { SessionPane, termWhere, usePanes } from "./SessionPane.tsx";
import { UnterSessions, busyOf, kidsOf } from "./Nebenbereich.tsx";
import { SECTION_KEYS } from "../../lib/paneState.ts";
import { ServerBadge, WaitBadge, busyWorkersOf, serverWhat, serversOf, stopServer, stopWaiter, waitersOf } from "./ServerBadge.tsx";
import { useBarFit } from "../Bar.tsx";
import { HEAD_FIT } from "./headFit.ts";
import { ListButton } from "../Split.tsx";
import { dragProps, dropAs, dropRef, fileRefOf, heldRef, hostOfSrc, hovering, linkDrag, readRef, type DragRef } from "../../lib/drag.ts";
import { useProjects, useSessionArtifacts } from "../../lib/projects.ts";
import { ArtifactList } from "./Artifacts.tsx";
import { activeOf } from "../../lib/sessionOrder.ts";
import { parseReport } from "../../lib/reports.ts";

const WRITES = /^(write_file|create_file|patch|edit_file|str_replace|apply_patch|file_write|write)$/;
const READS = /^(read_file|file_read|view_file)$/;
const looksLikePath = (x?: string) => !!x && /^(~|\/|\.{0,2}\/)?[\w.@~-]+(\/[\w.@ -]+)+$/.test(x.trim());

/** Files this session touched: what Jeff wrote or read, what Alex attached, what Jeff delivered (MEDIA:). */
function filesOf(msgs: ChatMsg[], extra: string[]): SessionFile[] {
  const out = new Map<string, SessionFile>();
  const add = (path: string, how: SessionFile["how"]) => {
    const p = path.trim().replace(/^["'`]|["'`]$/g, "");
    if (!p || out.has(p + how)) return;
    out.delete(p + how);
    out.set(p + how, { path: p, name: p.split("/").pop() || p, how });
  };
  for (const m of msgs) {
    if (m.role === "user") m.files?.forEach((f) => add(f.path ?? f.name, "angehängt"));
    for (const x of m.parts ?? []) {
      if (x.t === "tool" && looksLikePath(x.ctx)) {
        if (WRITES.test(x.name)) add(x.ctx!, "geschrieben");
        else if (READS.test(x.name)) add(x.ctx!, "gelesen");
      }
      if (x.t === "text") for (const mm of x.text.matchAll(/^\s*MEDIA:\s*(\S+)/gm)) add(mm[1], "erstellt");
    }
  }
  extra.forEach((f) => add(f, "geschrieben"));
  // Written and made first, then what was attached, then what was only read; newest first within each.
  const rank = { erstellt: 0, geschrieben: 0, angehängt: 1, gelesen: 2 } as const;
  return [...out.values()].reverse().sort((a, b) => rank[a.how] - rank[b.how]);
}


function State({ s, compact }: { s: Session; compact?: boolean }) {
  // The same icon + word as the session lists (StatusLabel), so a row and its open session agree; narrow: the mark only.
  const approval = s.state === "waiting" && (s.preview ?? "").startsWith("Freigabe:");
  return compact ? <StatusMark state={s.state} approval={approval} /> : <StatusLabel state={s.state} approval={approval} />;
}

// Unsent text survives a reload (a new build reloads open windows) and switching sessions.
const draftKey = (id: string) => `jeff-draft:${id}`;
const loadDraft = (id: string) => {
  try {
    return localStorage.getItem(draftKey(id)) ?? "";
  } catch {
    return "";
  }
};
const saveDraft = (id: string, v: string) => {
  try {
    if (v) localStorage.setItem(draftKey(id), v);
    else localStorage.removeItem(draftKey(id));
  } catch {
    /* storage blocked: drafts are a convenience */
  }
};

/** A changed branch Alex has put away stays away until it changes again (this device). */
const branchKey = (id: string) => `jeff-branch-seen:${id}`;
const loadSeenBranch = (id: string) => {
  try {
    return localStorage.getItem(branchKey(id));
  } catch {
    return null;
  }
};
const saveSeenBranch = (id: string, b: string) => {
  try {
    localStorage.setItem(branchKey(id), b);
  } catch {
    /* storage blocked: it only comes back after a reload */
  }
};


/** The session composer's commands (DESIGN.md "Nebenfrage (/btw) und Abzweigen (/branch)"). */
const SLASH: SlashCommand[] = [
  { name: "btw", desc: "Nebenfrage: eigene Session daneben, kennt diesen Verlauf, schreibt nicht hinein" },
  { name: "branch", desc: "Abzweigen: ganze Session kopieren und dort dauerhaft weiterarbeiten" },
];
const SLASH_RE = /^\/(btw|branch)(?=\s|$)\s*([\s\S]*)$/;

/** A side question shown in its pane: no header or side column of its own (the pane has them), the chat from
 *  its question on, and under each finished answer "In Hauptsession übernehmen" and "Verwerfen". Links and
 *  files open in the parent's panes. */
export type BtwMode = { hint: string; onTake: (text: string) => void; onDrop: () => void; openUrl: (url: string) => void; openDoc: (d: DocRef) => void };

/** From the side question's own first message on (before it: the history copied from the parent). */
/** Never anything of the parent: until its first turn is stored (it was opened while that turn ran), only the
 *  question shows, and the chat is read again once the turn ends (lib/btw.ts forkSlice). */
function fromFork(msgs: ChatMsg[], q: string | undefined): { msgs: ChatMsg[]; pending: boolean } {
  const cut = forkSlice(msgs, q);
  return cut ? { msgs: cut, pending: false } : { msgs: q?.trim() ? [{ role: "user", text: q.trim() }] : [], pending: true };
}

/** Jeff's whole answer ending at message n (the run of his messages since Alex's last one). */
function answerRun(msgs: ChatMsg[], n: number) {
  let i = n;
  while (i > 0 && msgs[i - 1].role === "assistant") i--;
  return msgs.slice(i, n + 1).map((m) => m.text.trim()).filter(Boolean).join("\n\n");
}

/** A session, file or link Alex dragged into a sent message: its kind and name; a session and a link open on click. */
function SentRef({ r, onOpen }: { r: RefQuote; onOpen?: (id: string) => void }) {
  const at = r.value.replace(/^\w+: /, "");
  const s = r.kind === "Session" ? (sessionNow(at) ?? sessionBy(at)) : null;
  const icon = <Icon name={r.kind === "Session" ? "talk" : r.kind === "Datei" ? "doc" : "link"} size={12} />;
  if (s && onOpen) return <button type="button" className="rd-upref" onClick={() => onOpen(s.id)} title="Session öffnen">{icon}<span>{r.title}</span></button>;
  if (r.kind === "Link") return <a className="rd-upref" href={at} target="_blank" rel="noreferrer" title={shownUrl(at)}>{icon}<span>{r.title}</span></a>;
  return <span className="rd-upref" title={r.kind === "Datei" ? at : undefined}>{icon}<span>{r.title}</span></span>;
}

/** Alex's message: quotes he sent with it (lib/quotes.ts, "> text" + "> — source") as quote blocks. A pick from
 *  the browser pane (lib/pick.ts) shows its picture and label; its page data (for the agent) is not shown, nor the
 *  T3 attachment lines of its picture. `pics`: picture name → src where the message's attachments are known
 *  (Hermes: the trailing pictures); `fileSrc`: how a path on the session's machine shows (T3). */
function UserText({ text, pics, fileSrc, onOpen }: { text: string; pics?: Map<string, string>; fileSrc?: (path: string) => string; onOpen?: (id: string) => void }) {
  const blocks = text.split(/\n{2,}/);
  if (!blocks.some((b) => b.startsWith("> "))) return <>{text}</>;
  const names = imagesIn(text);
  const src = new Map(pics);
  const shown = blocks.flatMap((b) => {
    if (PAGE_BLOCK.test(b)) return [];
    if (!names.length || !b.startsWith("Angehängt (auf diesem Mac")) return [b];
    const { paths, rest } = splitAttached(b, names);
    if (fileSrc) for (const [n, p] of paths) src.set(n, fileSrc(p));
    return rest ? [rest] : [];
  });
  return (
    <>
      {shown.map((b, k) => {
        const lines = b.split("\n");
        if (!lines.every((l) => l.startsWith(">"))) return <p key={k} className="rd-up-p">{b}</p>;
        const body = lines.map((l) => l.replace(/^>\s?/, ""));
        const ref = refOf(body);
        if (ref) return <SentRef key={k} r={ref} onOpen={onOpen} />;
        const cite = /^— /.test(body[body.length - 1]) ? citeOf(body.pop()!.slice(2)) : null;
        const pick = /^\[(Element|Bereich)\] /.test(body[0] ?? "");
        const img = cite?.image ? src.get(cite.image) : undefined;
        return (
          <blockquote key={k} className={"rd-upq" + (pick ? " pick" : "")}>
            {img && <ZoomImg src={img} className="rd-upq-img" />}
            {pick ? <span className="rd-upq-l">{body.join(" ").replace(/^\[(Element|Bereich)\] /, "")}</span> : body.join("\n")}
            {cite && <cite>{cite.source}</cite>}
          </blockquote>
        );
      })}
    </>
  );
}

/** One of Alex's messages (pictures, files, text, steer state); memoized, it renders again only when it changes. */
const UserLine = memo(function UserLine({ id, m, hermes, t3, title, mediaSrc, onOpen }: { id: string; m: ChatMsg; hermes: boolean; t3: boolean; title: string; mediaSrc: (src: string, download?: boolean) => string; onOpen?: (id: string) => void }) {
  // What the app sent on its own (a child's report, a note, a failed queued start): one short line with the
  // session's name and a click there (lib/reports.ts), not the raw block.
  const rep = m.text ? parseReport(m.text) : null;
  if (rep)
    return (
      <ChatItem messageId={id} className={"rd-rep" + (rep.kind === "queue" ? " bad" : "")}>
        <Icon name={rep.kind === "queue" ? "alert" : "reply"} size={12} />
        {rep.id && onOpen ? (
          <button type="button" className="rd-rep-n" onClick={() => onOpen(rep.id!)} data-tip="Session öffnen">
            {rep.title}
          </button>
        ) : (
          <span className="rd-rep-n">{rep.title}</span>
        )}
        <span className="rd-rep-w">{rep.what}</span>
      </ChatItem>
    );
  // Pictures of picks (Hermes): the last ones of the message's pictures, in the order of its quotes; they show
  // in their quotes, not again above the message.
  const picNames = hermes ? imagesIn(m.text) : [];
  const own = picNames.length && (m.images?.length ?? 0) >= picNames.length ? m.images!.slice(-picNames.length) : [];
  const pics = new Map(own.map((src, k) => [picNames[k], src] as const));
  const images = own.length ? m.images!.slice(0, -own.length) : m.images;
  return (
    <ChatItem messageId={id} className="rd-col" style={{ gap: "var(--gap-dense)", alignItems: "flex-end" }}>
      {(images?.length || m.files?.length) ? (
        <div className="rd-uatt">
          {images?.map((src, k) => <ZoomImg key={k} src={src} className="rd-uimg" />)}
          {m.files?.map((f, k) =>
            f.url ? (
              <a key={"f" + k} className="rd-fchip" href={f.url} target="_blank" rel="noreferrer" {...(f.path ? dragProps(fileRefOf(f.path, hostOfSrc(f.url), f.url, f.name)) : {})} title={`${f.name} öffnen`}>
                <Icon name="files" size={13} />
                <span className="rd-fname">{f.name}</span>
                {f.size ? <span className="rd-fsize">{sizeLabel(f.size)}</span> : null}
              </a>
            ) : (
              <span key={"f" + k} className="rd-fchip">
                <Icon name="files" size={13} />
                <span className="rd-fname">{f.name}</span>
                {f.size ? <span className="rd-fsize">{sizeLabel(f.size)}</span> : null}
              </span>
            ),
          )}
        </div>
      ) : null}
      {m.text && <div className="rd-up" data-quote={`Du · ${title}`}><UserText text={m.text} pics={pics} fileSrc={t3 ? (p: string) => mediaSrc(p) : undefined} onOpen={onOpen} /></div>}
      {m.steer && <SteerTag state={m.steer} />}
    </ChatItem>
  );
});

/** The way back sits left in the header, always (DESIGN.md, "Navigation"). `onClose`: the session sits in a
 *  thread pane (beside its Bereich, in Buzz), so going back closes it and shows `backTo` (default: its Bereich).
 *  Without `onClose` (the session alone on the stage) it goes to its Bereich, else to the Eingang (`onOrigin`). */
export function SessionView({ id, known, all, areas, menuAreas, agent, origin, onArea, onOrigin, onClose, backTo, onBuzz, onJump, onSession, onProject, btw, coord }: { /** the head's project: to its coordinator, without one to its page */ onProject?: (area: string, project: string) => void; id: string; known?: Session; all?: Session[]; areas: AreaLook[]; menuAreas?: AreaLook[]; agent: string; origin?: Item; onArea: (id: string) => void; onOrigin: () => void; onClose?: () => void; backTo?: { name: string; color?: string; logo?: string | null; logoFull?: boolean }; onBuzz?: (s: Session) => void; onJump?: (j: Jump) => void; onSession?: (id: string) => void; btw?: BtwMode; /** A project's coordinator (Coordinator.tsx): the project's head instead of the session's, its own composer line. */ coord?: { head: (note: ReactNode) => ReactNode; placeholder: string } }) {
  const ctx = useContextMenu();
  const s = known ?? null;
  const hermes = s?.harness === "hermes";
  const t3 = isT3(s);
  const hermesChat = useChat(hermes ? s!.native : null, s?.profile);
  // Hermes' slash commands of this session's profile (T3 offers none of its own).
  const commands = useCommands(hermes ? (s?.profile ?? "default") : null);
  const t3s = useT3Session(t3 ? id : null);
  const chat = hermes ? hermesChat : (t3s?.chat ?? null);
  const t3Busy = t3 && (s?.state === "running" || t3s?.chat.state === "running");
  const t3Work = useT3Work(t3 ? id : null, !!t3Busy, t3s?.items.filter((x) => x.kind === "tool" && x.status !== "running").length);
  // The Nebenbereich beside the chat (SessionPane.tsx): Unter-Sessions, Browser, Terminal. It opens only when asked;
  // the terminal opens on the session's machine in its folder.
  const panes = usePanes(id);
  const kids = useMemo(() => (btw ? [] : kidsOf(id, all ?? [])), [btw, id, all]);
  const kidsBusy = busyOf(kids);
  // Its own artifacts (Alex, 29 Dec): asked when it opens and again when a turn has ended, not on every step of one.
  const artStamp = useRef(0);
  if (s && s.state !== "running") artStamp.current = activeOf(s);
  const arts = useSessionArtifacts(btw ? null : id, artStamp.current);
  // A link clicked while the Browser is not in front waits there (Alex, 21 Dec: nothing opens by itself); this hint
  // says where, and opens it on a click.
  const [linkHint, setLinkHint] = useState(false);
  useEffect(() => {
    if (!linkHint) return;
    const t = window.setTimeout(() => setLinkHint(false), 6000);
    return () => window.clearTimeout(t);
  }, [linkHint]);
  useEffect(() => void (panes.pane.show === "browser" && setLinkHint(false)), [panes.pane.show]);
  // Open and in sight: a new answer is no longer "neu" on Jeff's main view (lib/homeStatus.ts).
  const unseen = !!s && isNew(s);
  useEffect(() => {
    // Marked unread while open: "neu" stays until Alex leaves and comes back (lib/readState.ts).
    if (!unseen || readHold.blocked(id)) return;
    const go = () => document.visibilityState === "visible" && void markSeen(id).catch(() => {});
    go();
    document.addEventListener("visibilitychange", go);
    return () => document.removeEventListener("visibilitychange", go);
  }, [id, unseen, s?.stateAt]);
  const hasShell = !!shell();
  // A side question opens links and files in its parent's panes (it has none of its own).
  const linkTo = (u: string) => (panes.pane.show === "browser" ? panes.openUrl(u) : (panes.keepUrl(u), setLinkHint(true)));
  const openUrl = btw?.openUrl ?? linkTo;
  const openDoc = btw?.openDoc ?? panes.openDoc;
  // Play on shell blocks runs in this session's terminal (not in a side question: it has no terminal).
  const runTarget = useMemo<RunTarget | null>(() => (btw ? null : { run: panes.runInTerminal, where: () => termWhere(id) }), [btw, panes.runInTerminal, id]);
  const jumpHere = (j: Jump) => (j.to === "url" && hasShell ? openUrl(j.url) : onJump?.(j));
  const onLinkClick = (e: React.MouseEvent) => {
    if (!hasShell || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const a = (e.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a || a.hasAttribute("download")) return;
    let u: URL;
    try {
      u = new URL(a.href, location.href);
    } catch {
      return;
    }
    if (!/^https?:$/.test(u.protocol) || u.origin === location.origin) return;
    e.preventDefault();
    openUrl(u.href);
  };
  // The side column (team or work, earlier sessions, the session's actions) shows wherever there is room,
  // and gives way while a browser or terminal is open beside the chat.
  const side = !panes.pane.show && !btw;
  const paneActions = [
    { label: "Unter-Sessions", icon: "branch" as const, kbd: SECTION_KEYS.unter, run: () => panes.open("unter") },
    ...(hasShell ? [{ label: "Browser", icon: "web" as const, kbd: SECTION_KEYS.browser, run: () => panes.open("browser") }] : []),
    { label: "Terminal", icon: "term" as const, kbd: SECTION_KEYS.terminal, run: () => panes.open("terminal") },
    { sep: true as const },
  ];
  const projects = useProjects(s?.area ?? "");
  const actions = s ? [...paneActions, ...sessionMenu(s, { areas: menuAreas ?? areas, onOpen: () => {}, onBuzz: onBuzz && (() => onBuzz(s)) }).filter((x) => !("label" in x && /^(Öffnen|Erledigt|Wieder öffnen)$/.test(x.label)))] : [];
  const liveAgents = chat?.agents ?? [];
  const stored = useSessionAgents(hermes ? id : null, liveAgents.map((a) => a.status).join() + (chat?.state === "running" ? "r" : ""));
  // Subagents, then the batch workers Hermes started for this session (tracked processes). Servers it left
  // running are not team work: they show as badges (ServerBadge.tsx).
  const servers = serversOf(s);
  // Watchers (they only wait for something, workers.ts classify): a quiet badge like a server's, never "läuft".
  const waiters = waitersOf(s);
  const team = [...teamOf(stored, liveAgents), ...busyWorkersOf(s).map((w) => ({ id: w.id, goal: w.label, state: "running" as const, depth: 1, proc: w.id, since: w.startedAt || undefined }))];
  const [peek, setPeek] = useState<TeamRow | null>(null);
  useEffect(() => setPeek(null), [id]);
  const peekChat = useChat(peek?.child ?? null, s?.profile);
  const area = areas.find((a) => a.id === s?.area);
  const back = onClose
    ? { name: backTo?.name ?? area?.name ?? "Zurück", color: backTo ? backTo.color : area?.color, logo: backTo ? backTo.logo : area?.logo, logoFull: backTo ? backTo.logoFull : area?.logoFull, run: onClose }
    : area
      ? { name: area.name, color: area.color, logo: area.logo, logoFull: area.logoFull, run: () => onArea(area.id) }
      : { name: "Eingang", color: undefined, logo: undefined, logoFull: undefined, run: onOrigin };
  const [text, setTextState] = useState(() => loadDraft(id));
  const setText = (v: string) => (setTextState(v), saveDraft(id, v));
  const [atts, setAtts] = useState<Attachment[]>(() => keptFiles.get(id) ?? []);
  useEffect(() => void (atts.length ? keptFiles.set(id, atts) : keptFiles.delete(id)), [id, atts]);
  const [err, setErr] = useState("");
  const scroller = useRef<ChatScrollApi | null>(null);
  const file = useRef<HTMLInputElement>(null);
  // Jump-to-latest: shows once the reader is well above the newest message.
  const [away, setAway] = useState(false);
  const jump = useLeaving(away || null);
  useEffect(() => setAway(false), [id]);
  // A title cut short shows in full as the tooltip (only then: a whole title needs none).
  const titleEl = useRef<HTMLSpanElement>(null);
  const [titleCut, setTitleCut] = useState(false);
  useLayoutEffect(() => {
    const el = titleEl.current;
    if (!el) return;
    const check = () => setTitleCut(el.scrollWidth > el.clientWidth + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [s?.title, !!btw]);
  // The head is narrow beside a pane, and also whenever its column is (navbar at 1100, a wide side list): below 560px
  // the full "Fertig" and "Server läuft · 4480" no longer fit beside a readable title (UX-Rundgang 21 Dec: 531>440).
  const headEl = useRef<HTMLDivElement>(null);
  const [headTight, setHeadTight] = useState(false);
  useLayoutEffect(() => {
    const el = headEl.current;
    if (!el) return;
    const check = () => setHeadTight(el.clientWidth > 0 && el.clientWidth < 560);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!btw]);
  const narrow = !!panes.pane.show || headTight;
  // What still does not fit folds by measuring (headFit.ts); the last step is this one menu for the project, servers,
  // watchers and the waiting link. "···" stays its own button, locked while the session runs.
  useBarFit(headEl, !btw && !coord, HEAD_FIT);
  const more = useContextMenu();
  // Beside the open area messages, status row and composer stand centred in their column (Alex, 28 Dec; views.css). When
  // it opens or closes, the column starts at the width it was last painted with and glides to its new one (views.css has
  // the 220ms): opening, its min-width comes down and the area, at its own size all the while, comes in from the right;
  // closing, its max-width goes up. Only limits, so a list that folds or unfolds meanwhile still decides where it ends.
  const beside = !!panes.pane.show && !panes.pane.full;
  const lastW = useRef({ w: 0, beside });
  useLayoutEffect(() => {
    const c = col.current;
    if (!c || btw) return;
    const ro = new ResizeObserver(() => (lastW.current.w = c.offsetWidth));
    ro.observe(c);
    return () => ro.disconnect();
  }, [btw, id]);
  useLayoutEffect(() => {
    const c = col.current;
    const { w, beside: was } = lastW.current;
    lastW.current.beside = beside;
    const outer = c?.closest<HTMLElement>(".rd-ses-col");
    if (!c || !outer || btw || was === beside || !w || panes.pane.full) return;
    const pane = outer.parentElement!.querySelector(":scope > .rd-pane:not([hidden])");
    // over the chat (a narrow window) nothing beside it moves
    if (beside && (!pane || getComputedStyle(pane).position === "absolute")) return;
    const [el, prop] = beside ? ([outer, "min-width"] as const) : ([c, "max-width"] as const);
    const to = el.offsetWidth;
    const from = to + w - c.offsetWidth;
    if (beside ? from <= to : from >= to) return;
    el.style.transition = "none";
    el.style.setProperty(prop, `${from}px`);
    void el.offsetWidth;
    el.style.transition = "";
    el.style.setProperty(prop, `${to}px`);
    const done = () => void el.style.removeProperty(prop);
    const t = window.setTimeout(done, 260);
    return () => (window.clearTimeout(t), done());
  }, [beside, btw]);
  // While text is scrolled under the header (scrollTop > 0) the chat fades out under it (views.css), none at the top;
  // a side question's chat under its title just the same.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => setScrolled(false), [id]);
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollTop > 0 !== scrolled) setScrolled(el.scrollTop > 0);
    const far = el.scrollHeight - el.scrollTop - el.clientHeight > 240;
    if (far !== away) setAway(far);
  };
  const [uploading, setUploading] = useState<string[]>([]);
  const addFiles = (files: File[]) => {
    // The same file can arrive twice (picker and drop, or a double event): once is enough.
    const add = fresh(files, atts);
    setErr("");
    for (const f of add) {
      // T3 takes files by path on its Mac: always uploaded (mini1 passes them on), never inline.
      const inline = !t3 && /^image\//.test(f.type) && f.size <= INLINE_BYTES;
      if (!inline) setUploading((u) => [...u, f.name]);
      (t3 ? upload(f, f.name).then((a) => ({ ...a, image: /^image\//.test(f.type) })) : attach(f))
        .then((a) => setAtts((x) => [...x, a].slice(0, MAX_FILES)))
        .catch((e: Error) => setErr(e.message))
        .finally(() => !inline && setUploading((u) => u.filter((n) => n !== f.name)));
    }
  };
  // In a T3 session, "PR #1928" in the text links to its PR when Jeff knows it.
  const pr = t3 ? t3Work.work?.pr : null;
  const prLink = (t: string) => (pr ? t.replace(new RegExp(`(?<!\\[)\\bPR #${pr.number}\\b`, "g"), `[PR #${pr.number}](${pr.url})`) : t);
  const ownMsgs: ChatMsg[] = useMemo(
    () => {
      const all = btw ? fromFork(chat?.msgs ?? [], s?.forkQuestion).msgs : (chat?.msgs ?? []);
      return pr ? all.map((m) => (m.role !== "assistant" ? m : { ...m, text: prLink(m.text), parts: m.parts?.map((x) => (x.t === "text" ? { ...x, text: prLink(x.text) } : x)) })) : all;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chat?.msgs, pr?.number, pr?.url, !!btw, s?.forkQuestion],
  );
  // Local paths in answers: a T3 session's from its machine, a Hermes session's through /api/media with the
  // session, so a file outside Hermes' cache that Jeff names in this session's answer is served too.
  // Things dragged onto the session (lib/drag.ts): anywhere over the column; the hint shows at the composer. A drop
  // only fills the draft, it never sends.
  const host = t3 ? "mac" : "mini";
  const [drop, setDrop] = useState<string | null>(null);
  const canDrop = !peek && (hermes || t3);
  const dropWords = (types: readonly string[]) => {
    const what = canDrop ? hovering(types) : null;
    const r = heldRef();
    if (!what || (r?.k === "session" && r.id === id)) return null;
    return what === "files" || (r && dropAs(r, host) === "attach") ? "Als Datei anhängen" : "Als Verweis einfügen";
  };
  const onDragOver = (e: React.DragEvent) => {
    const w = dropWords(e.dataTransfer.types);
    if (!w) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDrop(w);
  };
  const onDrop = (e: React.DragEvent) => {
    setDrop(null);
    const d = e.dataTransfer;
    if (e.defaultPrevented || !dropWords(d.types)) return;
    e.preventDefault();
    if (hovering(d.types) === "files") return void (d.files.length && addFiles(Array.from(d.files)));
    const r = readRef(d, location.origin);
    if (!r) return setErr("Das lässt sich nicht einfügen.");
    if (dropAs(r, host) === "attach") return attachRef(r);
    dropRef(r, host, col.current?.querySelector<HTMLElement>(".rd-scomp[data-cid]")?.dataset.cid ?? "");
  };
  /** A file the agent's machine does not have: its content goes along like any attached file. */
  const attachRef = (r: DragRef) => {
    if (r.k !== "file") return;
    const gone = () => setErr(`${r.name} ist nicht erreichbar.`);
    if (!r.src) return gone();
    setErr("");
    setUploading((u) => [...u, r.name]);
    fetch(r.src)
      .then((x) => (x.ok ? x.blob() : Promise.reject(new Error())))
      .then((b) => addFiles([new File([b], r.name, { type: b.type })]), gone)
      .finally(() => setUploading((u) => u.filter((n) => n !== r.name)));
  };
  const mediaSrc = useMemo(
    () => (t3 ? (src: string, download?: boolean) => `/api/sessions/${encodeURIComponent(id)}/file?path=${encodeURIComponent(src)}${download ? "&download=1" : ""}` : (src: string, download?: boolean) => mediaUrl(src, download, id)),
    [t3, id],
  );
  // A subagent's first turn is its brief (CONTEXT/TASK); the goal already heads the view.
  const msgs: ChatMsg[] = peek ? (peekChat?.msgs ?? []).filter((m, i) => !(i === 0 && m.role === "user")) : ownMsgs;
  // A side question opened while its first turn ran: its chat is read again when the turn ends.
  const forkPending = !!btw && fromFork(chat?.msgs ?? [], s?.forkQuestion).pending;
  useEffect(() => {
    if (forkPending && hermes && s && s.state !== "running") reloadChat(s.native);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forkPending, hermes, s?.native, s?.state, s?.stateAt]);
  const live = chat ? chat.state : null;
  const waiting = live === "needs-you" || s?.state === "waiting";
  // Only the agent's turn and batch workers count; a server or a watcher left running never does (homeStatus.ts).
  // "Denkt nach", the pill's work and the composer's stop belong to a real turn of the agent (`agentTurn`); batch
  // workers that hold the session after it answered show as "Arbeitet im Hintergrund" (`background`).
  const { turn: agentTurn, background } = chatActivity(s, live, !!t3Busy);
  const running = agentTurn || background.length > 0;
  const replied = !waiting && !running && s?.state === "replied";
  const mode: JeffMode = waiting || replied ? "need" : running ? "work" : s?.state === "done" ? "done" : "idle";
  // The header's one state: the status it shows and whether Erledigt or Wieder öffnen is offered both come from it,
  // so "Läuft" never sits beside Erledigt (a stale stored "running" no longer leaks through when the live chat
  // says otherwise).
  const phase: RowState = waiting ? "waiting" : running ? "running" : replied ? "replied" : s?.state === "done" ? "done" : s?.state === "failed" ? "failed" : "idle";
  const run = (p: Promise<unknown>) => p.then(() => setErr("")).catch((e: Error) => setErr(e.message));
  const openClarify = chat?.questions.find((q) => q.kind === "clarify" && !q.choices?.length);
  // One menu: Jeff's own /btw and /branch (Hermes and T3, not inside a side question), then Hermes' commands.
  // None while a question waits for a typed answer.
  const menuRows = [...(!btw && (hermes || t3) ? SLASH : []), ...(commands ?? [])];
  const menu = openClarify || !menuRows.length ? null : menuRows;

  // /btw and /branch (the slash menu): a side question in the pane beside, or a full copy opened here.
  const [btwStart, setBtwStart] = useState<{ q: string; err?: string } | null>(null);
  const startBtw = (q: string) => {
    if (!s) return;
    panes.openBtw("");
    if (!q.trim()) return setBtwStart(null);
    setBtwStart({ q });
    branchSession(s.id, { side: true, prompt: q })
      .then((x) => (setBtwStart(null), panes.openBtw(x.id)))
      .catch((e: Error) => setBtwStart({ q, err: e.message }));
  };
  const slashCmd = (v: string) => {
    const m = !btw && s ? v.match(SLASH_RE) : null;
    if (!m) return false;
    setText("");
    if (m[1] === "btw") startBtw(m[2]);
    else run(branchSession(s!.id, { side: false, ...(m[2].trim() ? { prompt: m[2].trim() } : {}) }).then((x) => onSession?.(x.id)));
    return true;
  };
  // "In Hauptsession übernehmen": the answer as a quote in this composer (Alex adds words and sends himself).
  const col = useRef<HTMLDivElement>(null);
  const takeBtw = (text: string, title: string) => {
    const cid = col.current?.querySelector<HTMLElement>(".rd-scomp[data-cid]")?.dataset.cid ?? "";
    addQuote(text, `Aus Nebenfrage „${title}“`, cid, "", true);
    panes.close("session");
    requestAnimationFrame(() => composerOf(cid)?.focus());
  };

  // `qs`: the quotes in `v`. Pictures of element and area quotes (browser pane) go along as real attachments:
  // inline to Hermes, uploaded like any file for T3 (its Mac gets them by path).
  const send = (v: string, qs: Quote[] = []) => {
    if (!s) return;
    if (slashCmd(v)) return;
    scroller.current?.toEnd();
    const pics = hermes || t3 ? quoteImages(qs) : [];
    const files = atts;
    setText("");
    setAtts([]);
    if (!pics.length) return run(deliver(v, files));
    run(Promise.all(pics.map((f) => (t3 ? upload(f, f.name).then((a) => ({ ...a, image: true })) : readFile(f)))).then((extra) => deliver(v, [...files, ...extra])));
  };
  const deliver = (v: string, files: Attachment[]): Promise<unknown> => {
    if (!s) return Promise.resolve();
    if (hermes && openClarify && !files.length) return answer(s.native, openClarify, v);
    if (hermes) return sendChat(s.native, v, files).then((back) => typeof back === "string" && setText(back));
    const q = t3s?.question;
    if (q && !files.length && (q.prompts?.length ?? q.questions.length) === 1) return respondT3(id, q.request, { [answerKey(q.prompts?.[0], q.questions[0])]: v });
    return sendToSession(id, v, files.filter((f) => f.path).map((f) => ({ name: f.name, path: f.path!, size: f.size })));
  };
  const stop = () => (hermes && s ? run(stopChat(s.native)) : run(stopSession(id)));
  // A widget's button (chat/Widget.tsx, after Alex's click): its text as a turn in exactly this session. Not while
  // a subagent is peeked at; the composer's draft stays as it is.
  const widgetSend = useMemo(
    () => (!s || peek || !(hermes || t3) ? null : (v: string) => (hermes ? sendChat(s.native, v, []) : sendToSession(id, v, [])).catch((e: Error) => (setErr(e.message), Promise.reject(e)))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s?.native, id, hermes, t3, !!peek],
  );

  // The newest run of Jeff's messages gets the live avatar, older ones a still one.
  const lastJ = msgs.map((m) => m.role).lastIndexOf("assistant");
  const who = peek ? "Subagent" : t3 ? "T3 Code" : agent;
  // Jeff's (or T3's) last answer ends with a question and options: those become a choice card.
  const lastMsg = msgs[msgs.length - 1];
  const lastAsk = useMemo(() => (lastMsg?.role === "assistant" && !peek && !running && !waiting && !t3s?.question ? choicesIn(lastMsg.text) : null), [lastMsg, peek, running, waiting, t3s?.question]);
  // The message list is built only when the chat changes, not on every keystroke in the composer; old turns and
  // Alex's messages are memoized, so a streamed delta renders the running turn and not the whole transcript.
  // Gelesen (lib/readState.ts, Alex 22 Dec): window in front and focused, the end of the newest answer in view,
  // 2 s without a break: the server keeps it as read and the Eingang card goes once Alex leaves the session.
  useEffect(() => {
    readHold.open(id);
    return () => readHold.close(id);
  }, [id]);
  useEffect(() => void (s && readHold.know(id, s.readStateAt)), [id, !!s]);
  const readAt = s?.stateAt;
  const readKey =
    s && readAt != null && s.state === "replied" && !s.ask?.options?.length && s.readStateAt !== readAt && !peek && !btw && !running && !waiting && lastMsg?.role === "assistant"
      ? `${readAt}|${lastJ}|${lastMsg.text.length}`
      : null;
  useEffect(() => {
    if (!readKey || readAt == null) return;
    let c: ReadClock = { key: null, since: null, done: null };
    const look = () => {
      const box = col.current?.querySelector<HTMLElement>(".rd-scr");
      const end = box?.querySelector<HTMLElement>(`[data-message-id="${chatKeys(msgs)[lastJ]}"]`);
      const ok = document.visibilityState === "visible" && document.hasFocus() && !!box && !!end && !readHold.blocked(id) && endInView(end.getBoundingClientRect(), box.getBoundingClientRect());
      const r = readStep(c, { key: readKey, ok, now: Date.now() });
      c = r.c;
      if (r.fire) void markRead(id, readAt).catch(() => {});
    };
    look();
    const t = window.setInterval(look, 250);
    return () => window.clearInterval(t);
  }, [readKey, readAt, id, lastJ]);
  const sendNow = useRef(send);
  sendNow.current = send;
  const pick = useCallback((v: string) => sendNow.current(v), []);
  const title = s?.title ?? "Session";
  const turnLive = peek ? peekChat?.state === "running" : agentTurn;
  // Widgets read their file again when a turn has ended (Hermes may have written it anew), not on every delta.
  const epochRef = useRef(0);
  if (!turnLive) epochRef.current = msgs.length;
  const widgetEpoch = epochRef.current;
  // The status pill above the composer (lib/statusPill.ts): everything this session does or waits for, once. While a
  // subagent is peeked at it tells only what that one does.
  const pillStatus = (peek ? peekChat?.status : chat?.status) ?? null;
  const pillStart = (peek ? peekChat?.startedAt : chat?.startedAt) ?? null;
  const [branchSeen, setBranchSeen] = useState(() => loadSeenBranch(id));
  const branch = t3 ? branchOf(t3s?.summary, t3Work.work) : null;
  const failure = t3 ? (t3s?.summary?.state === "failed" && !t3s.summary.fallback ? t3s.summary.failure : null) : hermes ? { error: chat?.error ?? (s?.state === "failed" ? s.preview : undefined), at: chat?.error ? undefined : s?.stateAt } : null;
  const limit = running ? null : limitOf(failure);
  const t3Turn = t3s ? t3Pill(t3s.items, t3s.queued, agentTurn) : null;
  // A long turn's own message is no longer among the loaded items: it runs since the session changed to "läuft".
  if (s && t3Turn && agentTurn && t3Turn.since == null && s.state === "running") t3Turn.since = s.stateAt ?? null;
  const pill: PillInput = peek
    ? { turn: !!turnLive, status: pillStatus, since: pillStart }
    : {
        turn: agentTurn,
        ...(t3Turn ?? { status: pillStatus, since: pillStart }),
        tasks: [...tasksOf(kids), ...(t3Turn?.tasks ?? liveAgents.filter((a) => a.status === "running").map((a) => ({ key: a.id, title: a.goal || "Subagent", since: null })))],
        background,
        limit,
        branch: branch && branchSeen !== branch.to ? branch : null,
      };
  const keys = useMemo(() => chatKeys(msgs), [msgs]);
  const lines = useMemo(
    () =>
      msgs.map((m, n) => {
        if (m.role === "note" && m.cmd)
          return (
            <ChatItem key={keys[n]} messageId={keys[n]} className={"rd-cmdnote" + (m.bad ? " bad" : "") + (m.pending ? " pending" : "")} role="status">
              <span className="rd-cmdnote-c">{m.cmd}</span>
              <span className="rd-cmdnote-t">{m.pending ? "läuft …" : m.text}</span>
            </ChatItem>
          );
        if (m.role === "note") return <ChatItem key={keys[n]} messageId={keys[n]} className={"rd-note" + (m.bad ? " bad" : "")}>{m.text}</ChatItem>;
        if (m.role === "user") return <UserLine key={keys[n]} id={keys[n]} m={m} hermes={hermes} t3={t3} title={title} mediaSrc={mediaSrc} onOpen={onSession} />;
        const head = n === 0 || msgs[n - 1].role !== "assistant";
        const isLive = !!turnLive && n === lastJ;
        return (
          <ChatItem key={keys[n]} messageId={keys[n]} className="rd-col" style={{ gap: "var(--gap)" }} data-quote={`${who} · ${title}`}>
            {head && (
              <div className="rd-jwho">
                {t3 ? <span className="rd-t3av"><Logo k="t3" /></span> : n === lastJ && !peek ? <JeffAvatar k={"ses" + id} size={22} mode={mode} /> : <JeffAvatar k="frz" size={22} frozen />}
                <span>{who}</span>
              </div>
            )}
            <AgentTurn m={lastAsk && n === msgs.length - 1 ? { ...m, text: withoutChoices(m.text, lastAsk), parts: m.parts?.map((x, k, all) => (x.t === "text" && k === all.length - 1 ? { ...x, text: withoutChoices(x.text, lastAsk) } : x)) } : m} live={isLive} />
            {n === msgs.length - 1 && lastAsk ? <TextChoices key={m.text.length} ask={lastAsk} who={who} onPick={pick} /> : null}
            {/* One pair per side question: under its last answer, once that is finished; it moves with a new one. */}
            {btw && !peek && n === lastJ && n === msgs.length - 1 && !running && !forkPending && (
              <div className="rd-btw-acts">
                <Button variant="primary" size="sm" icon="check" onClick={() => btw.onTake(answerRun(msgs, n))}>
                  In Hauptsession übernehmen
                </Button>
                <Button size="sm" onClick={btw.onDrop}>
                  Verwerfen
                </Button>
              </div>
            )}
          </ChatItem>
        );
      }),
    [msgs, keys, hermes, t3, title, who, lastJ, peek, mode, id, turnLive, lastAsk, pick, btw, running, forkPending, mediaSrc, onSession],
  );

  // The head's project: a click goes to its coordinator (without one to its page), the small arrow beside it changes the
  // assignment (Alex, 29 Dec). "automatisch" while Jeff chose it (server/projects/auto.ts). And the overflow menu.
  // Jeff chose the Bereich too (server/projects/triage.ts): the same button says both, its menu changes both.
  const autoArea = s?.areaAuto && s.area ? areas.find((a) => a.id === s.area) : undefined;
  const proj = s?.project ? projects?.projects.find((p) => p.id === s.project) : undefined;
  const projName = s?.project && s.area ? (proj?.name ?? s.project.replace(/[-_]+/g, " ")) : null;
  const placeName = [autoArea?.name, projName].filter(Boolean).join(" · ");
  const placedAuto = !!autoArea || !!s?.projectAuto;
  const toProject = onProject && s?.project && s.area ? () => onProject(s.area!, s.project!) : null;
  const toWord = `${proj?.coordinator && !proj.closed ? "Koordinator" : "Projekt"} ${projName} öffnen`;
  const projectItems = () => (s ? [...(autoArea ? areaItems(s, areas) : []), ...sessionProjectItems(s, { projects: projects?.projects, canAdd: !!projects?.vault })] : []);
  const count = (n: number, one: string, many: string) => (n ? [n === 1 ? one : `${n} ${many}`] : []);
  const moreNames = [...count(linkHint ? 1 : 0, "Link im Browser", ""), ...count(servers.length, "Server läuft", "Server laufen"), ...count(waiters.length, "Wächter wartet", "Wächter warten"), ...(autoArea ? [placeName] : projName ? [`Projekt ${projName}`] : [])];
  const moreItems = (): CtxItem[] => [
    ...(linkHint ? [{ label: "Link im Browser zeigen", icon: "web" as const, kbd: SECTION_KEYS.browser, run: () => panes.open("browser") }] : []),
    ...(s && servers.length + waiters.length ? [{ heading: "Läuft im Hintergrund" }, ...servers.map((w) => ({ label: `Server ${serverWhat(w)} stoppen`, icon: "stop" as const, run: () => void stopServer(s.id, w) })), ...waiters.map((w) => ({ label: waiters.length > 1 ? `Wächter stoppen · ${w.label}` : "Wächter stoppen", icon: "stop" as const, run: () => void stopWaiter(s.id, w) }))] : []),
    ...(placeName ? [{ sep: true as const }, ...(toProject ? [{ label: toWord, icon: "folder" as const, run: toProject }] : []), ...projectItems()] : []),
  ];

  // A link waits in the Browser section (nothing opened by itself): one click shows it. In the session's own head and in
  // the coordinator's (Alex, 27 Dec: there the click on a card showed nothing).
  const linkNote = s && linkHint && (
    <button type="button" className="nb-hint" onClick={() => panes.open("browser")} aria-label="Link im Browser" data-tip={`Link im Browser zeigen · ${SECTION_KEYS.browser}`}>
      <Icon name="web" size={13} />
      <span>Link im Browser</span>
    </button>
  );

  // The pane sits beside the whole column (header included), so it reaches the top of the window.
  return (
    <div className="rd-ses-row">
      <div className="rd-ses-col">
      <div className="rd-ses-b">
        <div
          className={"rd-ses-c" + (scrolled ? " scrolled" : "")}
          ref={col}
          onDragOver={onDragOver}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDrop(null)}
          onDropCapture={() => setDrop(null)}
          onDrop={onDrop}
        >
          {/* The title row spans the session column (way back on its left edge, tools on its right); only messages
              and composer keep the 560px reading column. */}
          {!btw && <div className="rd-ses-h">
          <div ref={headEl} className={"rd-bar rd-ses-hi" + (narrow ? " narrow" : "")}>
        {coord ? coord.head(linkNote) : <>
        <ListButton />
        {/* Beside a browser or terminal the column is narrow: arrow and swatch only, so the title keeps its room. */}
        <button type="button" className="rd-back" onClick={back.run} aria-label={`Zurück zu ${back.name}`} data-tip={`Zurück zu ${back.name} (⌘[)`}>
          <Icon name="left" size={14} />
          {back.color && <Swatch color={back.color} logo={back.logo} logoFull={back.logoFull} size={back.logo ? 16 : 10} />}
          {(!narrow || !back.color) && <span className="rd-tr">{back.name}</span>}
        </button>
        <span className="rd-bar-fix rd-i4">/</span>
        <CallMark s={s} size={14} tip />
        <span ref={titleEl} className="rd-bar-text rd-ses-t" data-tip={titleCut ? (s?.title ?? undefined) : undefined}>
          {s?.title ?? "Session"}
        </span>
        {/* Narrow (a pane beside it): the status is only its mark in a 20px slot, the word in the tooltip. Wide: both
            forms stand here, the head's "short" step picks one (views.css); so it is with the servers and watchers. */}
        {s && !narrow && <State s={{ ...s, state: phase }} />}
        {s && <State s={{ ...s, state: phase }} compact />}
        {/* The project: its name leads to the coordinator, the arrow opens the same choice as the session's menu.
            "Automatisch" chose it: quietly marked until Alex changes it. */}
        {s && placeName && (
          <span className="rd-pauto">
            <button type="button" className="rd-pauto-b" onClick={(e) => (toProject ? toProject() : ctx.showAt(e.currentTarget, projectItems(), true))} aria-label={`${toProject ? toWord : autoArea ? placeName : `Projekt ${projName}`}${placedAuto ? ", automatisch zugeordnet" : ""}`} data-tip={toProject ? toWord : placeName}>
              <Icon name={autoArea ? "spark" : "folder"} size={12} />
              <span className="rd-tr">{placeName}</span>
              {placedAuto && <span className="rd-pauto-w">automatisch</span>}
            </button>
            <button type="button" className="rd-pauto-c" onClick={(e) => ctx.showAt(e.currentTarget, projectItems(), true)} aria-haspopup="menu" aria-label={`${autoArea ? "Zuordnung" : "Projekt"} ändern, jetzt ${placeName}`} data-tip={`${placedAuto ? "Automatisch zugeordnet · " : ""}${autoArea ? "Zuordnung" : "Projekt"} ändern`}>
              <Icon name="down" size={12} />
            </button>
          </span>
        )}
        <span className="rd-bar-sp" />
        {/* The tools on the right never shrink nor wrap: servers (narrow: one pill, its stop in a menu), panes, "···".
            The title gives way instead (it keeps ≥12 characters); the status stays with the title, the servers here. */}
        <span className="rd-bar-end rd-ses-tools">
        {s && !narrow && servers.map((w) => <ServerBadge key={"w" + w.id} sid={s.id} w={w} />)}
        {s && servers.map((w) => <ServerBadge key={w.id} sid={s.id} w={w} short menu={(el, items) => ctx.showAt(el, items, true)} />)}
        {s && !narrow && waiters.map((w) => <WaitBadge key={"w" + w.id} sid={s.id} w={w} />)}
        {s && waiters.map((w) => <WaitBadge key={w.id} sid={s.id} w={w} short menu={(el, items) => ctx.showAt(el, items, true)} />)}
        {linkNote}
        {/* The overflow menu: only where the room runs out (the head's "more" step), instead of the four above. */}
        {s && moreNames.length > 0 && (
          <button type="button" className="rd-ib rd-more" onClick={(e) => more.showAt(e.currentTarget, moreItems(), true)} aria-label={`Mehr: ${moreNames.join(", ")}`} data-tip={moreNames.join(" · ")} aria-haspopup="menu" aria-expanded={more.isOpen}>
            <Icon name="down" size={16} />
            {(servers.length > 0 || waiters.length > 0 || linkHint) && <i className={"rd-srv-dot" + (servers.length ? "" : " wait")} aria-hidden />}
          </button>
        )}
        {/* The Nebenbereich: opens with Unter-Sessions, closes whatever is in front. A dot while one of them runs or waits. */}
        {s && (
          <button
            type="button"
            className={"nb-toggle" + (panes.pane.show ? " on" : "")}
            onClick={() => (panes.pane.show ? panes.hide() : panes.open("unter"))}
            aria-pressed={!!panes.pane.show}
            aria-label={panes.pane.show ? "Nebenbereich schließen" : kidsBusy ? `Nebenbereich, ${kidsBusy} Unter-Sessions arbeiten oder warten` : "Nebenbereich"}
            data-tip={panes.pane.show ? "Nebenbereich schließen · Esc" : `Nebenbereich · ${SECTION_KEYS.unter} ${SECTION_KEYS.browser} ${SECTION_KEYS.terminal}`}
          >
            <Icon name="side" size={16} />
            {kidsBusy > 0 && !panes.pane.show && <span className="nb-dot" aria-hidden />}
          </button>
        )}
        {/* Erledigt / Wieder öffnen live in the menu, offered from the same phase the status shows. */}
        {s && (
          <IconButton
            icon="dots"
            label={phase === "running" ? "Aktionen, sobald die Session fertig ist" : "Aktionen"}
            aria-haspopup="menu"
            aria-expanded={ctx.isOpen}
            disabled={phase === "running"}
            onClick={(e) => ctx.showAt(e.currentTarget, phase === "done" ? [{ icon: "reload", label: "Wieder öffnen", run: () => run(reopenSession(id)) }] : [{ icon: "check", label: "Als erledigt markieren", run: () => run(closeSession(id)) }], true)}
          />
        )}
        </span>
        </>}
        {ctx.node}
        {more.node}
      </div>
          </div>}
          <ChatScroll key={id} sid={id} ready={msgs.length > 0 && live !== "loading"} api={scroller} className="rd-scr" onScroll={onScroll}>
            <JumpContext.Provider value={onJump || hasShell ? jumpHere : null}>
            <MediaSrcContext.Provider value={mediaSrc}>
            <DocContext.Provider value={openDoc}>
            <RunContext.Provider value={runTarget}>
            <WidgetSendContext.Provider value={widgetSend}>
            <ChatEpochContext.Provider value={widgetEpoch}>
            <ChatContent className="rd-chat" role="none" onClick={onLinkClick} onDragStart={linkDrag}>
              {peek && (
                <div className="rd-peek">
                  <span className="rd-col rd-sp" style={{ minWidth: 0 }}>
                    <span className="rd-i3" style={{ fontSize: 11.5 }}>
                      {peek.proc ? "Hintergrund-Worker" : "Subagent"} von {agent} · nur lesen
                    </span>
                    <span style={{ fontSize: 14 }}>{peek.goal}</span>
                  </span>
                  <Button variant="quiet" icon="left" onClick={() => setPeek(null)}>
                    Zurück
                  </Button>
                </div>
              )}
              {peek?.proc && s && <WorkerOutput sid={s.id} proc={peek.proc} />}
              {peek && !peek.proc && peekChat?.state === "loading" && <p className="rd-i3">Lädt</p>}
              {origin && !peek && !btw && (
                <button type="button" className="rd-rc" onClick={onOrigin} style={{ textAlign: "left" }}>
                  <Logo k={origin.logo} />
                  <span className="rd-col rd-sp">
                    <span className="rd-i3" style={{ fontSize: 11.5 }}>
                      Aus dem Eingang
                    </span>
                    <span className="rd-tr" style={{ fontSize: 14 }}>
                      {origin.title}
                    </span>
                  </span>
                  <Icon name="right" size={14} />
                </button>
              )}
              {btw && <p className="rd-btw-hint">{btw.hint}</p>}
              {s && !peek && !btw && <Family s={s} all={all ?? []} onSession={onSession} />}
              {!s && <p className="rd-i3">Diese Session kennt Jeff nicht.</p>}
              {(hermes || t3) && !peek && !btw && live === "loading" && <p className="rd-i3">Lädt</p>}
              {(hermes || t3) && !peek && live !== "loading" && !msgs.length && <p className="rd-i3">{btw ? "Die Nebenfrage startet …" : "Keine Nachrichten."}</p>}
              {!hermes && !t3 && s && (
                <p className="rd-i2" style={{ fontSize: 13.5 }}>
                  {s.preview || "Die Session läuft in T3 Code. Den ganzen Verlauf zeigt T3."}
                </p>
              )}
              {lines}
              {/* Alex's message is the last line and Jeff has not said anything of this turn yet (a session just
                  started, a message just sent): the working Jeff right under it, never an empty space. */}
              {hermes && !btw && !peek && turnLive && msgs.at(-1)?.role === "user" && !msgs.at(-1)?.steer && !chat?.questions.length && (
                <ChatItem key="wait" messageId="wait" className="rd-col" style={{ gap: "var(--gap)" }}>
                  <div className="rd-jwho">
                    <JeffAvatar k={"ses" + id} size={22} mode={mode} />
                    <span>{who}</span>
                  </div>
                </ChatItem>
              )}
              {s && !peek && chat?.questions.map((q) => <Ask key={q.id} q={q} sid={s.native} agent={agent} onErr={setErr} />)}
              {t3s?.question && <T3Ask key={t3s.question.request} q={t3s.question} onAnswer={(a) => respondT3(id, t3s.question!.request, a).then(() => setErr(""))} />}
              {t3s?.secret && <T3SecretCard key={t3s.secret.id} q={t3s.secret} onAnswer={(a, v) => answerSecretT3(id, t3s.secret!.id, a, v).then((r) => (vaultNote(r.vault, v?.title, setErr), r))} />}
              {t3s?.approval && (
                <div className="rd-t3ask">
                  <span className="rd-lbl">T3 fragt um Erlaubnis</span>
                  <pre>{t3s.approval.prompt}</pre>
                  {t3s.approval.reason && <p className="rd-i3">{t3s.approval.reason}</p>}
                  <div className="rd-row" style={{ gap: "var(--gap)" }}>
                    <Button variant="blue" icon="check" onClick={() => run(approveT3(id, t3s.approval!.request, "allow"))}>
                      Erlauben
                    </Button>
                    <Button icon="x" onClick={() => run(approveT3(id, t3s.approval!.request, "deny"))}>
                      Ablehnen
                    </Button>
                  </div>
                </div>
              )}
              {(err || (chat?.error && !limit)) && <p className="rd-ses-err">{err || chat?.error}</p>}
            </ChatContent>
            </ChatEpochContext.Provider>
            </WidgetSendContext.Provider>
            </RunContext.Provider>
            </DocContext.Provider>
            </MediaSrcContext.Provider>
            </JumpContext.Provider>
          </ChatScroll>
          {/* A row of its own between chat and composer, always there: what goes on (left), back to the newest (right). */}
          <div className="rd-dock">
            <StatusPill
              key={peek?.id ?? id}
              input={pill}
              onSession={onSession}
              onUnqueue={t3 ? (r) => run(unqueueT3(id, r)) : undefined}
              onBranchSeen={branch ? () => (saveSeenBranch(id, branch.to), setBranchSeen(branch.to)) : undefined}
            />
            {jump.value && <IconButton icon="down" className={cx("rd-jump", jump.out && "out")} inert={jump.out} label="Zur neuesten Nachricht" round onClick={() => { setAway(false); scroller.current?.toEnd(true); }} />}
          </div>
          {s && !peek && !btw && !coord && <AreaAsk s={s} areas={areas} />}
          <input ref={file} type="file" multiple hidden onChange={(e) => (e.target.files && addFiles(Array.from(e.target.files)), (e.target.value = ""))} />
          {peek ? (
            <div className="rd-peek-foot">
              <Button icon="left" onClick={() => setPeek(null)}>
                Zurück zu {agent}
              </Button>
            </div>
          ) : (
          <Composer
            placeholder={openClarify || t3s?.question ? "Deine Antwort" : coord ? coord.placeholder : btw ? "Nebenfrage weiterführen" : t3 ? (agentTurn ? "T3 eine Nachricht für den nächsten Schritt" : "Antworte T3") : agentTurn ? `${agent} unterbrechen und lenken` : `Antworte ${agent}`}
            value={text}
            onChange={setText}
            lift
            multiline
            stack
            onSend={send}
            commands={menu}
            className="rd-scomp"
            drop={canDrop ? drop : undefined}
            quoteImages={hermes || t3}
            attach={hermes || t3 ? () => file.current?.click() : undefined}
            onFiles={hermes || t3 ? addFiles : () => setErr("Diese Session nimmt keine Dateien an.")}
            canSend={atts.length > 0 && !uploading.length}
            disabled={uploading.length > 0}
            stop={agentTurn ? stop : undefined}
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
                    <span key={k} className={"rd-achip" + (a.image ? " img" : "")} title={a.name}>
                      {a.image ? <img src={a.url} alt="" /> : <><Icon name="doc" size={13} /><span className="rd-tr">{a.name}</span></>}
                      <button type="button" aria-label="Entfernen" onClick={() => setAtts(atts.filter((_, j) => j !== k))}>
                        <Icon name="x" size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              )
            }
          />
          )}
        </div>
        {t3 && side && s && !coord && (
          <T3Side
            s={s}
            summary={t3s?.summary ?? null}
            items={t3s?.items ?? []}
            status={chat?.status ?? null}
            host={t3Work.host}
            work={t3Work.work}
            workError={t3Work.error}
            earlier={(all ?? []).filter((x) => x.id !== id && x.parent !== id && !x.archived && !x.side && (x.area ?? "") === (s.area ?? "")).slice(0, 20)}
            onSession={(sid) => onSession?.(sid)}
            actions={actions}
          />
        )}
        {hermes && side && !coord && (
          <SessionSide
            agent={agent}
            mode={mode}
            state={waiting ? "braucht dich" : running ? "läuft" : replied ? "Antwort da" : s?.state === "done" ? "erledigt" : "bereit"}
            team={team}
            servers={s ? { sid: s.id, list: [...servers, ...waiters] } : undefined}
            files={filesOf(ownMsgs, liveAgents.flatMap((a) => a.files ?? []))}
            earlier={(all ?? []).filter((x) => x.id !== id && x.parent !== id && !x.archived && !x.side && (x.area ?? "") === (s?.area ?? "")).slice(0, 20)}
            peek={peek?.child ?? peek?.proc ?? null}
            onPeek={setPeek}
            onSession={(sid) => onSession?.(sid)}
            fileSrc={mediaSrc}
            onFile={(path) => panes.openDoc({ path, src: mediaSrc(path), download: mediaSrc(path, true) })}
            actions={actions}
          />
        )}
      </div>
      </div>
      {s && !btw && (
          <SessionPane
            btw={panes.pane.btw === null ? null : {
              title: panes.pane.btw ? (all?.find((x) => x.id === panes.pane.btw)?.title ?? "Nebenfrage") : btwStart?.q.trim() ? sideTitle(btwStart.q) : "Neue Nebenfrage",
              body: (
                <BtwPane
                  key={panes.pane.btw || "new"}
                  id={panes.pane.btw}
                  parent={s}
                  start={btwStart}
                  onAsk={startBtw}
                  view={(bid) => (
                    <SessionView
                      id={bid}
                      known={all?.find((x) => x.id === bid)}
                      all={all}
                      areas={areas}
                      agent={agent}
                      onArea={onArea}
                      onOrigin={onOrigin}
                      onJump={onJump}
                      btw={{ hint: btwHint(s), onTake: (t) => takeBtw(t, all?.find((x) => x.id === bid)?.title ?? "Nebenfrage"), onDrop: () => panes.close("session"), openUrl: linkTo, openDoc: panes.openDoc }}
                    />
                  )}
                />
              ),
            }}
            sid={id}
            pane={panes.pane}
            onOpen={panes.open}
            onToggle={panes.toggle}
            onHide={panes.hide}
            onClose={panes.close}
            unter={{ count: kids.length, busy: kidsBusy, body: <UnterSessions kids={kids} onSession={(sid) => onSession?.(sid)} onBtw={panes.openBtw} /> }}
            artifacts={arts?.length ? { count: arts.length, body: <ArtifactList own list={arts} onOpen={(a) => (hasShell ? panes.openUrl(a.url) : onJump ? onJump({ to: "url", url: a.url, title: a.title }) : window.open(a.url, "_blank", "noreferrer"))} /> } : null}
            onFull={panes.toggleFull}
            onUrl={panes.setUrl}
            onPopOut={() => (panes.poppedOut(), onJump?.({ to: "browser" }))}
            onDevice={panes.setDevice}
            onLink={hasShell ? panes.openUrl : undefined}
            resolve={mediaSrc}
          />
        )}
    </div>
  );
}

/** The side question's pane body: one grey line what it knows, then its chat (the same SessionView). A new one
 *  (no question yet, or still starting, or refused) shows a composer of its own; a refusal says why, and the
 *  question stays in the field to try again. */
const btwHint = (parent: Session) => `Kennt den Verlauf von „${parent.title}“ bis hier. Schreibt nicht hinein.`;

function BtwPane({ id, parent, start, onAsk, view }: { id: string | null; parent: Session; start: { q: string; err?: string } | null; onAsk: (q: string) => void; view: (id: string) => React.ReactNode }) {
  const [q, setQ] = useState(start?.err ? start.q : "");
  useEffect(() => {
    if (start?.err) setQ(start.q);
  }, [start?.err, start?.q]);
  return (
    <div className="rd-btw-body">
      {id ? (
        view(id)
      ) : (
        <div className="rd-ses-row">
          <div className="rd-ses-col">
            <div className="rd-scr">
              <div className="rd-chat">
                <p className="rd-btw-hint">{btwHint(parent)}</p>
                {start && !start.err && (
                  <>
                    <div className="rd-col" style={{ gap: "var(--gap-dense)", alignItems: "flex-end" }}>
                      <div className="rd-up">{start.q}</div>
                    </div>
                    <p className="rd-btw-wait">Denkt nach …</p>
                  </>
                )}
                {start?.err && <p className="rd-ses-err">{start.err}</p>}
              </div>
            </div>
            <Composer placeholder="Deine Nebenfrage" value={q} onChange={setQ} lift multiline autoFocus disabled={!!start && !start.err} onSend={(v) => (setQ(""), onAsk(v))} className="rd-scomp" />
          </div>
        </div>
      )}
    </div>
  );
}

/** T3 asks Alex to decide: each question with the choices T3 offers, or his own words. */
function T3Ask({ q, onAnswer }: { q: T3Question; onAnswer: (answers: Record<string, string>) => Promise<unknown> }) {
  const prompts = q.prompts?.length ? q.prompts : q.questions.map((question) => ({ question, options: [] as { label: string; description?: string }[], multi: false, header: undefined as string | undefined }));
  const [pick, setPick] = useState<Record<number, string[]>>({});
  const [own, setOwn] = useState<Record<number, string>>({});
  const [sent, setSent] = useState(false);
  const [fail, setFail] = useState("");
  const answerOf = (i: number) => (own[i]?.trim() ? own[i].trim() : (pick[i] ?? []).join(", "));
  const ready = prompts.every((_, i) => answerOf(i));
  const toggle = (i: number, label: string, multi?: boolean) => {
    setOwn((o) => ({ ...o, [i]: "" }));
    setPick((p) => {
      const cur = p[i] ?? [];
      return { ...p, [i]: multi ? (cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label]) : [label] };
    });
  };
  const submit = () => {
    const answers = answersFor(prompts, answerOf);
    if (!answers || sent) return;
    setSent(true);
    setFail("");
    // On a refusal the card opens again (the picks stay, so one tap more sends).
    onAnswer(answers).catch((e: Error) => (setSent(false), setFail(e.message)));
  };
  return (
    <div className="rd-t3ask rd-t3q">
      <span className="rd-lbl">T3 braucht deine Entscheidung</span>
      {prompts.map((p, i) => (
        <div key={i} className="rd-t3q-p">
          {p.header && prompts.length > 1 && <span className="rd-i3" style={{ fontSize: 12 }}>{p.header}</span>}
          <p className="rd-t3q-q">{p.question}</p>
          {p.options.length > 0 && (
            <div className="rd-t3q-o" role={p.multi ? "group" : "radiogroup"}>
              {p.options.map((o) => {
                const on = (pick[i] ?? []).includes(o.label) && !own[i]?.trim();
                return (
                  <button key={o.label} type="button" role={p.multi ? "checkbox" : "radio"} aria-checked={on} className={"rd-t3q-b" + (on ? " on" : "")} onClick={() => toggle(i, o.label, p.multi)}>
                    <span className="rd-t3q-l">{o.label}</span>
                    {o.description && <span className="rd-t3q-d">{o.description}</span>}
                  </button>
                );
              })}
            </div>
          )}
          <input className="rd-t3q-t" placeholder={p.options.length ? "Oder in eigenen Worten" : "Deine Antwort"} value={own[i] ?? ""} onChange={(e) => setOwn((o) => ({ ...o, [i]: e.target.value }))} onKeyDown={(e) => e.key === "Enter" && submit()} />
        </div>
      ))}
      <div className="rd-row" style={{ gap: "var(--gap)" }}>
        <Button variant="blue" icon="check" onClick={submit}>
          {sent ? "Gesendet" : "Antworten"}
        </Button>
        {!ready && !fail && <span className="rd-i3" style={{ fontSize: 12 }}>{prompts.length > 1 ? "Beantworte jede Frage" : "Wähle eine Option oder schreib eine Antwort"}</span>}
        {fail && <span role="alert" style={{ fontSize: 12, color: "var(--red)" }}>{fail}</span>}
      </div>
    </div>
  );
}

/** T3 asks for a secret (a key, a password, a login): the value goes from these fields straight to T3's own
 *  secret store. It never becomes a chat message, and nothing in Jeff keeps it. The fields clear once sent. */
const OP_PREF = "jeff.secret.1password";
/** The card closes as soon as T3 has the secret, so how the 1Password copy went is told here, outside it. */
function vaultNote(v: { id: string } | { error: string } | undefined, title: string | undefined, setErr: (m: string) => void) {
  if (!v) return;
  if ("error" in v) setErr(`Das Secret hat T3, aber nicht 1Password: ${v.error}`);
  else info(`In 1Password abgelegt (Hermes): ${title ?? ""}`, 6000);
}
function T3SecretCard({ q, onAnswer }: { q: T3Secret; onAnswer: (a: { secret: string } | { values: Record<string, string> } | { decline: true }, vault?: SecretVault) => Promise<{ vault?: { id: string } | { error: string } }> }) {
  const fields = q.fields?.length ? q.fields : [{ name: "", label: q.label, placeholder: q.placeholder, secret: true }];
  const multi = !!q.fields?.length;
  const [vals, setVals] = useState<Record<string, string>>({});
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "decline">("");
  const [err, setErr] = useState("");
  // Also into 1Password (Hermes vault, Alex's own account: Touch ID on the MacBook). Remembered on this Mac.
  const [op, setOp] = useState(() => {
    try {
      return localStorage.getItem(OP_PREF) === "1";
    } catch {
      return false;
    }
  });
  const [title, setTitle] = useState(q.label);
  const [filed, setFiled] = useState("");
  const toggleOp = (v: boolean) => {
    setOp(v);
    try {
      localStorage.setItem(OP_PREF, v ? "1" : "0");
    } catch {
      /* private window */
    }
  };
  const ready = fields.every((f) => vals[f.name]?.trim()) && (!op || !!title.trim());
  const go = (a: Parameters<typeof onAnswer>[0], kind: "save" | "decline") => {
    if (busy) return;
    setBusy(kind);
    setErr("");
    const vault = kind === "save" && op ? { title: title.trim(), note: q.reason || undefined, fields: q.fields } : undefined;
    onAnswer(a, vault)
      .then((r) => {
        setVals({});
        if (r.vault && !("error" in r.vault)) setFiled(`In 1Password (Hermes) abgelegt: ${title.trim()}`);
      })
      .catch((e: Error) => (setErr(e.message), setBusy("")));
  };
  const save = () => ready && go(multi ? { values: Object.fromEntries(fields.map((f) => [f.name, vals[f.name].trim()])) } : { secret: vals[""].trim() }, "save");
  const url = q.url && /^https?:\/\//.test(q.url) ? q.url : null;
  return (
    <form className="rd-t3ask rd-t3q" autoComplete="off" onSubmit={(e) => (e.preventDefault(), save())}>
      <span className="rd-lbl">T3 braucht ein Secret</span>
      <p className="rd-t3q-q">{q.label}</p>
      {q.reason && <p className="rd-i3" style={{ margin: 0, fontSize: 12.5 }}>{q.reason}</p>}
      {url && (
        <div>
          <Button size="sm" icon="ext" onClick={() => window.open(url, "_blank", "noopener")}>
            {new URL(url).host} öffnen
          </Button>
        </div>
      )}
      {fields.map((f, i) => (
        <label key={f.name || i} className="rd-t3q-p" style={{ gap: "var(--gap-dense)" }}>
          {multi && <span className="rd-i3" style={{ fontSize: 12 }}>{f.label}</span>}
          <input
            className="rd-t3q-t"
            type={f.secret === false || show ? "text" : "password"}
            autoComplete={f.secret === false ? "off" : "new-password"}
            spellCheck={false}
            autoFocus={i === 0}
            placeholder={f.placeholder || (multi ? "" : "Wert einfügen")}
            value={vals[f.name] ?? ""}
            disabled={!!busy}
            onChange={(e) => setVals((v) => ({ ...v, [f.name]: e.target.value }))}
          />
        </label>
      ))}
      <label className="rd-row" style={{ gap: "var(--gap)", fontSize: 13, alignItems: "center", cursor: "pointer" }}>
        <input type="checkbox" checked={op} disabled={!!busy} onChange={(e) => toggleOp(e.target.checked)} />
        Auch in 1Password ablegen (Hermes)
      </label>
      {op && (
        <label className="rd-t3q-p" style={{ gap: "var(--gap-dense)" }}>
          <span className="rd-i3" style={{ fontSize: 12 }}>Titel in 1Password</span>
          <input className="rd-t3q-t" type="text" autoComplete="off" spellCheck={false} value={title} disabled={!!busy} onChange={(e) => setTitle(e.target.value)} />
        </label>
      )}
      <div className="rd-row" style={{ gap: "var(--gap)", flexWrap: "wrap" }}>
        <Button type="submit" variant="blue" icon="check" disabled={!ready || !!busy}>
          {busy === "save" ? (op ? "Wird gespeichert · Touch ID am MacBook" : "Wird gespeichert") : "Speichern"}
        </Button>
        <Button icon="x" disabled={!!busy} onClick={() => go({ decline: true }, "decline")}>
          Ablehnen
        </Button>
        {fields.some((f) => f.secret !== false) && (
          <Button variant="quiet" size="sm" onClick={() => setShow((v) => !v)}>
            {show ? "Verbergen" : "Anzeigen"}
          </Button>
        )}
      </div>
      <span className="rd-i3" style={{ fontSize: 12 }}>Geht direkt in T3s Secret-Speicher, nicht in den Chat. Der Agent bekommt nur einen Verweis.</span>
      {filed && <span className="rd-i3" style={{ fontSize: 12 }}>{filed}</span>}
      {err && <p className="rd-ses-err" style={{ margin: 0 }}>{err}</p>}
    </form>
  );
}

/** Options the agent wrote as text ("A) … B) …"): one click answers with that option. */
function TextChoices({ ask, who, onPick }: { ask: TextAsk; who: string; onPick: (reply: string) => void }) {
  const groups = ask.groups ?? [ask.options];
  const [picked, setPicked] = useState<(string | null)[]>(() => groups.map(() => null));
  const [sent, setSent] = useState(false);
  // One card per decision; with several, the answer goes out once each has a pick, all in one message.
  const pick = (g: number, r: string) => {
    if (sent) return;
    const next = picked.map((x, k) => (k === g ? r : x));
    setPicked(next);
    if (next.every(Boolean)) (setSent(true), onPick(next.join("\n")));
  };
  const left = picked.filter((x) => !x).length;
  return (
    <div className="rd-col" style={{ gap: "var(--gap)" }}>
      {groups.map((opts, g) => (
        <div key={g} className="rd-t3ask rd-t3q">
          <span className="rd-lbl">{groups.length > 1 ? `Entscheidung ${g + 1} von ${groups.length}` : "Antworte mit einem Klick"}</span>
          <div className="rd-t3q-o" role="radiogroup">
            {opts.map((o) => {
              const r = o.reply ?? o.label;
              return (
                <button key={r} type="button" role="radio" aria-checked={picked[g] === r} disabled={sent} className={"rd-t3q-b" + (picked[g] === r ? " on" : "")} onClick={() => pick(g, r)}>
                  <span className="rd-t3q-l">{o.label}</span>
                  {o.description && <span className="rd-t3q-d">{o.description}</span>}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <span className="rd-i3" style={{ fontSize: 12 }}>
        {sent ? "Gesendet" : groups.length > 1 && left < groups.length ? `Noch ${left === 1 ? "eine Entscheidung" : `${left} Entscheidungen`}, dann geht die Antwort an ${who}.` : "Oder unten in eigenen Worten antworten."}
      </span>
    </div>
  );
}

/** A background worker's last output lines and progress, refreshed while it is open. */
function WorkerOutput({ sid, proc }: { sid: string; proc: string }) {
  const [r, setR] = useState<{ running: boolean; output: string; progress: { done: number; total: number } | null } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let on = true;
    const load = () => get<NonNullable<typeof r>>(`/api/sessions/${encodeURIComponent(sid)}/workers/${encodeURIComponent(proc)}`).then((x) => on && (setR(x), setErr("")), (e: Error) => on && setErr(e.message));
    load();
    const t = setInterval(load, 3000);
    return () => ((on = false), clearInterval(t));
  }, [sid, proc]);
  if (err) return <p className="rd-i3">{err}</p>;
  if (!r) return <p className="rd-i3">Lädt</p>;
  return (
    <div className="rd-col" style={{ gap: "var(--gap)" }}>
      <span className="rd-i3" style={{ fontSize: 12.5 }}>
        {r.running ? "Läuft" : "Beendet"}
        {r.progress && ` · ${r.progress.done}/${r.progress.total}`}
      </span>
      <pre className="rd-wout">{r.output.trim() || "Keine Ausgabe."}</pre>
    </div>
  );
}

const FAMILY_STATE: Record<Session["state"], string> = { idle: "bereit", running: "läuft", waiting: "wartet auf dich", replied: "hat geantwortet", done: "erledigt", failed: "hängt fest" };

/** Main session → orchestrator → worker: the session that started this one. The ones it started show only in the
 *  Nebenbereich (Nebenbereich.tsx); their answers come back here by themselves (server/sessions/index.ts reportToParent). */
function Family({ s, all, onSession }: { s: Session; all: Session[]; onSession?: (id: string) => void }) {
  const parent = s.parent ? all.find((x) => x.id === s.parent) : undefined;
  if (!parent) return null;
  const row = (x: Session, label: string) => (
    <button key={x.id} type="button" className="rd-rc" onClick={() => onSession?.(x.id)} style={{ textAlign: "left" }} disabled={!onSession}>
      {isT3(x) ? <span className="rd-t3b">T3</span> : <Icon name="branch" size={14} />}
      <span className="rd-col rd-sp" style={{ minWidth: 0 }}>
        <span className="rd-i3" style={{ fontSize: 11.5 }}>
          {label} · {FAMILY_STATE[x.state]}
          {x.note ? ` · ${x.note}` : ""}
        </span>
        <span className="rd-row" style={{ fontSize: 14, gap: "var(--s1)", minWidth: 0 }}>
          <CallMark s={x} />
          <span className="rd-tr">{x.title}</span>
        </span>
      </span>
      <Icon name="right" size={14} />
    </button>
  );
  return (
row(parent, "Gestartet von")
  );
}

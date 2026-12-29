// Jeff's app frame: the rail, the stage and what lives on it (Jeff, Eingang, areas, sessions, Buzz,
// Mail, Browser). One place decides which view is on screen (`view`, kept in the URL hash); the
// Eingang is built here from real sources only: mail that needs Alex and sessions that wait for him.
import "./tokens.css";
import "./components.css";
import "./shell.css";
import "./bauteile.css";
import "./eingang/eingang.css";
import "./fokus/fokus.css";
import "./composer.css";
import "./views/views.css";
import "./comms/comms.css";
import "./comms/buzz.css";
import "./scroll.css";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { get, post, shell, type JeffConfig } from "../lib/api.ts";
import { reportItem, routeOf, shouldShow, type Notice } from "../lib/notify.ts";
import { endFocusHint, setFocusMode, toggleFocusMode, useFocusHint, useFocusMode } from "../lib/focusMode.ts";
import { onLive, onLiveStatus, liveOnline } from "../lib/live.ts";
import { buzzChannels, buzzRead, buzzStatus, useBuzzInbox, type BuzzStatus } from "../lib/buzz.ts";
import { mailStatus, useMailEingang, type MailBox } from "../lib/mail.ts";
import { watchSelections } from "../lib/quotes.ts";
import { openAsk, reconcileSessions, stopSession, useSessions } from "../lib/sessions.ts";
import { areaLooks, DARK_GROUND, GLOBAL_GROUND, type AreaLook } from "./areas.ts";
import { Background } from "./Background.tsx";
import { Aussehen } from "./Aussehen.tsx";
import { BereichSettings } from "./BereichSettings.tsx";
import { Bauteile } from "./Bauteile.tsx";
import { BuzzPage } from "./comms/Buzz.tsx";
import { MailPage } from "./comms/Mail.tsx";
import { WhatsAppPage } from "./comms/WhatsApp.tsx";
import { reminderDone, useDueReminders } from "../lib/reminders.ts";
import { isOpen, useWa, useWaOutbox } from "../lib/whatsapp.ts";
import { RedesignCtx, type RedesignSlots } from "./context.ts";
import { Eingang } from "./eingang/Eingang.tsx";
import { fromBuzz, fromLearned, fromMail, fromProposal, fromReminder, fromSession, fromWaChat, fromWaOutbox, type Item } from "./eingang/model.ts";
import { useLearned } from "../lib/ops.ts";
import { act, info, notice, patch, stOf, useEin } from "./eingang/store.ts";
import { AppToast } from "./eingang/EinToast.tsx";
import { Fokus } from "./fokus/Fokus.tsx";
import { setConf } from "./fokus/ops.ts";
import { WorkCard } from "./fokus/WorkCard.tsx";
import { bgSource, guardOf, loadLooks, lookOf, SOLID_VEIL, useLookState } from "./look.ts";
import type { BuzzFocus, MailFocus, View, WaFocus } from "./nav.ts";
import { Rail as RailView } from "./Rail.tsx";
import { TopBar, type AreaSum } from "./TopBar.tsx";
import { toggleNavMode, useNavMode, SIDE_MIN_WIDTH, sideShown, COORD_SIDE_BROWSER_MIN_WIDTH, COORD_SIDE_MIN_WIDTH, coordSideShown } from "../lib/navMode.ts";
import { usePaneOpen } from "./grip.ts";
import { Dot, Icon, JeffAvatar, Kbd, Logo, QuoteLayer, Tooltips, useMedia, type JeffMode } from "./ui.tsx";
import { Bereich as BereichView, StartComposer as StartComposerView, activeTip, sessionMenu } from "./views/Bereich.tsx";
import { SessionTree } from "./views/SessionTree.tsx";
import { useContextMenu } from "./ContextMenu.tsx";
import { BrowserPage, useBrowserAgent } from "./views/Browser.tsx";
import { SessionView } from "./views/Session.tsx";
import { openBtwOf, openUrlBeside } from "./views/SessionPane.tsx";
import { MeetingView } from "./views/Meeting.tsx";
import { DocContext, type DocRef, type Jump } from "./views/chat/Rich.tsx";
import { DocOverlay, DocView } from "./views/DocView.tsx";
import { fileUrl, useProjects, useProjectsOf } from "../lib/projects.ts";
import { CoordSide, CoordinatorView, ProjectSettings } from "./views/Coordinator.tsx";
import { ThreadSplit } from "./Split.tsx";
import { useArrive } from "../lib/stableOrder.ts";
import { needRows, ownKind } from "../lib/homeStatus.ts";
import { KontextSide as KontextSideView, SideSheet } from "./views/Side.tsx";
import { bereichModel } from "../lib/bereichModel.ts";
import { quiet } from "./quiet.tsx";
import { askFocus } from "../lib/launcher.ts";
import { callJeff, setPlace } from "../lib/phone.ts";
import { pageName } from "../lib/place.ts";
import { CallBar } from "./CallBar.tsx";

// The big parts render again only when their data changes (quiet.tsx), not on every Frame render.
const Rail = quiet(RailView);
const Bereich = quiet(BereichView);
const StartComposer = quiet(StartComposerView);
const KontextSide = quiet(KontextSideView);
import { KalenderPage } from "./views/Kalender.tsx";
import { HeutePage } from "./views/Heute.tsx";
import { doneOld } from "../lib/eingangDone.ts";
import { inboxView, isReadAnswer, readHold } from "../lib/readState.ts";

const LIGHT_TINTS = ["#f1f2f4", "#f5f2ec", "#f2f1f5", "#eef3ef", "#f3f3f3"];
const DARK_TINTS = ["#141414", "#15171b", "#1a1714", "#131714", "#18161b"];
const VIEWS = /^(heute|jeff(\|.+)?|eingang|buzz|mail|whatsapp|browser|kalender|bauteile|bereich:.+|session:.+)$/;
const viewOfHash = (): View => {
  const h = decodeURIComponent(location.hash.slice(1));
  if (VIEWS.test(h)) return h as View;
  return firstOpenToday() ? "heute" : "eingang";
};
/** The first open of the day (without a link to a page) starts on Heute (Alex, 21 Dec). Per device. */
function firstOpenToday(): boolean {
  try {
    const today = new Date().toLocaleDateString("sv-SE");
    if (localStorage.getItem("jeff.heute.day") === today) return false;
    localStorage.setItem("jeff.heute.day", today);
    return true;
  } catch {
    return false;
  }
}

// A fresh page shows no browser surface yet: no tab may stand over it. The shell hides them on every load
// too; this covers a shell from before that rule. At load, so it is sent before any pane reports bounds.
void shell()?.browser?.setBounds(null);

export default function App() {
  const [ws, setWs] = useState<JeffConfig | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    // The server restarts on every deploy: until it answers, try again (1 s, 2 s, … up to 5 s) and say so.
    let stop = false;
    let n = 0;
    const load = () =>
      get<JeffConfig>("/api/config").then(
        (c) => !stop && (setErr(null), setWs(c)),
        (e) => {
          if (stop) return;
          setErr(String(e.message ?? e));
          setTries(++n);
          setTimeout(load, Math.min(5000, 1000 * n));
        },
      );
    load();
    // A Bereich's name, colour or logo changed (on this or another device): take the new config.
    const off = onLive("config.changed", () => void get<JeffConfig>("/api/config").then(setWs, () => {}));
    return () => ((stop = true), off());
  }, []);
  if (err && !ws)
    return (
      <div className="rd rd-root" style={{ display: "grid", placeItems: "center", height: "100vh" }}>
        <div style={{ display: "grid", gap: "var(--gap-icon)", textAlign: "center" }} role="status" aria-live="polite">
          <p style={{ fontWeight: 500 }}>Verbinde mit Jeff …</p>
          <p style={{ color: "var(--ink3)", fontSize: 12.5 }}>
            Der Server antwortet gerade nicht ({err}). Versuch {tries}, es geht von selbst weiter.
          </p>
        </div>
      </div>
    );
  if (!ws) return null;
  return <Frame ws={ws} />;
}

function Frame({ ws }: { ws: JeffConfig }) {
  const stageRef = useRef<HTMLElement>(null);
  const [view, setViewState] = useState<View>(viewOfHash);
  /** `from`: the session Alex goes to a project from; it stays with that history entry (also over a reload), so the
   *  project's head leads back to it. */
  const setView = (v: View, from?: string | null, replace?: boolean) => {
    setViewState(v);
    if (decodeURIComponent(location.hash.slice(1)) !== v) history[replace ? "replaceState" : "pushState"](from ? { from } : null, "", "#" + encodeURIComponent(v));
  };
  useEffect(() => {
    const f = () => setViewState(viewOfHash());
    window.addEventListener("popstate", f);
    window.addEventListener("hashchange", f);
    return () => (window.removeEventListener("popstate", f), window.removeEventListener("hashchange", f));
  }, []);
  // A jeff:// link from the Mac launcher (mac/) opens a session, Bereich or the Eingang here: the hash takes it like any link.
  useEffect(() => shell()?.onOpen?.((v) => void (location.hash = "#" + encodeURIComponent(v))), []);
  // Select text in a message → "Zitieren" (lib/quotes.ts).
  useEffect(() => watchSelections(), []);
  // Back in front (or loaded): the Eingang's session cards catch up with what happened in the sessions.
  useEffect(() => {
    void reconcileSessions();
    const f = () => document.visibilityState === "visible" && void reconcileSessions();
    window.addEventListener("focus", f);
    document.addEventListener("visibilitychange", f);
    return () => (window.removeEventListener("focus", f), document.removeEventListener("visibilitychange", f));
  }, []);
  /** ⌘J: Jeff's page with the cursor in its text field, also when the page is open already. */
  const askJeff = () => (setView("jeff"), askFocus());
  // ⌘J Jeff, ⌘L Browser, ⌘K Eingang, ⌘⇧S navigation on top / left: from the shell's menu, or the keyboard in a plain tab.
  useEffect(() => {
    const go = (k: string) => (k === "j" ? askJeff() : k === "l" ? setView("browser") : k === "k" ? setView("eingang") : k === "nav" ? toggleNavMode() : undefined);
    const offShell = shell()?.onKey(go);
    const key = (e: KeyboardEvent) => {
      if (shell() || !(e.metaKey || e.ctrlKey)) return;
      if (e.shiftKey && e.key.toLowerCase() === "s") return e.preventDefault(), go("nav");
      if (!e.shiftKey && ["j", "l", "k"].includes(e.key)) e.preventDefault(), go(e.key);
    };
    window.addEventListener("keydown", key);
    return () => (offShell?.(), window.removeEventListener("keydown", key));
  }, []);
  // Back and forward through Jeff's views: ⌘[ / ⌘] and the mouse's side buttons. In a plain browser tab the
  // browser does this itself (the views are history entries); in the Mac app the page does it. A browser tab
  // in the app keeps its own history: its keys go to that tab, not here.
  useEffect(() => {
    if (!shell()) return;
    const key = (e: KeyboardEvent) => {
      if (!e.metaKey || e.altKey || e.shiftKey || (e.key !== "[" && e.key !== "]")) return;
      e.preventDefault();
      e.key === "[" ? history.back() : history.forward();
    };
    const mouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      e.button === 3 ? history.back() : history.forward();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("mouseup", mouse);
    return () => (window.removeEventListener("keydown", key), window.removeEventListener("mouseup", mouse));
  }, []);
  // ⌘, opens or closes Aussehen for the place on screen (it is the app's only setting).
  useEffect(() => {
    const key = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && e.key === "," && (e.preventDefault(), setLooksOpen((o) => !o));
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useBrowserAgent();

  const [looksOpen, setLooksOpen] = useState(false);
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  // Arrival animations play once when the page on screen changes, never on an in-page toggle: the stage
  // carries data-arrive for the length of the animation, and the CSS animates only under it.
  useEffect(() => void loadLooks(), []);
  const lookState = useLookState();
  const areas = useMemo(() => areaLooks(ws), [ws]);
  const jeffArea = useMemo<AreaLook>(() => ({ id: "", name: ws.agent.name, color: "#56677f", ground: GLOBAL_GROUND, groundDark: DARK_GROUND }), [ws.agent.name]);
  const { sessions, loaded: sessionsLoaded } = useSessions();
  const [online, setOnline] = useState(liveOnline());
  useEffect(() => onLiveStatus(setOnline), []);
  const [boxes, setBoxes] = useState<MailBox[]>([]);
  // Until the first answer the mailboxes are unknown, not missing (that said "kein Postfach" by mistake).
  const [mailKnown, setMailKnown] = useState<"" | "ok" | "down">("");
  const mail = useMailEingang();
  const [buzz, setBuzz] = useState<BuzzStatus | null>(null);
  const [hermesOn, setHermesOn] = useState<boolean | null>(null);
  useEffect(() => {
    const load = () => {
      buzzStatus().then(setBuzz, () => {});
      get<{ harnesses: { id: string; online: boolean }[] }>("/api/sessions").then((d) => setHermesOn(d.harnesses.some((h) => h.id === "hermes" && h.online)), () => setHermesOn(false));
      mailStatus().then((b) => (setBoxes(b), setMailKnown("ok")), () => setMailKnown((k) => k || "down"));
    };
    const offs = [onLive("buzz.status", (e) => setBuzz(e.status)), onLive("mail.status", (e) => (setBoxes(e.status), setMailKnown("ok"))), onLive("live.open", load)];
    load();
    const t = setInterval(load, 30_000);
    return () => (offs.forEach((f) => f()), clearInterval(t));
  }, []);

  const [buzzFocus, setBuzzFocus] = useState<BuzzFocus | null>(null);
  const [mailFocus, setMailFocus] = useState<MailFocus | null>(null);
  const [waFocus, setWaFocus] = useState<WaFocus | null>(null);
  const wa = useWa();
  const buzzIn = useBuzzInbox();
  const due = useDueReminders();
  const ops = useLearned();
  const waOut = useWaOutbox();
  const [docOver, setDocOver] = useState<DocRef | null>(null);
  const closeDocOver = useCallback(() => setDocOver(null), []);

  // Where we are: an area page, a session (in its area), or a global page.
  // `bereich:<id>|<session>` / `jeff|<session>`: the Bereich stays as a narrow list, the session opens beside it.
  const bar = view.indexOf("|");
  const base = (bar < 0 ? view : view.slice(0, bar)) as View;
  const rawPane = bar < 0 ? null : view.slice(bar + 1);
  // Arrival animations play once when the page on screen changes, never on an in-page toggle and never when a
  // session opens or changes beside the list: the stage carries data-arrive for the length of the animation,
  // and the CSS animates only under it (lib/stableOrder.ts useArrive).
  // `bereich:<id>/<project>|koordinator`: the project's coordinator beside the list, as a session stands there (Alex, 29
  // Dec: the list on the left stays). Without a coordinator the project's page.
  const besideList = rawPane === "koordinator" && base.includes("/");
  const arrive = useArrive(besideList ? base.slice(0, base.indexOf("/")) : base);
  // `…|meeting:<id>`: a meeting opens where a session would (Alex, 8 Dec).
  const meetingId = rawPane?.startsWith("meeting:") ? rawPane.slice(8) : null;
  // `…|doc:<vault path>`: a document of the Bereich (its "Dokumente") opens in the viewer there.
  const docPath = rawPane?.startsWith("doc:") ? decodeURIComponent(rawPane.slice(4)) : null;
  const paneId = meetingId || docPath || besideList ? null : rawPane;
  const sessionId = view.startsWith("session:") ? view.slice(8) : paneId;
  // `bereich:<id>/<project>`: the Bereich narrowed to one project (list and side column).
  // `bereich:<id>/<project>/einstellungen`: the project's settings; `…/direkt`: its own list although its coordinator is on.
  const projPath = base.startsWith("bereich:") && base.includes("/") ? base.slice(base.indexOf("/") + 1).split("/") : null;
  const projectFilter = projPath ? decodeURIComponent(projPath[0]) : null;
  const projectSub = projPath?.[1] === "einstellungen" || projPath?.[1] === "direkt" ? projPath[1] : null;
  const areaBase = (projectFilter ? base.slice(0, base.indexOf("/")) : base) as View;
  const session = sessionId ? sessions.find((s) => s.id === sessionId) : undefined;
  // A "Jeff fragen" chat from a search or a jeff:// link: opened, it becomes a session (server/asks). Any other unknown
  // id stays unknown.
  const askId = sessionsLoaded && !session && sessionId?.startsWith("hermes~") ? sessionId.slice(7) : null;
  useEffect(() => void (askId && openAsk(askId).catch(() => {})), [askId]);
  const curArea = areaBase.startsWith("bereich:") ? areaBase.slice(8) : (session?.area ?? null);
  const area = areas.find((a) => a.id === curArea);
  const settingsArea = settingsFor ? areas.find((a) => a.id === settingsFor) : undefined;
  // The open project (its coordinator on or off, Coordinator.tsx).
  const openProject = useProjects(projectFilter && curArea ? curArea : "")?.projects.find((p) => p.id === projectFilter);
  const projectsOf = useProjectsOf(areas.map((a) => a.id));
  const coordOf = (a: string, p: string) => projectsOf(a)?.find((x) => x.id === p && x.coordinator && !x.closed);
  // The session he came from, for the project's way back; carried on inside the project and to the next one.
  const fromId = sessionId ?? (projectFilter ? ((history.state as { from?: string } | null)?.from ?? null) : null);
  const fromS = !sessionId && fromId ? sessions.find((s) => s.id === fromId) : undefined;
  /** To a project from anywhere (Alex, 29 Dec): its coordinator, without one its page. With something open beside the
   *  list the coordinator opens there and the list stays. */
  const toProject = (a: string, p: string) => setView(`bereich:${a}/${encodeURIComponent(p)}${rawPane && coordOf(a, p) ? "|koordinator" : ""}` as View, fromId);
  // A session opened from a coordinator keeps that project in its address for the way back; its own project is the place.
  const placeId = session && curArea ? session.project : projectFilter;
  const placeProject = placeId && curArea ? (projectsOf(curArea)?.find((p) => p.id === placeId)?.name ?? placeId) : null;
  // A call with Jeff tells him where Alex is, with every hand-off (lib/place.ts): the place only, no content.
  setPlace({ page: pageName(base, area?.name), project: placeProject, session: session ? { id: session.id, title: session.title } : null, meeting: meetingId, doc: docPath });
  const key = area ? area.id : "global";

  // Light or dark, ground tint, background and surfaces for this place, after the readability guard.
  const look = lookOf(key);
  const has = !!bgSource(key);
  const gd = has ? guardOf(key) : undefined;
  let dark = look.dark;
  let ground = look.ground ?? (area ? (dark ? area.groundDark : area.ground) : dark ? DARK_GROUND : GLOBAL_GROUND);
  if (gd?.flip) {
    dark = !dark;
    ground = (dark ? DARK_TINTS : LIGHT_TINTS)[0];
  }
  const surf = has ? look.surf : "solid";
  const op0 = surf === "glass" ? look.op / 100 : surf === "clear" ? 0 : SOLID_VEIL;
  useEffect(() => {
    document.body.classList.toggle("rd-dark", dark);
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    void shell()?.setTheme(dark ? "dark" : "light");
  }, [dark]);
  useEffect(() => {
    document.body.style.background = has ? "#000" : ground;
  }, [ground, has]);

  // The Eingang: waiting sessions and mail that needs Alex (the server's one rule), plus done items whose
  // source has moved on (kept so they can be looked at and reopened).
  const ein = useEin();
  const readV = useSyncExternalStore(readHold.subscribe, readHold.version);
  const areaOfBox = (box: string) => boxes.find((b) => b.id === box)?.area;
  const items = useMemo(() => {
    // A session started from an item speaks through that item ("In Arbeit", "Braucht dich"), not as its own.
    const linked = new Set(Object.values(ein.items).flatMap((x) => [x.work?.session, x.lastSession]).filter(Boolean));
    // A plain answer Alex has read is not in the Eingang (lib/readState.ts); one he has open keeps its card until he leaves.
    const real = [...sessions.filter((x) => !linked.has(x.id) && !isReadAnswer(inboxView(x))).map(fromSession), ...mail.items.map((t) => fromMail(t, t.area ?? areaOfBox(t.box))), ...due.map(fromReminder), ...(wa?.chats ?? []).filter((c) => isOpen(c) && !c.archived && !c.muted).map(fromWaChat), ...buzzIn.map(fromBuzz), ...ops.days.map(fromLearned), ...ops.proposals.map(fromProposal), ...waOut.filter((o) => o.status === "pending").map(fromWaOutbox)].filter((x): x is Item => !!x);
    const all = real.sort((a, b) => b.since - a.since);
    const ids = new Set(all.map((x) => x.id));
    for (const [id, s] of Object.entries(ein.items)) if (s.snap && (s.done || s.work) && !ids.has(id)) all.push(s.snap);
    // Done longer than Erledigt lists (two days): neither open nor done, even while its source still has it.
    const now = Date.now();
    return all.filter((x) => !doneOld(ein.items[x.id], now));
  }, [sessions, mail.items, ein.items, boxes, due, wa, buzzIn, ops, waOut, readV]);
  const openItem = (it: Item) => {
    const o = it.open;
    const n = Date.now();
    if (!o) return info("Dazu gibt es kein Original zum Öffnen.");
    if (o.to === "mail") (setMailFocus({ box: o.box, thread: o.thread, n }), setView("mail"));
    else if (o.to === "buzz") (setBuzzFocus({ c: o.c, ch: o.ch, root: o.root, id: o.id, n }), setView("buzz"));
    else if (o.to === "chat") (setWaFocus({ chat: o.wa, id: o.id, n }), setView("whatsapp"));
    else if (o.to === "session") setView(`session:${o.id}`);
    else if (o.to === "url") window.open(o.url, "_blank", "noreferrer");
    else info("Dafür hat Jeff noch keine Seite.");
  };

  // Fokus on one item; "In Arbeit" follows its session and brings the item back when it needs Alex or is done.
  const [focus, setFocus] = useState<string | null>(null);
  const focusItem = focus ? items.find((x) => x.id === focus) : undefined;
  const openFocus = (id: string, conf?: boolean) => {
    const s = stOf(id);
    if (s.done || (s.work && !s.work.need)) return;
    const it = items.find((x) => x.id === id);
    if (conf && it && !s.fx?.conf) setConf(id, { title: it.title.replace(/ (ist fällig|wartet auf deine Entscheidung|ist bereit.*)$/, ""), area: it.area ?? areas[0]?.id });
    setFocus(id);
  };
  const fokusAct = (it: Item, kind: "act" | "done" | "later") => {
    if (kind === "act" && it.opens) return openItem(it);
    if (it.body.k === "decision") {
      const opt = stOf(it.id).opt ?? null;
      if (kind === "act" && opt == null) return;
      if (kind === "done" && opt != null) kind = "act";
    }
    act(it, kind);
  };
  const started = (it: Item, sid: string, a: string | undefined, title: string) => {
    patch(it.id, { work: { session: sid, area: a, title, t0: Date.now() }, snap: it });
    const ar = areas.find((x) => x.id === a);
    notice({
      id: it.id,
      kind: "work",
      text: `Session gestartet in ${ar?.name ?? "einem Bereich"}.`,
      link: { label: "Öffnen", run: () => setView(`session:${sid}`) },
      onUndo: () => {
        void stopSession(sid).catch(() => {});
        patch(it.id, { work: undefined });
      },
    });
  };
  useEffect(() => {
    // The server keeps which item a session works on, so "In Arbeit" shows on every device, also on one
    // that did not start the session.
    for (const ses of sessions) {
      if (!ses.item || (ses.state !== "running" && ses.state !== "waiting" && ses.state !== "replied")) continue;
      const s = stOf(ses.item);
      if (s.done || s.work?.session === ses.id) continue;
      patch(ses.item, { work: { session: ses.id, area: ses.area ?? undefined, title: ses.title, t0: ses.createdAt, need: ses.state === "waiting" || ses.state === "replied" }, wdone: false });
    }
    for (const [id, s] of Object.entries(ein.items)) {
      const w = s.work;
      if (!w?.session || s.done) continue;
      const ses = sessions.find((x) => x.id === w.session);
      if (!ses) continue;
      const need = ses.state === "waiting" || ses.state === "replied";
      if (ses.state === "done" || ses.state === "failed") {
        patch(id, { work: undefined, wdone: true, lastSession: w.session });
        const it = items.find((x) => x.id === id);
        notice({ id, kind: "info", noUndo: true, jeff: true, text: `${ws.agent.name} hat geantwortet: ${(it?.title ?? w.title).replace(/ (ist fällig|wartet auf deine Entscheidung)$/, "")}.`, link: { label: "Ansehen", run: () => setView("eingang") } });
      } else if (need !== !!w.need) patch(id, { work: { ...w, need } });
    }
  }, [sessions]);

  // A Buzz card put away in the Eingang counts as read in Buzz too (after the undo window): the DM, or the
  // thread the mention is in. Read anywhere else (Buzz Desktop, the phone, Jeff's Buzz page) removes the card.
  useEffect(() => {
    const ids = items.filter((x) => x.id.startsWith("buzz:") && ein.items[x.id]?.done && x.open?.to === "buzz");
    if (!ids.length) return;
    const t = setTimeout(() => {
      for (const it of ids) {
        const o = it.open as { to: "buzz"; c: string; ch: string; root?: string; id?: string };
        const dm = it.body.k === "chat" && it.body.dm;
        void buzzRead(o.c, dm ? { channel: o.ch } : { root: o.root ?? o.id }).catch(() => {});
      }
    }, 10_000);
    return () => clearTimeout(t);
  }, [ein.items, items]);

  // A reminder marked done in the Eingang leaves the server's list once the undo window has passed.
  useEffect(() => {
    const ids = due.filter((r) => ein.items[`remind:${r.id}:${r.due}`]?.done).map((r) => r.id);
    if (!ids.length) return;
    const t = setTimeout(() => ids.forEach((id) => void reminderDone(id).catch(() => {})), 10_000);
    return () => clearTimeout(t);
  }, [ein.items, due]);

  const fromEingang = new Set(Object.values(ein.items).flatMap((x) => [x.work?.session, x.lastSession]).filter((x): x is string => !!x));
  const originOf = (sid: string) => {
    const e = Object.entries(ein.items).find(([, x]) => x.work?.session === sid || x.lastSession === sid);
    return e ? (items.find((x) => x.id === e[0]) ?? e[1].snap) : undefined;
  };

  const running = new Set(sessions.filter((s) => s.state === "running" && s.area).map((s) => s.area!));
  // The rail's blue dot is the same "braucht dich" as the session tree's (lib/homeStatus.ts), not every new answer.
  const waiting = new Set(sessions.filter((s) => !s.archived && !s.side && s.area && ownKind(s).k === "need").map((s) => s.area!));
  // The one count (rail badge, greeting): open items that need Alex, the same rule as the Eingang's list.
  const needItems = items.filter((x) => {
    const s = ein.items[x.id];
    return !x.auto && !s?.done && !s?.later && !(s?.work && !s.work.need && !s.work.finished);
  });
  const need = needItems.length;
  // Jeff's pose: needs you, works, or a short "done" hop when the count goes down.
  const works = Object.values(ein.items).filter((x) => x.work && !x.done);
  const [hop, setHop] = useState(0);
  const lastNeed = useRef(-1);
  const baseMode: JeffMode = works.some((x) => x.work!.need) || sessions.some((s) => (s.state === "waiting" || s.state === "replied") && !s.archived && !s.side) ? "need" : works.length || sessions.some((s) => s.state === "running") ? "work" : "idle";
  const jeffMode: JeffMode = Date.now() - hop < 2600 && baseMode === "idle" ? "done" : baseMode;
  useEffect(() => {
    if (lastNeed.current >= 0 && need < lastNeed.current) {
      setHop(Date.now());
      const t = setTimeout(() => setHop(0), 2700);
      lastNeed.current = need;
      return () => clearTimeout(t);
    }
    lastNeed.current = need;
  }, [need]);
  // Notifications (PRODUCT.md "Benachrichtigungen"): the server decides what to tell, for the Mac and the iPhone
  // alike (server/notify). The page reports the open Eingang items that are not sessions (new ones become
  // notices), where Alex is (in front, which session open, the count for the badges), and shows the notices.
  const needKey = needItems.map((x) => x.id).join("|");
  useEffect(() => {
    const t = setTimeout(() => void post("/api/notify/items", { items: needItems.map(reportItem).filter(Boolean) }).catch(() => {}), 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needKey]);
  const here = useRef({ session: sessionId, need });
  here.current = { session: sessionId, need };
  useEffect(() => {
    const device = shell() ? "mac" : "web";
    const say = () => void post("/api/notify/presence", { device, fg: document.visibilityState === "visible" && document.hasFocus(), session: here.current.session ?? null, need: here.current.need }).catch(() => {});
    say();
    const tick = setInterval(say, 60_000);
    const evs = ["focus", "blur"] as const;
    evs.forEach((e) => window.addEventListener(e, say));
    document.addEventListener("visibilitychange", say);
    const off = onLive("live.open", say);
    return () => (clearInterval(tick), evs.forEach((e) => window.removeEventListener(e, say)), document.removeEventListener("visibilitychange", say), off());
  }, [sessionId, need]);
  // The Dock badge is the rail badge's number (0 = none).
  useEffect(() => void shell()?.setBadge?.(need), [need]);
  // A click on a notice: the window is in front already (the shell did that); go to the session or the item.
  const openNotice = useRef<(t: Notice["target"], kinds?: Notice["kinds"]) => void>(() => {});
  openNotice.current = (t, kinds) => {
    const r = routeOf(t, kinds);
    if (r.to === "session") return toSession(r.id);
    if (r.to === "item") {
      setView("eingang");
      if (items.some((x) => x.id === r.id)) openFocus(r.id);
      return;
    }
    setView((VIEWS.test(r.view) ? r.view : "jeff") as View);
  };
  useEffect(() => {
    const sh = shell();
    if (!sh) return;
    const kindsOf = new Map<string, Notice["kinds"]>();
    const off = onLive("notify", (e) => {
      const n = e.notice as Notice;
      // A test notice (POST /api/notify/test) shows even in front: it is how macOS first asks for permission.
      if (!n || (!e.test && !shouldShow(n, { focused: document.visibilityState === "visible" && document.hasFocus(), openSession: here.current.session ?? null }))) return;
      kindsOf.set(JSON.stringify(n.target), n.kinds);
      void sh.notify(n.title, n.body, { subtitle: n.subtitle, target: n.target, id: n.id, sound: n.sound, act: n.act });
    });
    const offOpen = sh.onNotifyOpen?.((t) => openNotice.current(t ?? {}, kindsOf.get(JSON.stringify(t ?? {}))));
    // A notice that is over (answered here or on the iPhone, seen, done) goes away by itself: the server lists the
    // ones still open, the shell closes the rest. Again after a reconnect, which may have missed a list.
    const sync = () => void get<{ ids: string[] }>("/api/notify/open").then((r) => sh.syncNotify?.(r.ids), () => {});
    const offSync = onLive("notify.open", (e) => void sh.syncNotify?.((e.ids as string[]) ?? []));
    const offRe = onLive("live.open", sync);
    sync();
    return () => (off(), offOpen?.(), offSync(), offRe());
  }, []);

  // What Jeff checked for the Eingang, so an empty Eingang says why it is empty.
  const mailLine = !mailKnown ? "wird geladen" : mailKnown === "down" && !boxes.length ? "nicht erreichbar" : !boxes.length ? "kein Postfach eingerichtet" : boxes.some((b) => b.error) ? "Fehler beim Abrufen" : boxes.every((b) => b.ready) ? `${boxes.length === 1 ? "1 Postfach" : `${boxes.length} Postfächer`} aktuell` : "wird gerade abgerufen";
  const buzzOn = !!buzz?.communities.some((c) => c.online);
  const sources = (
    <div className="rd-srcs" aria-label="Quellen">
      <span data-tip={boxes.map((b) => b.label).join(", ") || undefined}>
        <Logo k="gmail" size={18} /> Mail · {mailLine}
        <Dot kind={boxes.length && boxes.every((b) => b.ready && !b.error) ? "g" : boxes.some((b) => b.error) ? "r" : undefined} />
      </span>
      <span>
        <Logo k="buzz" size={18} /> Buzz · {buzz?.keyMissing ? "kein Schlüssel" : buzzOn ? "verbunden" : "nicht verbunden"}
        <Dot kind={buzzOn ? "g" : "r"} />
      </span>
      <span>
        <Logo k="jeff" size={18} /> {ws.agent.name} · {hermesOn ? "bereit" : hermesOn === false ? "Hermes nicht erreichbar" : "…"}
        <Dot kind={hermesOn ? "g" : hermesOn === false ? "r" : undefined} />
      </span>
    </div>
  );
  // A row in Jeff's answer (::view, ::browser) leads to its page: the Buzz channel or thread, the mail
  // list, or the page in Jeff's browser.
  const jump = async (j: Jump) => {
    const n = Date.now();
    if (j.to === "session") return toSession(j.id);
    // A browser tab from a session's pane, handed over to the Browser page (it is already the active tab).
    if (j.to === "browser") return setView("browser");
    if (j.to === "url") {
      const sh = shell();
      if (!sh) return void window.open(j.url, "_blank", "noreferrer");
      await sh.browser.open(j.url);
      return setView("browser");
    }
    if (j.to === "mail") return (setMailFocus({ box: "all", n }), setView("mail"));
    const name = j.channel.toLowerCase().replace(/^#/, "");
    const all = await buzzChannels().catch(() => []);
    for (const c of all) {
      const ch = c.channels.find((x) => x.id === j.channel || x.name.toLowerCase().replace(/^[#!]+/, "") === name.replace(/^!+/, "") || x.name.toLowerCase() === name);
      if (ch) return (setBuzzFocus({ c: c.community, ch: ch.id, root: j.thread && /^[0-9a-f]{64}$/.test(j.thread) ? j.thread : undefined, n }), setView("buzz"));
    }
    info(`Den Buzz-Kanal #${j.channel} kennt Jeff nicht.`);
  };
  const openThreadInBuzz = (x: { buzz?: { community: string; channel: string; root: string } | null }) => {
    if (!x.buzz) return;
    setBuzzFocus({ c: x.buzz.community, ch: x.buzz.channel, root: x.buzz.root, n: Date.now() });
    setView("buzz");
  };
  /** A coordinator's conversation opens in its own view on every way (list, card, notice, link); true = it did. */
  const toCoord = (s: (typeof sessions)[number] | undefined, replace?: boolean): boolean => {
    if (!s?.coordinator || !s.area || !coordOf(s.area, s.coordinator)) return false;
    setView(`bereich:${s.area}/${encodeURIComponent(s.coordinator)}${rawPane ? "|koordinator" : ""}` as View, fromId === s.id ? null : fromId, replace);
    return true;
  };
  // A session always opens in its Bereich, beside the list; only a session Jeff does not know opens alone.
  // Opened from a project (its coordinator or its page) it keeps the project in its address: its way back leads there.
  const toSession = (id: string, o: { replace?: boolean; leave?: boolean } = {}) => {
    const s0 = sessions.find((x) => x.id === id);
    // A side question opens in the pane beside its session (SessionPane.tsx), not on its own.
    const up = s0?.side && s0.parent ? sessions.find((x) => x.id === s0.parent) : undefined;
    if (up) openBtwOf(up.id, s0!.id);
    const s = up ?? s0;
    if (up) id = up.id;
    // A coordinator's conversation has one place, the project's (Coordinator.tsx).
    if (toCoord(s, o.replace)) return;
    const keep = !o.leave && projectFilter && s?.area === curArea ? `/${encodeURIComponent(projectFilter)}` : "";
    if (s?.area && areas.some((a) => a.id === s.area)) return setView(`bereich:${s.area}${keep}|${id}`, null, o.replace);
    setView(s ? `jeff|${id}` : `session:${id}`, null, o.replace);
  };
  // A link or an Eingang item that opens a session by id lands beside its Bereich too, once Jeff knows it.
  useEffect(() => {
    if (view.startsWith("session:") && session) toSession(session.id, { replace: true });
    else if (paneId) toCoord(session, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, session?.id, !!(session?.coordinator && session.area && coordOf(session.area, session.coordinator))]);
  // The navigation form, per device (lib/navMode.ts): the collapsed rail on the left or the navbar on top.
  const topbar = useNavMode() === "top";
  useEffect(() => void shell()?.setNav?.(topbar ? "top" : "left"), [topbar]);
  // The navbar's switch for the side column, per device.
  const [sideOff, setSideOffState] = useState(() => {
    try {
      return localStorage.getItem("jeff.side.off") === "1";
    } catch {
      return false;
    }
  });
  const setSideOff = (f: (x: boolean) => boolean) =>
    setSideOffState((x) => {
      const n = f(x);
      try {
        localStorage.setItem("jeff.side.off", n ? "1" : "0");
      } catch {
        /* not remembered */
      }
      return n;
    });
  // The context column beside Jeff and a Bereich (lib/navMode.ts `sideShown`): from 1101px beside the middle while the
  // switch is on; narrower, closed until the switch opens it as a sheet from the right (not remembered; closed again
  // when the width or the page changes). The switch looks on exactly while the column is visible.
  const wide = useMedia(`(min-width: ${SIDE_MIN_WIDTH}px)`);
  const mid = useMedia(`(min-width: ${COORD_SIDE_MIN_WIDTH}px)`);
  const [sheet, setSheet] = useState(false);
  const browserRoom = useMedia(`(min-width: ${COORD_SIDE_BROWSER_MIN_WIDTH}px)`);
  const tightBrowser = usePaneOpen() && !browserRoom;
  useEffect(() => setSheet(false), [wide, mid, base, tightBrowser]);
  const ctxPage = !paneId && !meetingId && !docPath && (base === "jeff" || base.startsWith("bereich:"));
  // A project with its coordinator on: its column belongs to the view (lib/navMode.ts coordSideShown), on by default,
  // with its own remembered choice; an old "off" for the other pages does not hide it.
  const coordPage = ctxPage && !!projectFilter && !!openProject?.coordinator && !openProject.closed && !projectSub;
  const [coordOff, setCoordOffState] = useState(() => {
    try {
      return localStorage.getItem("jeff.side.coord.off") === "1";
    } catch {
      return false;
    }
  });
  const setCoordOff = (n: boolean) => {
    setCoordOffState(n);
    try {
      localStorage.setItem("jeff.side.coord.off", n ? "1" : "0");
    } catch {
      /* not remembered */
    }
  };
  // Beside the open browser there may be no room for it: then it is parked (hidden, its tab stays) until that closes.
  // Beside the list it needs as much as beside the browser.
  const coordBeside = mid && !tightBrowser && (!besideList || browserRoom);
  const coordParked = coordPage && mid && tightBrowser && !coordOff;
  const ctxShow = coordPage ? coordSideShown(coordBeside ? COORD_SIDE_MIN_WIDTH : 0, coordOff, sheet) : ctxPage ? sideShown(wide ? SIDE_MIN_WIDTH : 0, topbar, sideOff, sheet) : null;
  /** Opens the coordinator's column (the head's "Sessions und Kontext"): beside it when there is room, else the sheet. */
  const openCoordSide = () => (coordBeside ? setCoordOff(false) : setSheet(true));
  const colShown = ctxShow === "column";
  /** Beside the page Alex is on (its address stays); a coordinator in its own view. */
  const openBeside = (id: string) => {
    if (!toCoord(sessions.find((x) => x.id === id))) setView(`${base}|${id}` as View);
  };
  const coordHere = !!openProject?.coordinator && !openProject.closed;
  // Closing a session goes back to where it was opened from: a coordinator stands beside the list again.
  const closePane = () => setView((paneId && coordHere && !projectSub ? `${base}|koordinator` : base) as View);
  const pane = docPath ? (
    <div className="rd-doc-pane">
      <DocView key={docPath} path={docPath} src={fileUrl(docPath)} download={`${fileUrl(docPath)}&download=1`} onClose={() => setView(base)} onLink={(url) => jump({ to: "url", url })} />
    </div>
  ) : meetingId && area ? (
    <MeetingView key={meetingId} id={meetingId} area={area} areas={areas} onArea={(a) => setView(`bereich:${a}|meeting:${meetingId}` as View)} sessions={sessions} agent={ws.agent.name} onClose={() => setView(base)} onSession={openBeside} onMeeting={(id) => setView(`${base}|meeting:${id}` as View)} onProject={(p) => setView(`${areaBase}${p ? `/${encodeURIComponent(p)}` : ""}` as View)} />
  ) : paneId ? (
    <SessionView all={sessions} onSession={toSession} key={paneId} id={paneId} known={session} areas={areas} menuAreas={[jeffArea, ...areas]} onBuzz={openThreadInBuzz} onJump={jump} agent={ws.agent.name} origin={originOf(paneId)} onArea={(id) => setView(`bereich:${id}`)} onOrigin={() => setView("eingang")} onClose={closePane} onProject={toProject} backTo={base === "jeff" ? jeffArea : openProject && area ? { ...area, name: coordHere && !projectSub ? `Koordinator ${openProject.name}` : openProject.name } : area} />
  ) : null;
  // With something open beside it, the list is the one session tree (DESIGN.md "Hierarchie"): the same on every
  // way in and after every switch, kept mounted across Bereiche (one key), so its held order stays.
  const treeMenu = useContextMenu();
  const openInTree = (id: string) => {
    const k = sessions.find((x) => x.id === id);
    if (k?.side && k.parent && sessions.some((x) => x.id === k.parent)) return openBtwOf(k.parent, k.id), toSession(k.parent);
    toSession(id);
  };
  // In a Bereich only that Bereich (its projects are the lines); on Jeff's page every Bereich. Under it the same
  // start composer as on the Bereich page (Bereich.tsx StartComposer).
  const tree = (a: AreaLook) => (
    <div key="tree" className="rd-pad rd-narrow st-pad">
      <div className="st-top">
        <span className="st-top-t">{a.id ? a.name : "Alle Bereiche"}</span>
        <button type="button" className="st-new" onClick={() => setView(coordHere ? areaBase : base)} data-tip="Neue Session (im Bereich)" aria-label="Neue Session">
          <Icon name="plus" size={14} />
        </button>
      </div>
      <div className="rd-bscroll nl-scroll">
        <SessionTree all={sessions} areas={areas} scope={a.id || null} open={paneId} project={besideList && projectFilter ? { area: a.id, id: projectFilter } : null} onProject={toProject} onOpen={openInTree} onMenu={(e, s) => treeMenu.show(e, sessionMenu(s, { areas: [jeffArea, ...areas], onOpen: () => openInTree(s.id) }))} onNew={(a, p) => setView((a ? `bereich:${a}${p ? `/${encodeURIComponent(p)}${coordOf(a, p) ? "/direkt" : ""}` : ""}` : "jeff") as View)} tip={activeTip} />
      </div>
      {treeMenu.node}
      <StartComposer key={a.id} area={a} areas={[jeffArea, ...areas]} sessions={sessions} agent={ws.agent.name} project={projectFilter} onSession={(id) => toSession(id)} narrow origin={paneId} />
    </div>
  );
  // Beside Jeff and a Bereich (no session open): the context column. With a session open, the session has its own.
  const inArea = (a: AreaLook) => {
    // A project with its coordinator on (Coordinator.tsx): its conversation in the middle, Sessions and Kontext on the
    // right; `…/direkt` its own list as before, `…/einstellungen` its settings.
    const proj = a.id && a.id === curArea ? openProject : undefined;
    const coordOn = !!proj?.coordinator && !proj.closed;
    const toProj = (sub?: string) => projectFilter && setView(`${areaBase}/${encodeURIComponent(projectFilter)}${sub ? `/${sub}` : ""}${besideList && sub !== "direkt" ? "|koordinator" : ""}` as View, fromId);
    const from = fromS ? { title: fromS.title, run: () => toSession(fromS.id, { leave: true }) } : null;
    const openSession = (id: string) => toSession(id);
    const coordView = coordOn && !projectSub;
    const ctxSide = (artifacts = true) => (
        <KontextSide
          artifacts={artifacts}
          sessions={sessions}
          onArtifact={(x) => jump({ to: "url", url: x.url, title: x.title })}
          key={"ctx-" + a.id}
          area={a.id}
          areaName={a.name}
          project={projectFilter}
          onMeeting={(id) => setView(`${base}|meeting:${id}` as View)}
          onDoc={(path) => setView(`${base}|doc:${encodeURIComponent(path)}` as View)}
          need={needItems.filter((x) => !a.id || x.area === a.id)}
          lean={!!a.id}
          fertig={a.id && !projectFilter ? bereichModel(sessions, a.id, null).fertig : undefined}
          onSession={openBeside}
          menuOf={(s) => sessionMenu(s, { areas: [jeffArea, ...areas], onOpen: () => openBeside(s.id) })}
          onItem={(it) => (setView("eingang"), openFocus(it.id))}
          onEingang={() => setView("eingang")}
        />
    );
    const side = (parked = false) =>
      coordView && proj ? (
        <CoordSide key={"cs-" + proj.id} parked={parked} area={a.id} project={proj} sessions={sessions} kontext={ctxSide(false)} onArtifact={(x, beside) => (shell() && beside ? (setSheet(false), openUrlBeside(beside, x.url)) : jump({ to: "url", url: x.url, title: x.title }))} onSession={openSession} menuOf={(s) => sessionMenu(s, { areas: [jeffArea, ...areas], onOpen: () => openSession(s.id) })} />
      ) : (
        ctxSide()
      );
    const back = () => setView(areaBase);
    const settings = projectSub === "einstellungen";
    // A project with its coordinator on: its settings or its conversation, on the whole page or beside the list.
    const project =
      projectSub === "einstellungen" && proj ? (
        <ProjectSettings key={"set-" + proj.id} area={a} project={proj} menu={[{ label: `Alle Projekte in ${a.name}`, icon: "left", run: back }]} onBack={() => toProj()} onOpenPage={(path) => setView(`${base}|doc:${encodeURIComponent(path)}` as View)} />
      ) : coordView && proj ? (
        <CoordinatorView key={"co-" + proj.id} area={a} areas={areas} project={proj} sessions={sessions} agent={ws.agent.name} from={from} onBack={back} onSettings={() => toProj("einstellungen")} onDirect={() => toProj("direkt")} onSession={openSession} onJump={jump} onOpenSide={ctxShow ? undefined : openCoordSide} />
      ) : null;
    const beside = pane ?? (besideList ? project : null);
    return (
    <div className={"rd-withside" + (pane ? "" : " side")}>
    <ThreadSplit
      pane={beside}
      need={beside ? needRows(sessions, a.id || null).length : 0}
      className={beside ? "with-tree" : undefined}
      onClose={() => (pane ? closePane() : settings ? toProj() : from ? from.run() : back())}
      list={
        beside ? tree(a) : project ?? <Bereich
          key={a.id}
          area={a}
          areas={[jeffArea, ...areas]}
          onBuzz={openThreadInBuzz}
          sessions={sessions}
          agent={ws.agent.name}
          fromEingang={fromEingang}
          open={paneId}
          openMeeting={meetingId}
          project={projectFilter}
          onProject={(p) => setView(`${areaBase}${p ? `/${encodeURIComponent(p)}` : ""}${rawPane && !besideList ? `|${rawPane}` : ""}` as View)}
          from={from}
          onSession={(id) => {
            // A side question opens in the pane beside its session (SessionPane.tsx), not on its own.
            const k = sessions.find((x) => x.id === id);
            if (k?.side && k.parent && sessions.some((x) => x.id === k.parent)) return openBtwOf(k.parent, k.id), setView(`${base}|${k.parent}` as View);
            openBeside(id);
          }}
          onMeeting={(id) => setView(`${base}|meeting:${id}` as View)}
          onSettings={a.id ? (p) => setView(`${areaBase}/${encodeURIComponent(p)}/einstellungen` as View) : undefined}
          direct={coordOn && projectSub === "direkt"}
        />
      }
    />
      {(ctxShow === "column" || coordParked) && side(coordParked)}
      {ctxShow === "sheet" && <SideSheet onClose={() => setSheet(false)}>{side()}</SideSheet>}
    </div>
    );
  };
  const page = (() => {
    if (view === "bauteile") return <Bauteile />;
    if (base === "jeff") return inArea(jeffArea);
    if (view === "eingang")
      return (
        <Eingang
          items={items}
          areas={areas}
          user={ws.user.name}
          agent={ws.agent.name}
          jeffMode={jeffMode}
          running={sessions.filter((s) => s.state === "running" && !s.ghost).length}
          onOpen={openItem}
          onSession={toSession}
          onArea={(id) => setView(`bereich:${id}`)}
          onFocus={openFocus}
          quiet={mail.quiet}
          sources={sources}
          onQuiet={() => (setMailFocus({ box: "all", n: Date.now() }), setView("mail"))}
          focusOn={!!focusItem}
          focus={focusItem && <Fokus key={focusItem.id} it={focusItem} areas={areas} user={ws.user.name} agent={ws.agent.name} onClose={() => setFocus(null)} onAct={fokusAct} onOpen={openItem} onSession={toSession} onArea={(id) => setView(`bereich:${id}`)} onStarted={started} onJump={jump} />}
          workCard={(it, s) => <WorkCard it={it} s={s} session={sessions.find((x) => x.id === s.work?.session)} areas={areas} agent={ws.agent.name} onSession={toSession} onAct={(k) => act(it, k)} />}
        />
      );
    if (base.startsWith("bereich:"))
      return area ? (
        inArea(area)
      ) : (
        <div className="rd-empty">
          <p>Diesen Bereich gibt es nicht mehr.</p>
        </div>
      );
    if (view.startsWith("session:") && sessionId) return <SessionView all={sessions} onSession={toSession} key={sessionId} id={sessionId} known={session} areas={areas} onJump={jump} agent={ws.agent.name} origin={originOf(sessionId)} onArea={(id) => setView(`bereich:${id}`)} onProject={toProject} onOrigin={() => setView("eingang")} />;
    if (view === "buzz") return <BuzzPage
          focus={buzzFocus}
          agent={ws.agent.name}
          session={(id, close) => <SessionView all={sessions} onSession={toSession} key={id} id={id} known={sessions.find((x) => x.id === id)} areas={areas} onJump={jump} agent={ws.agent.name} origin={originOf(id)} onArea={(a) => setView(`bereich:${a}`)} onProject={toProject} onOrigin={() => setView("eingang")} onClose={close} backTo={{ name: "Buzz" }} />}
        />;
    if (view === "mail") return <MailPage focus={mailFocus} />;
    if (view === "whatsapp") return <WhatsAppPage focus={waFocus} />;
    if (view === "browser") return <BrowserPage onNotice={(t) => info(t)} />;
    if (view === "heute")
      return (
        <HeutePage
          areas={areas}
          agent={ws.agent.name}
          onSession={toSession}
          onEingang={() => setView("eingang")}
          onSpeak={() => void callJeff()}
          onWhatsApp={(chat, text) => {
            // Open the chat; its composer takes the text through its own restore event (empty field only). Never sent.
            setWaFocus({ chat, n: Date.now() });
            setView("whatsapp");
            if (text) for (const ms of [300, 900, 2000]) setTimeout(() => window.dispatchEvent(new CustomEvent("jeff-wa-restore", { detail: { id: "heute", place: chat, text } })), ms);
          }}
        />
      );
    if (view === "kalender") return <KalenderPage onSession={toSession} onView={(v) => VIEWS.test(v) && setView(v as View)} />;
    return null;
  })();

  // Fokusmodus (Dia's focus mode, DESIGN.md "Navigation"): ⌘⇧F hides rail or navbar and the side columns, the
  // content takes the whole window. Per device (localStorage). The left window edge brings the navigation back
  // as an overlay (CSS :hover, no layout jump); ⌘⇧F again or Esc (when nothing else wants Esc) leaves it.
  const zen = useFocusMode();
  const zenHint = useFocusHint();
  useEffect(() => {
    if (!zenHint) return;
    const t = window.setTimeout(endFocusHint, 5000);
    return () => window.clearTimeout(t);
  }, [zenHint]);
  // The Mac app hides its traffic lights while the mode is on (app/main.cjs "shell:focus").
  useEffect(() => void shell()?.setFocusMode?.(zen), [zen]);
  useEffect(() => {
    // In the Mac app the menu's accelerator sends "focus"; a tab (or an app build without that menu item) uses the key.
    const off = shell()?.onKey((k) => k === "focus" && toggleFocusMode());
    const native = !!shell()?.setFocusMode;
    const key = (e: KeyboardEvent) => {
      if (!native && (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") return e.preventDefault(), toggleFocusMode();
    };
    window.addEventListener("keydown", key);
    return () => (off?.(), window.removeEventListener("keydown", key));
  }, []);
  const escFree = useRef(true);
  escFree.current = !pane && !docOver && !looksOpen && !settingsFor;
  useEffect(() => {
    if (!zen) return;
    const key = (e: KeyboardEvent) => {
      // A menu, a dialog, an open pane or anything that handled Esc itself goes first.
      if (e.key !== "Escape" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !escFree.current) return;
      if (document.querySelector("[role=menu], [role=dialog], .rd-split.open")) return;
      setFocusMode(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [zen]);
  const sums: Record<string, AreaSum> = {};
  for (const s of sessions) {
    if (s.archived || s.side || !s.area) continue;
    const k = ownKind(s).k;
    const x = (sums[s.area] ??= { need: 0, run: 0 });
    if (k === "need") x.need++;
    else if (k === "run") x.run++;
  }
  const cls = ["rd", "rd-root", zen && "focus", topbar && "with-tb", topbar && sideOff && "no-side", dark && "dark", has && "hasbg", surf === "glass" && "surf-glass", surf === "clear" && "surf-clear"].filter(Boolean).join(" ");
  const style = { "--ground": ground, "--gop": String(gd ? Math.max(op0, gd.op) : op0), "--gblur": (surf === "glass" ? look.gblur : 0) + "px", "--fblur": (surf === "glass" ? Math.max(12, look.gblur) : 20) + "px" } as CSSProperties;
  const slots = useMemo<RedesignSlots>(() => ({ on: true, jeff: (z, k) => <JeffAvatar k={"slot-" + k} size={z} mode={jeffMode} /> }), [jeffMode]);
  const mailCount = mail.items.filter((t) => t.unread).length;

  return (
    <RedesignCtx.Provider value={slots}>
      <Background k={key} ground={ground} areaColor={area?.color} stage={() => stageRef.current} sig={JSON.stringify(lookState.looks[key] ?? null) + (lookState.media[key]?.url ?? "")} />
      <div className={cls} style={style}>
        <QuoteLayer />
        {zen && <div className="rd-focus-edge" aria-hidden />}
        {zen && <div className="rd-focus-drag" aria-hidden />}
        {topbar && <TopBar projectsOf={projectsOf} curProject={sessionId ? null : projectFilter} onProject={toProject} onCall={() => void callJeff()} view={base} go={setView} onAsk={askJeff} areas={areas} curArea={curArea} sums={sums} need={need} jeffMode={jeffMode} user={ws.user.name} agent={ws.agent.name} side={ctxPage ? !!ctxShow : !sideOff && (colShown || !!pane)} onSide={() => (coordPage ? (coordBeside ? setCoordOff(!coordOff) : setSheet((x) => !x)) : ctxPage && !wide ? setSheet((x) => !x) : setSideOff((x) => !x))} focus={zen} onFocus={() => toggleFocusMode()} />}
        {!topbar && <Rail
          ws={ws}
          view={base}
          go={setView}
          areas={areas}
          curArea={curArea}
          running={running}
          waiting={waiting}
          need={need}
          jeffMode={jeffMode}
          online={online}
          onLooks={(place) => {
            // Aussehen belongs to a place: from a Bereich's right-click menu it opens on that Bereich, from the
            // user menu (or ⌘,) on the place on screen.
            if (place && place !== curArea) setView(`bereich:${place}`);
            setSettingsFor(null);
            setLooksOpen(true);
          }}
          onSettings={(place) => {
            if (place !== curArea) setView(`bereich:${place}`);
            setLooksOpen(false);
            setSettingsFor(place);
          }}
          focus={zen}
          onFocus={() => toggleFocusMode()}
          mailCount={mailCount}
          waCount={!wa || wa.state === "off" ? null : wa.chats.filter((x) => isOpen(x) && !x.archived && !x.muted).length}
        />}
        <CallBar onOpen={toSession} />
        <main ref={stageRef} className={"rd-stage" + (view === "eingang" ? " warm" : "")} data-looks={looksOpen ? "1" : undefined} data-arrive={arrive ? "1" : undefined}>
          {/* A file opened where no pane holds the viewer (Fokus, a meeting) reads over the page. */}
          <DocContext.Provider value={setDocOver}>{page}</DocContext.Provider>
          {view !== "eingang" && <AppToast view={view} />}
          {docOver && <DocOverlay {...docOver} onClose={closeDocOver} onLink={(url) => (setDocOver(null), jump({ to: "url", url }))} />}
          {looksOpen && <Aussehen key={key} k={key} area={area} areas={areas} onClose={() => setLooksOpen(false)} />}
          {settingsArea && !looksOpen && <BereichSettings key={settingsArea.id} area={settingsArea} onClose={() => setSettingsFor(null)} onLooks={() => (setSettingsFor(null), setLooksOpen(true))} />}
        </main>
        {zen && zenHint && (
          <div className="rd-focus-hint" role="status">
            Fokusmodus · Navigation am linken Rand · <Kbd>⌘⇧F</Kbd> oder <Kbd>Esc</Kbd> beendet
          </div>
        )}
        <Tooltips />
      </div>
    </RedesignCtx.Provider>
  );
}

// The session's head in the real layout (navbar, list, session, Nebenbereich) with made-up data (the repo is public)
// for web/test/kopf.browser.test.ts. What is in the head comes from the URL:
//   ?color=0 (no Bereich colour, e.g. from the Eingang)  &run=1 (läuft)  &auto=0 (no automatic project)
//   &call=1 (started as a call: the phone before the title)
//   &title=kurz  &srv=2 &wait=1 (servers and watchers left running)  &dark=1
//   &need=3 (that many wait in the list: the number on "Liste zeigen")
//   &btw=1 (a side question beside the session, its tab in the Nebenbereich)  &long=1 (transcripts taller than the window)
//   &ask=1 (Jeff's page: where does it belong?)  &area=auto (Jeff chose Bereich and project)  &hidden=1 (put away)
//   window.posts: what was sent to the server  window.show(id): Alex goes to another session
//   &v=koordinator | meeting (the other two heads that share the row)  &v=leiste (the shared bar alone, three extra parts)
// "Link im Browser" shows after a click on the answer's link and stays (its 6 s are not counted here).
import { createRoot } from "react-dom/client";
import "../../src/elyx/Root.tsx"; // stylesheets, the German clock, a stub gateway
import fixture from "../../src/elyx/fixture.json";
import { ThreadSplit } from "../../src/ui/Split.tsx";
import { TopBar } from "../../src/ui/TopBar.tsx";
import { SessionView } from "../../src/ui/views/Session.tsx";
import { MeetingView } from "../../src/ui/views/Meeting.tsx";
import { CoordinatorView } from "../../src/ui/views/Coordinator.tsx";
import { Bereich } from "../../src/ui/views/Bereich.tsx";
import { Icon, Swatch, Tooltips } from "../../src/ui/ui.tsx";
import { Bar } from "../../src/ui/Bar.tsx";
import { areaLooks } from "../../src/ui/areas.ts";
import type { JeffConfig } from "../../src/lib/api.ts";
import type { Session } from "../../src/lib/sessions.ts";
import type { Project } from "../../src/lib/projects.ts";
import { useState, type CSSProperties } from "react";
import { btwFrame } from "../../src/lib/btw.ts";

const q = new URLSearchParams(location.search);
const V = q.get("v") ?? "session";
const dark = q.get("dark") === "1";
const NOW = fixture.time;
const nop = () => {};
try {
  localStorage.setItem("jeff.nav", "top");
} catch {}

const area = { id: "app", label: "Muster App", configLabel: "Muster App", color: "#56677f", logo: null, customLogo: false, buzz: null, repo: "muster-app" };
const areas = areaLooks({ user: { name: "Alex", buzz: null }, agent: { name: "Jeff", avatar: "/brand/jeff.png" }, areas: [area, ...(q.has("ask") || q.has("area") ? [{ ...area, id: "firma", label: "Musterfirma", configLabel: "Musterfirma", color: "#8a5a44" }, { ...area, id: "privat", label: "Privat", configLabel: "Privat", color: "#4c7a5a" }] : [])] } as unknown as JeffConfig);
const projects = [{ id: "fein", area: "app", name: "Fehler & Feinschliff im ganzen Programm", path: "muster/projekte/app/fein", aliases: [], people: [], updated: NOW, closed: null, goal: null, coordinator: V === "koordinator" }] as unknown as Project[];
const workers = [
  ...Array.from({ length: Number(q.get("srv") ?? 0) }, (_, i) => ({ id: `srv${i}`, label: `pnpm dev --port 448${i}`, startedAt: NOW - 600_000, server: true, port: 4480 + i })),
  ...Array.from({ length: Number(q.get("wait") ?? 0) }, (_, i) => ({ id: `wait${i}`, label: `warte-auf-ende.sh ${i}`, startedAt: NOW - 600_000, wait: true })),
];
const ses = (p: Partial<Session>) => ({ harness: "hermes", area: "app", state: "replied", stateAt: NOW - 60_000, activeAt: NOW - 60_000, seenAt: NOW, createdAt: NOW - 3600_000, updatedAt: NOW - 60_000, item: null, buzz: null, ...p }) as Session;
const S = ses({
  id: "hermes~kopf",
  native: "kopf",
  area: "app",
  title: q.get("title") === "kurz" ? "Test" : "Fix broken feature im Kopf der Session, der neben dem Browser steht",
  state: q.get("run") === "1" ? "running" : "replied",
  ...(q.has("call") ? { call: true } : {}),
  ...(q.get("auto") === "0" ? {} : { project: "fein", projectAuto: true }),
  ...(q.get("area") === "auto" ? { areaAuto: true } : {}),
  ...(q.has("ask") || q.has("hidden") ? { area: null, project: null, projectAuto: false } : {}),
  ...(q.has("ask") ? { areaAsk: [{ area: "app", project: "fein", projectName: projects[0].name }, { area: "firma", project: null }, { area: "privat", project: null }] } : {}),
  ...(q.has("hidden") ? { archived: true, autoHidden: true } : {}),
  workers: workers as unknown as Session["workers"],
});
const coordSes = ses({ id: "hermes~koord", native: "koord", title: "Koordinator", coordinator: "fein", project: "fein" } as Partial<Session>);
const BTW = q.get("btw") === "1";
const QUESTION = "Welche anderen Firmen arbeiten noch viel mit Fax?";
const btwSes = ses({ id: "hermes~seite", native: "seite", title: "Firmen mit Fax-Nutzung finden", side: true, parent: S.id, forkQuestion: QUESTION } as Partial<Session>);
const sessions = [S, coordSes, ses({ id: "hermes~b", native: "b", title: "Zweite Session" }), ...(BTW ? [btwSes] : [])];
if (BTW) localStorage.setItem(`jeff-pane:${S.id}`, JSON.stringify({ btw: btwSes.id }));

const rpc = (fixture as unknown as { rpc: Record<string, unknown> }).rpc;
const long = Array.from({ length: q.get("long") === "1" ? 8 : 0 }, (_, i) => [{ role: "user", content: `Frage ${i + 1} zur Liste` }, { role: "assistant", content: `Antwort ${i + 1}. ` + "Die Liste kommt aus der Datenbank und wird jede Nacht neu gebaut. ".repeat(5) }]).flat();
rpc["session.resume|seite"] = { session_id: "seite", running: false, messages: [{ role: "user", content: "Sieh dir den Kopf an." }, { role: "user", content: btwFrame(S.title!, QUESTION) }, { role: "assistant", content: "Aus meinem Allgemeinwissen, nicht frisch recherchiert: Praxen, Kanzleien und Hausverwaltungen. " + "Dort hängen Verträge und Fristen noch am Fax. ".repeat(4) }, ...long] };
for (const id of ["kopf", "koord", "b"])
  rpc[`session.resume|${id}`] = { session_id: id, running: id === "kopf" && q.get("run") === "1", messages: [...long, { role: "user", content: "Sieh dir den Kopf an." }, { role: "assistant", content: "Hier ist die [Vorschau](https://example.com/vorschau). Der Rest der Antwort steht darunter." }] };

const meeting = { id: "m1", title: "Runde über alle offenen Punkte der letzten Wochen", start: new Date(NOW - 86_400_000).toISOString(), end: null, category: "kalender", people: ["Kim"], mine: true, lines: 40, empty: false, series: null, area: "app", project: null, by: null, upcoming: false };
const g = globalThis as unknown as { fetch: unknown; EventSource: unknown; jeffShell: unknown };
const posts: unknown[] = ((window as unknown as { posts: unknown[] }).posts = []);
g.fetch = async (input: unknown, init?: { method?: string; body?: string }) => {
  const u = new URL(String(input), "http://x");
  if (init?.method === "POST" && /\/(move|archive)$/.test(u.pathname)) {
    const sent = JSON.parse(init.body ?? "{}");
    posts.push([u.pathname.split("/").pop(), sent]);
    Object.assign(S, "archived" in sent ? { archived: false, autoHidden: false } : { area: sent.area, project: sent.project ?? null, areaAsk: undefined, areaAuto: false, projectAuto: false });
    return { ok: true, status: 200, json: async () => ({ ...S }), text: async () => JSON.stringify(S) };
  }
  const body: unknown =
    u.pathname === "/api/projects" ? { projects, vault: "muster", vaultWant: "" }
    : u.pathname === "/api/sessions" ? { sessions, harnesses: [{ id: "hermes", online: true }] }
    : u.pathname === "/api/projects/coordinator" ? { session: "hermes~koord", on: true, parallel: 2, running: 0, waiting: [] }
    : u.pathname.startsWith("/api/meetings/") ? { meeting, transcript: [], summary: null }
    : undefined;
  return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => body ?? {}, text: async () => JSON.stringify(body ?? {}) };
};
g.EventSource = class {
  static CLOSED = 2;
  readyState = 1;
  onmessage = null;
  onerror = null;
  onopen = null;
  addEventListener() {}
  close() {}
};
// The Mac app's shell, so the Browser section exists; its page stays empty.
const off = () => () => {};
const none = async () => {};
g.jeffShell = { kind: "electron", notify: none, onNotifyOpen: off, setBadge: none, setTheme: none, onKey: off, onOpen: off, browser: { list: async () => ({ active: null, tabs: [] }), open: async () => 1, activate: none, close: none, navigate: none, back: none, forward: none, reload: none, setBounds: none, agent: () => new Promise(() => {}), onState: off, onNotice: off } };
const later = window.setTimeout.bind(window);
(window as unknown as { setTimeout: unknown }).setTimeout = (f: () => void, ms?: number, ...a: unknown[]) => (ms === 6000 ? 0 : later(f, ms, ...a));

const a = areas[0];
const said: string[] = ((window as unknown as { said: string[] }).said = []);
const act = (icon: "spark" | "check" | "side", label: string) => ({ icon, label, run: () => void said.push(label) });
/** The session in the thread pane, as index.tsx puts it there: keyed by its id. */
function Thread() {
  const [id, show] = useState(S.id);
  Object.assign(window, { show });
  return <SessionView key={id} id={id} known={sessions.find((x) => x.id === id)} all={sessions} areas={areas} menuAreas={areas} agent="Jeff" onArea={nop} onOrigin={nop} onClose={nop} onSession={show} backTo={q.get("color") === "0" ? { name: "Eingang" } : a} />;
}
const view =
  V === "leiste" ? (
    <div id="box">
      <Bar acts={[act("spark", "Zusammenfassen"), act("check", "Erledigt"), act("side", "Sessions und Kontext")]}>
        <button type="button" className="rd-back" aria-label="Zurück">
          <Icon name="left" size={14} />
          <Swatch color="#56677f" size={10} />
          <span className="rd-tr">Muster App</span>
        </button>
        <span className="rd-bar-text">Runde über alle offenen Punkte der letzten Wochen</span>
        <span className="rd-bar-sub">3 offen</span>
      </Bar>
    </div>
  ) : V === "koordinator" ? (
    <CoordinatorView area={a} areas={areas} project={projects[0]} sessions={sessions} agent="Jeff" onBack={nop} onSettings={nop} onDirect={nop} onSession={nop} onOpenSide={nop} />
  ) : (
    <ThreadSplit
      className="with-tree"
      need={Number(q.get("need") ?? 0)}
      onClose={nop}
      list={<Bereich area={a} areas={areas} sessions={sessions} agent="Jeff" fromEingang={new Set()} onSession={nop} open={S.id} openMeeting={null} project={null} onProject={nop} onMeeting={nop} onSettings={nop} />}
      pane={
        V === "meeting" ? (
          <MeetingView id="m1" area={a} areas={areas} sessions={sessions} agent="Jeff" onClose={nop} onSession={nop} onMeeting={nop} onProject={nop} />
        ) : (
          <Thread />
        )
      }
    />
  );
document.documentElement.style.background = dark ? "#141414" : "#f3f3f3";
createRoot(document.getElementById("root")!).render(
  <div className={"rd rd-root with-tb" + (dark ? " dark" : "")} style={{ "--ground": dark ? a.groundDark : a.ground, height: "100vh", boxSizing: "border-box" } as CSSProperties}>
    <TopBar view="bereich:app" go={nop} onAsk={nop} areas={areas} curArea="app" sums={{}} need={0} jeffMode="idle" user="Alex" agent="Jeff" side={false} onSide={nop} />
    <main className="rd-stage">
      <div className="rd-withside">{view}</div>
    </main>
    <Tooltips />
  </div>,
);

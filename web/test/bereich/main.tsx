// Headless shots of the Bereich and project pages (web/test/bereich-shots.ts drives it; never a window on screen):
// the real Bereich, KontextSide and TopBar on the real stylesheets, assembled as index.tsx does, with made-up data
// only (the repo is public: no real names, titles or ids). The variant comes from the URL:
//   ?v=bereich | bereich0 | projekt | projekt-leer | projekt-zu (closed, empty) | lang | auto | einstellungen | koordinator | koordinator-leer   &dark=1
//   &save=slow | fail (how saving the settings goes)   &side=off (the other pages' switch off, jeff.side.off=1)
//   &links=1 (the coordinator's last answer carries a ::browser card, an ::artifact card and a link in the text, and the
//   Mac app's shell is there, so the Browser section exists; what it opened stands in window.tabs)
//   &calls=1 (some sessions are calls, with Unter-Sessions in other projects and another Bereich)
//   &coordoff=1 (the coordinator's column closed by its own choice)   &slowpage=1 (the project's page takes 2 s)
// ("einstellungen": the project's settings; "koordinator": its coordinator's conversation with running and waiting
// sessions beside it; "koordinator-leer": switched on, before the first message)
// ("auto": a session Jeff filed by itself, "Automatisch", open beside the Bereich with its hint in the head)
// Root.tsx (the Elyx render root) brings the stylesheets, the German clock and a stub gateway; fetch is answered
// here from the data below.
import { createRoot } from "react-dom/client";
import "../../src/elyx/Root.tsx"; // stylesheets, the German clock, a stub gateway
import fixture from "../../src/elyx/fixture.json";
import { Bereich } from "../../src/ui/views/Bereich.tsx";
import { KontextSide, SideSheet } from "../../src/ui/views/Side.tsx";
import { ThreadSplit } from "../../src/ui/Split.tsx";
import { TopBar } from "../../src/ui/TopBar.tsx";
import { SessionView } from "../../src/ui/views/Session.tsx";
import { CoordSide, CoordinatorView, ProjectSettings } from "../../src/ui/views/Coordinator.tsx";
import { Tooltips, useMedia } from "../../src/ui/ui.tsx";
import { SIDE_MIN_WIDTH, sideShown, COORD_SIDE_BROWSER_MIN_WIDTH, COORD_SIDE_MIN_WIDTH, coordSideShown } from "../../src/lib/navMode.ts";
import { usePaneOpen } from "../../src/ui/grip.ts";
import { useEffect, useState } from "react";
import { areaLooks, DARK_GROUND, GLOBAL_GROUND } from "../../src/ui/areas.ts";
import { bereichModel } from "../../src/lib/bereichModel.ts";
import type { JeffConfig } from "../../src/lib/api.ts";
import type { Session } from "../../src/lib/sessions.ts";
import type { Project, Fact } from "../../src/lib/projects.ts";
import type { CSSProperties } from "react";

const q = new URLSearchParams(location.search);
const V = q.get("v") ?? "bereich";
const dark = q.get("dark") === "1";
const NOW = fixture.time;
const MIN = 60_000;
const DAY = 86_400_000;
const long = V.startsWith("lang");

const ws: JeffConfig = {
  user: { name: "Alex", buzz: null },
  agent: { name: "Jeff", avatar: "/brand/jeff.png" },
  areas: [
    { id: "app", label: long ? "Muster-App für die ganze Firma mit einem sehr langen Namen" : "Muster App", configLabel: "Muster App", color: "#56677f", logo: null, customLogo: false, buzz: null, repo: "muster-app" },
    { id: "buero", label: "Büro", configLabel: "Büro", color: null, logo: null, customLogo: false, buzz: null, repo: null },
    { id: "leer", label: "Neuer Bereich", configLabel: "Neuer Bereich", color: null, logo: null, customLogo: false, buzz: null, repo: null },
  ],
} as unknown as JeffConfig;
const areas = areaLooks(ws);
const jeffArea = { id: "", name: "Jeff", color: "#56677f", ground: GLOBAL_GROUND, groundDark: DARK_GROUND };
const AREA = V === "bereich0" ? "leer" : "app";
const COORD = V.startsWith("koordinator") || V === "einstellungen";
const PROJECT = V === "projekt" || V === "lang-projekt" || COORD ? "fehler" : V === "projekt-leer" ? "notizen" : V === "projekt-zu" ? "alt" : null;

const L = (s: string, more: string) => (long ? `${s} ${more}` : s);
const proj = (id: string, name: string, goal: string | null, p: Partial<Project> = {}): Project => ({ id, area: "app", name, path: `muster/projekte/app/${id}`, aliases: [], people: [], updated: NOW - DAY, closed: null, goal, ...p });
const projects: Project[] =
  AREA === "leer"
    ? []
    : [
        proj("fehler", L("Fehler", "und alles, was Kundinnen und Kunden seit dem letzten großen Update gemeldet haben"), L("Gemeldete Fehler beheben", "und jede Lösung im selben Durchgang auf allen Geräten live bringen, ohne Rückfragen"), COORD ? { coordinator: true, parallel: 2 } : {}),
        proj("nachrichten", "Nachrichten", "Nachrichten in der App wie im Original"),
        proj("oberflaeche", "Oberfläche", "Ruhig und einheitlich"),
        proj("notizen", "Notizen", null),
        proj("kalender", "Kalender", "Termine an einem Ort"),
        proj("uhr", "Uhr-App", null),
        proj("werkzeuge", "Werkzeuge", "Was Jeff steuern kann"),
        proj("widgets", "Widgets", null),
        proj("suche", "Suche", "Alles finden, was einmal gesagt wurde"),
        proj("telefon", "Telefon-App", null),
        proj("alt", "Altes Konzept", null, { closed: NOW - 9 * DAY }),
      ];

let n = 0;
const ses = (p: Partial<Session>): Session => {
  n++;
  const at = p.stateAt ?? NOW - n * 7 * MIN;
  return { id: `hermes~demo-${n}`, harness: "hermes", native: `demo-${n}`, area: AREA, title: `Session ${n}`, state: "replied", stateAt: at, activeAt: at, seenAt: at + 1, createdAt: at - 30 * MIN, updatedAt: at, item: null, buzz: null, ...p } as Session;
};
const t3 = { harness: "t3-mac", where: "muster-app" } as Partial<Session>;
const sessions: Session[] = [];
if (AREA === "app") {
  const parent = ses({ title: "Nachrichten-Ansicht aus dem Original übernehmen", project: "nachrichten", state: "replied", stateAt: NOW - 3 * MIN });
  sessions.push(
    ses({ title: L("Eingang: Erledigtes kommt zurück", "nach zwei Tagen, obwohl es abgehakt war, und zwar auf allen Geräten gleichzeitig"), project: "fehler", state: "replied", stateAt: NOW - 6 * MIN, seenAt: 0, ask: { question: "Alte Einträge auch bereinigen oder nur neue?", options: [{ label: "Auch alte" }, { label: "Nur neue" }] }, preview: "Alte Einträge auch bereinigen oder nur neue?" }),
    ses({ ...t3, title: L("Zitat-Popover schließt beim Tippen", "sobald man in das Antwortfeld schreibt und dabei die Maus bewegt"), project: "fehler", state: "running", stateAt: NOW - 4 * MIN, preview: "Behebt den Fehler" }),
    parent,
    ses({ ...t3, title: "Nachrichten: Gleichstand mit dem Original", parent: parent.id, state: "running", stateAt: NOW - 1 * MIN }),
    ses({ title: "Gestauchtes Layout im Screenshot", project: "oberflaeche", state: "replied", stateAt: NOW - 12 * MIN, seenAt: 0, preview: "Die Abstände sind jetzt einheitlich." }),
    // A busy project: four open sessions, the Bereich page shows three (running first), then "+1 weitere".
    ses({ ...t3, title: "Schatten der Karten angleichen", project: "oberflaeche", state: "running", stateAt: NOW - 5 * MIN, preview: "Vergleicht die Karten auf allen Seiten und gleicht die Schatten an, bevor es weitergeht" }),
    ses({ ...t3, title: "Fokusring im Dunkelmodus", project: "oberflaeche", state: "running", stateAt: NOW - 8 * MIN, preview: "Prüft den Kontrast" }),
    ses({ title: "Abstände in der Seitenleiste", project: "oberflaeche", state: "running", stateAt: NOW - 9 * MIN, preview: "Misst nach" }),
    ses({ id: "hermes~auto", title: "Termine aus dem Kalender doppelt", project: "kalender", projectAuto: true, state: "running", stateAt: NOW - 30_000, preview: "Sieht sich die Termine an" }),
    ses({ id: "hermes~recherche", title: L("Recherche: Projekte für Jeff", "mit allen Vorlagen, Vergleichen und offenen Fragen aus den letzten Wochen"), state: "running", stateAt: NOW - 2 * MIN, preview: "Liest die Vorlagen" }),
    // Finished Unter-Sessions only count at their parent ("+N"), with times of different width beside them.
    ses({ ...t3, title: "Vorlage A lesen", parent: "hermes~recherche", state: "done", closedAt: NOW - 30 * MIN, stateAt: NOW - 30 * MIN }),
    ses({ ...t3, title: "Vorlage B lesen", parent: "hermes~recherche", state: "done", closedAt: NOW - 31 * MIN, stateAt: NOW - 31 * MIN }),
    ses({ ...t3, title: "Popover nachstellen", parent: "hermes~demo-3", state: "done", closedAt: NOW - 3 * DAY, stateAt: NOW - 3 * DAY }),
    ses({ ...t3, title: "Slash-Befehle im Composer", project: "fehler", state: "done", closedAt: NOW - 7 * DAY, stateAt: NOW - 7 * DAY }),
    ses({ ...t3, title: "iOS: Figur statt Gesicht", project: "fehler", state: "done", closedAt: NOW - 5 * DAY, stateAt: NOW - 5 * DAY }),
    ses({ ...t3, title: "Browser bleibt nach Neuladen hängen", project: "fehler", state: "done", closedAt: NOW - 7 * DAY - MIN, stateAt: NOW - 7 * DAY - MIN }),
    ses({ ...t3, title: "Leere Zeile im Eingang", project: "fehler", state: "done", closedAt: NOW - 8 * DAY, stateAt: NOW - 8 * DAY }),
    ses({ title: "Rechtsklick in Jeff", state: "done", closedAt: NOW - 10 * MIN, stateAt: NOW - 10 * MIN }),
    ses({ title: "Logo im Browser", state: "replied", stateAt: NOW - 12 * MIN - 1 }),
    ses({ title: "Icon als Kanal-Symbol", state: "done", closedAt: NOW - 2 * 3600_000, stateAt: NOW - 2 * 3600_000 }),
    ...Array.from({ length: 9 }, (_, i) => ses({ title: `Kleinigkeit ${i + 1}`, state: "done", closedAt: NOW - (i + 3) * 3600_000, stateAt: NOW - (i + 3) * 3600_000 })),
  );
  if (q.has("calls")) {
    // Calls: one without a project (long title), its Unter-Sessions in two projects; one that waits; an answered one; a finished one.
    const c = ses({ id: "hermes~anruf", title: "Anruf: Reihenfolge der Karten, Schatten im Dunkelmodus und was sonst noch bis Freitag fertig werden soll", call: true, state: "running", stateAt: NOW - 20_000, preview: "Verteilt die Aufgaben" });
    sessions.push(
      c,
      ses({ ...t3, id: "hermes~vom-anruf", title: "Vom Anruf: Fehlerliste sortieren", parent: c.id, project: "fehler", state: "running", stateAt: NOW - 40_000 }),
      ses({ title: "Vom Anruf: Texte im Büro ablegen", parent: c.id, area: "buero", state: "running", stateAt: NOW - 50_000 }),
      ses({ title: "Anruf: Welche Farbe für Hinweise?", call: true, project: "fehler", state: "replied", stateAt: NOW - 2 * MIN, seenAt: 0, ask: { question: "Blau oder Grau?", options: [{ label: "Blau" }, { label: "Grau" }] }, preview: "Blau oder Grau?" }),
      ses({ title: "Anruf: Übersicht für den Montag", call: true, project: "fehler", state: "replied", stateAt: NOW - 5 * MIN, seenAt: 0, preview: "Die Übersicht liegt bereit." }),
      ses({ title: "Anruf: Kurze Rückfrage", call: true, state: "done", closedAt: NOW - 11 * MIN, stateAt: NOW - 11 * MIN }),
    );
  }
  if (V === "koordinator") {
    // The coordinator's conversation, its children (the running popover fix, the waiting decision, a finished one).
    sessions.push(ses({ id: "hermes~koordinator", native: "koordinator-1", title: "Koordinator Fehler", titleSource: "user", coordinator: "fehler", project: "fehler", state: "replied", stateAt: NOW - 1 * MIN, seenAt: NOW } as Partial<Session>));
    for (const x of sessions) if (x.project === "fehler" && x.id !== "hermes~koordinator" && /Erledigtes|Zitat|Slash/.test(x.title)) x.parent = "hermes~koordinator";
  }
} else {
  sessions.push(ses({ title: "Erste Session im neuen Bereich", state: "running", stateAt: NOW - 3 * MIN }), ses({ title: "Ablage sortieren", state: "done", closedAt: NOW - DAY, stateAt: NOW - DAY }));
}

const facts: Fact[] =
  AREA === "leer"
    ? []
    : [
        { title: "Erledigtes bleibt erledigt", hook: null, path: "muster/projekte/app/memory/erledigt.md", project: "fehler", date: NOW - 2 * 3600_000 },
        { title: "Popover: nur Esc schließt", hook: null, path: "muster/projekte/app/memory/popover.md", project: "fehler", date: NOW - 7 * DAY },
        { title: L("Fakten ohne Klon ablegen", "über den Server, nie direkt in einen Klon"), hook: null, path: "muster/projekte/app/memory/ablegen.md", project: null, date: NOW - 16 * DAY },
      ];
const page =
  PROJECT === "fehler"
    ? { path: "muster/projekte/app/fehler/context.md", goal: L("Gemeldete Fehler in der App beheben und live bringen.", "Jede Meldung wird nachgestellt, behoben, getestet und auf allen Geräten ausgeliefert, bevor die nächste drankommt."), state: "Zwei Meldungen offen, eine in Arbeit.", rules: "Erst nachstellen, dann beheben. Web und iPhone im selben Durchgang.", intro: null, empty: false, facts: facts.filter((f) => f.project === "fehler") }
    : { path: "muster/projekte/app/notizen/context.md", goal: null, state: null, rules: null, intro: null, empty: true, facts: [] };
const meetings =
  PROJECT === "fehler"
    ? [
        { id: "m1", title: "Fehlerrunde", start: new Date(NOW - 2 * DAY).toISOString(), end: null, category: "kalender", people: ["Kim", "Sam"], mine: true, lines: 40, empty: false, series: "fehlerrunde", area: "app", project: "fehler", by: "titel", upcoming: false, summary: { ready: true, origin: null, promises: 2, mineOpen: 1 } },
        { id: "m2", title: "Fehlerrunde", start: new Date(NOW + 2 * DAY).toISOString(), end: null, category: "kalender", people: ["Kim", "Sam"], mine: true, lines: 0, empty: true, series: "fehlerrunde", area: "app", project: "fehler", by: "titel", upcoming: true, summary: { ready: false, origin: null, promises: 0, mineOpen: 0 } },
      ]
    : [];

// Made-up artifacts of the project's sessions (links to claude.ai/artifact/… that lead nowhere real).
const ARTS = [
  { id: "demo-plan-01", url: "https://claude.ai/artifact/demo-plan-01", title: "Fehlerliste mit Prioritäten", kind: "document", updated: "", session: "hermes~koordinator", sessionTitle: "Koordinator Fehler", at: NOW - 20 * MIN },
  { id: "demo-flow-02", url: "https://claude.ai/artifact/demo-flow-02", title: "Ablauf: Erledigtes im Eingang", kind: "diagram", updated: "", session: "hermes~demo-1", sessionTitle: "Eingang: Erledigtes kommt zurück", at: NOW - 3 * 3600_000 },
  { id: "demo-test-03", url: "https://claude.ai/artifact/demo-test-03", title: "Testplan Zitat-Popover", kind: "", updated: "", session: "hermes~demo-2", sessionTitle: "Zitat-Popover schließt beim Tippen", at: NOW - 2 * DAY },
];

const api = (path: string): unknown => {
  const u = new URL(path, "http://x");
  switch (u.pathname) {
    case "/api/config":
      return ws;
    case "/api/sessions":
      return { sessions, harnesses: [{ id: "hermes", online: true }] };
    case "/api/projects":
      return { projects: u.searchParams.get("area") === AREA ? projects : [], vault: "muster/projekte/" + AREA, vaultWant: "" };
    case "/api/projects/page":
      return page;
    case "/api/facts":
      return { facts };
    case "/api/meetings":
      return { meetings, configured: true };
    case "/api/context":
      return { vault: "muster", vaultWant: "", offen: null, notes: AREA === "app" ? [{ path: "muster/projekte/app/ideen.md", title: "ideen", updated: NOW - DAY }] : [], memory: [], crons: null, skills: null, meetings: [], meetingsError: null };
    case "/api/documents":
      return { documents: [] };
    case "/api/projects/artifacts":
      return { artifacts: PROJECT === "fehler" ? ARTS : [] };
    case "/api/projects/coordinator":
      return {
        session: V === "koordinator" ? "hermes~koordinator" : null,
        on: true,
        parallel: 2,
        running: 2,
        waiting: V === "koordinator" ? [{ id: "w1", area: "app", project: "fehler", caller: "hermes~koordinator", title: "Export bricht bei langen Listen ab", prompt: "…", runner: "t3", createdAt: NOW - 2 * MIN }] : [],
      };
    default:
      return undefined;
  }
};
// The coordinator's conversation (Hermes' gateway stub in Root.tsx answers from fixture.rpc): its instruction went
// once, hidden in the first message's context; reports from its sessions show as one short line each.
const slash = sessions.find((x) => x.title === "Slash-Befehle im Composer");
const eingang = sessions.find((x) => x.title.startsWith("Eingang: Erledigtes"));
(fixture as unknown as { rpc: Record<string, unknown> }).rpc["session.resume|koordinator-1"] = {
  session_id: "koordinator-1",
  messages: [
    { role: "user", content: "Drei Sachen: Das Zitat-Fenster geht beim Tippen zu, Erledigtes taucht im Eingang wieder auf, und der Export bricht bei langen Listen ab.\n\n--- Attached Context ---\n[Koordinator · einmal zum Start] …" },
    { role: "assistant", content: "Ich habe drei Aufgaben verteilt. Zwei laufen, der Export wartet, bis eine fertig ist. Ich melde mich hier, sobald eine fertig ist oder dich braucht." },
    { role: "user", content: `[Rückmeldung aus Unter-Session] T3 „${slash?.title}“ hat geantwortet.\n\nFertig und live.\n\nSession-Id: ${slash?.id}. Prüf das Ergebnis gegen deinen Auftrag …` },
    { role: "assistant", content: "Slash-Befehle gehen wieder und sind live, auf Mac und iPhone." },
    { role: "user", content: `[Rückmeldung aus Unter-Session] Hermes „${eingang?.title}“ wartet auf eine Entscheidung.\nFrage: Alte Einträge auch bereinigen oder nur neue?\n\nSession-Id: ${eingang?.id}. Prüf das Ergebnis …` },
    { role: "assistant", content: "Hier brauche ich dich: Sollen auch die alten Einträge bereinigt werden, oder nur neue?" },
    { role: "user", content: "Wieso ging das Popover überhaupt zu?" },
    { role: "assistant", content: "Die Umschalttaste hat die Textauswahl neu gelesen und das Fenster dabei geschlossen. Dafür starte ich keine neue Session." },
  ],
};
if (q.get("links") === "1") {
  const rpc = (fixture as unknown as { rpc: Record<string, { messages: unknown[] }> }).rpc["session.resume|koordinator-1"];
  rpc.messages.push(
    { role: "user", content: "Zeig mir die Vorschau." },
    { role: "assistant", content: `Die Seite steht, dazu der [Ablauf im Text](https://example.com/ablauf).\n\n::browser{url="https://example.com/vorschau" title="Muster, Vorschau"}\n::artifact{url="https://claude.ai/artifact/demo-plan-01" title="Fehlerliste mit Prioritäten"}` },
  );
  const none = async () => {};
  const w = window as unknown as { jeffShell: unknown; tabs: string[] };
  w.tabs = [];
  w.jeffShell = { kind: "electron", notify: none, onNotifyOpen: () => () => {}, setBadge: none, setTheme: none, onKey: () => () => {}, onOpen: () => () => {}, browser: { list: async () => ({ active: null, tabs: [] }), open: async (u: string) => w.tabs.push(u), activate: none, close: none, navigate: none, back: none, forward: none, reload: none, setBounds: none, agent: () => new Promise(() => {}), onState: () => () => {}, onNotice: () => () => {} } };
}
const g = globalThis as unknown as { fetch: unknown; EventSource: unknown };
// Saving a project's settings (?save=slow: 2 s like a busy /ops; ?save=fail: refused): the fixture project changes.
const SAVE = q.get("save");
(window as unknown as { saved: unknown[] }).saved = [];
g.fetch = async (input: unknown, init?: { body?: string }) => {
  if (String(input) === "/api/projects/settings") {
    const o = JSON.parse(init?.body ?? "{}") as { id: string; coordinator?: boolean; parallel?: number };
    (window as unknown as { saved: unknown[] }).saved.push(o);
    await new Promise((r) => setTimeout(r, SAVE === "slow" || SAVE === "fail" ? 2000 : 50));
    if (SAVE === "fail") return { ok: false, status: 503, json: async () => ({ error: "/ops ist gerade beschäftigt. Versuch es gleich noch einmal." }), text: async () => "" };
    const p = projects.find((x) => x.id === o.id)!;
    if (o.coordinator !== undefined) p.coordinator = o.coordinator;
    if (o.parallel !== undefined) p.parallel = o.parallel;
    return { ok: true, status: 200, json: async () => ({ ...p }), text: async () => "" };
  }
  // ?slowpage=1: the project's page arrives after 2 s (the column's "Kontext" in between).
  if (q.get("slowpage") === "1" && String(input).startsWith("/api/projects/page")) await new Promise((r) => setTimeout(r, 2000));
  const body = api(String(input));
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

const nop = () => {};
// What an artifact's click opened (the tests read it).
const opened = (x: { url: string }) => void ((window as unknown as { opened: string[] }).opened ??= []).push(x.url);
const PANE = V === "auto" ? "hermes~auto" : null;
const a = areas.find((x) => x.id === AREA)!;
const ground = dark ? a.groundDark : a.ground;
function Page() {
  // As index.tsx: from 1101px the column while switched on; narrower a sheet from the right that the switch opens.
  const wide = useMedia(`(min-width: ${SIDE_MIN_WIDTH}px)`);
  const mid = useMedia(`(min-width: ${COORD_SIDE_MIN_WIDTH}px)`);
  const [off, setOff] = useState(q.get("side") === "off");
  const [coordOff, setCoordOff] = useState(q.get("coordoff") === "1");
  const [sheet, setSheet] = useState(false);
  const browserRoom = useMedia(`(min-width: ${COORD_SIDE_BROWSER_MIN_WIDTH}px)`);
  const tightBrowser = usePaneOpen() && !browserRoom;
  useEffect(() => setSheet(false), [wide, mid, tightBrowser]);
  const coordBeside = mid && !tightBrowser;
  const coordPage = V.startsWith("koordinator");
  const parked = coordPage && mid && tightBrowser && !coordOff;
  const show = PANE ? null : coordPage ? coordSideShown(coordBeside ? COORD_SIDE_MIN_WIDTH : 0, coordOff, sheet) : sideShown(wide ? SIDE_MIN_WIDTH : 0, true, off, sheet);
  const onSide = () => (coordPage ? (coordBeside ? setCoordOff((x) => !x) : setSheet((x) => !x)) : wide ? setOff((x) => !x) : setSheet((x) => !x));
  const ctxSide = () => <KontextSide area={AREA} areaName={a.name} project={PROJECT} artifacts={!V.startsWith("koordinator")} sessions={sessions} onArtifact={opened} need={[]} onItem={nop} onEingang={nop} onMeeting={nop} onDoc={nop} lean fertig={PROJECT ? undefined : bereichModel(sessions, AREA, null, NOW).fertig} onSession={nop} />;
  const fp = projects.find((x) => x.id === PROJECT);
  const side = (parked = false) => (V.startsWith("koordinator") && fp ? <CoordSide parked={parked} area={AREA} project={fp} sessions={sessions} kontext={ctxSide()} onSession={nop} onArtifact={opened} /> : ctxSide());
  const list =
    V === "einstellungen" && fp ? (
      <ProjectSettings area={a} project={fp} menu={[]} onBack={nop} onOpenPage={nop} />
    ) : V.startsWith("koordinator") && fp ? (
      <CoordinatorView area={a} areas={areas} project={fp} sessions={sessions} agent="Jeff" onBack={nop} onSettings={nop} onDirect={nop} onSession={nop} onOpenSide={show ? undefined : () => (coordBeside ? setCoordOff(false) : setSheet(true))} />
    ) : (
      <Bereich area={a} areas={[jeffArea, ...areas]} sessions={sessions} agent="Jeff" fromEingang={new Set()} onSession={nop} open={null} openMeeting={null} project={PROJECT} onProject={nop} onMeeting={nop} onSettings={nop} />
    );
  return (
      <div className={"rd rd-root with-tb" + (off ? " no-side" : "") + (dark ? " dark" : "")} style={{ "--ground": ground, height: "100vh", boxSizing: "border-box" } as CSSProperties}>
        <TopBar onCall={nop} view={`bereich:${AREA}`} go={(v) => ((window as unknown as { went: string[] }).went ??= []).push(v)} onAsk={() => ((window as unknown as { asked: number }).asked = ((window as unknown as { asked?: number }).asked ?? 0) + 1)} areas={areas} curArea={AREA} sums={{}} need={1} jeffMode="idle" user="Alex" agent="Jeff" side={!!show} onSide={onSide} />
        <main className="rd-stage">
          <div className={"rd-withside" + (PANE ? "" : " side")}>
            <ThreadSplit pane={PANE ? <SessionView id={PANE} known={sessions.find((x) => x.id === PANE)} all={sessions} areas={areas} menuAreas={[jeffArea, ...areas]} agent="Jeff" onArea={nop} onOrigin={nop} onClose={nop} backTo={a} /> : null} onClose={nop} list={list} />
            {(show === "column" || parked) && side(parked)}
            {show === "sheet" && <SideSheet onClose={() => setSheet(false)}>{side()}</SideSheet>}
          </div>
        </main>
        <Tooltips />
      </div>
  );
}
document.documentElement.style.background = dark ? "#141414" : "#f3f3f3";
createRoot(document.getElementById("root")!).render(<Page />);

// The status pill and the folded turns in the real layout (navbar, list, session) with made-up data, for
// web/test/pille.browser.test.ts. The session is a T3 one, its event stream is played by the page:
//   window.push(event)  a T3 event ({type:"item",item} | {type:"session",session})   window.sent  what the app posted
//   &drag=1 (things to drag into the message, for web/test/ziehen.browser.test.ts: a link and a file card in the
//   chat, a document of mini1 and a foreign drag at the top right; window.bodies: what was posted)
//   &file=1 (the newest answer ends with a file row)
//   ?s=run | rest | wait | limit | branch | alles   &dark=1   &need=1 (others wait: "Braucht dich")   &long=1 (a transcript taller than the window)
import { createRoot } from "react-dom/client";
import "../../src/elyx/Root.tsx"; // stylesheets, the German clock, a stub gateway
import fixture from "../../src/elyx/fixture.json";
import { ThreadSplit } from "../../src/ui/Split.tsx";
import { TopBar } from "../../src/ui/TopBar.tsx";
import { SessionView } from "../../src/ui/views/Session.tsx";
import { SessionTree } from "../../src/ui/views/SessionTree.tsx";
import { needRows } from "../../src/lib/homeStatus.ts";
import { dragProps, fileRefOf } from "../../src/lib/drag.ts";
import { Tooltips } from "../../src/ui/ui.tsx";
import { areaLooks } from "../../src/ui/areas.ts";
import type { JeffConfig } from "../../src/lib/api.ts";
import type { Session } from "../../src/lib/sessions.ts";
import { useMemo, useState, type CSSProperties } from "react";

const q = new URLSearchParams(location.search);
const V = q.get("s") ?? "run";
const dark = q.get("dark") === "1";
const NOW = fixture.time;
const nop = () => {};
localStorage.setItem("jeff.nav", "top");

const area = { id: "app", label: "Muster App", configLabel: "Muster App", color: "#56677f", logo: null, customLogo: false, buzz: null, repo: "muster-app" };
const areas = areaLooks({ user: { name: "Alex", buzz: null }, agent: { name: "Jeff", avatar: "/brand/jeff.png" }, areas: [area] } as unknown as JeffConfig);
const RUNS = V === "run" || V === "alles";
const ses = (p: Partial<Session>) => ({ harness: "t3", area: "app", state: "replied", stateAt: NOW - 60_000, activeAt: NOW - 60_000, seenAt: NOW, createdAt: NOW - 3600_000, updatedAt: NOW - 60_000, item: null, buzz: null, ...p }) as Session;
const S = ses({ id: "t3~pille", native: "pille", title: "Suche im Kalender beschleunigen", state: RUNS ? "running" : V === "limit" ? "failed" : "replied" });
const kids = V === "wait" || V === "alles" ? [
  ses({ id: "t3~k1", native: "k1", title: "Tests für die Wochenansicht schreiben", state: "running", parent: S.id, stateAt: NOW - 420_000 }),
  ses({ id: "t3~k2", native: "k2", title: "Prüft die Suche mit sehr vielen Terminen und langen Titeln auf dem kleinen Fenster", state: "running", parent: S.id, stateAt: NOW - 65_000 }),
] : [];
const sessions = [S, ...kids, ses({ id: "t3~b", native: "b", title: "Zweite Session", project: "export" }),
  ...(q.get("need") === "1" ? [
    ses({ id: "t3~f", native: "f", title: "Export als PDF mit eigenem Briefkopf", state: "waiting", preview: "Freigabe: pnpm deploy", project: "export", stateAt: NOW - 90_000 }),
    ses({ id: "t3~h", native: "h", title: "Haupt-Session Rechnungen", state: "running", project: "rechnungen" }),
    ses({ id: "t3~hk", native: "hk", title: "Prüft die Beträge", state: "waiting", ask: { question: "Netto oder brutto?" }, parent: "t3~h", stateAt: NOW - 50_000 } as Partial<Session>),
  ] : []),
];

let n = 0;
const at = (min: number) => NOW - min * 60_000;
const user = (text: string, min: number) => ({ id: `i${n++}`, kind: "user", text, at: at(min) });
const say = (text: string, min: number) => ({ id: `i${n++}`, kind: "assistant", text, at: at(min) });
const tool = (name: string, input: string, min: number, status = "done") => ({ id: `i${n++}`, kind: "tool", name, input, output: status === "failed" ? "1 Test rot" : "ok", status, at: at(min) });
const long = Array.from({ length: q.get("long") === "1" ? 6 : 0 }, (_, i) => [user(`Frage ${i + 1} zum Kalender`, 200 - i), say(`Antwort ${i + 1}. ` + "Der Kalender lädt jede Woche einzeln und hält die letzten vier im Speicher. ".repeat(4), 199.8 - i)]).flat();
const items: unknown[] = [
  ...long,
  user("Die Suche im Kalender ist langsam. Finde den Grund.", 20),
  say("Ich messe zuerst, wo die Zeit bleibt. Danach sehe ich mir die Abfrage an.", 19.8),
  tool("Befehl", "pnpm test kalender", 19.5),
  tool("Suche", "rg findEvents", 19),
  say("**Gefunden:** Jede Taste lädt alle Termine neu.\n\nDie Liste wird bei jedem Buchstaben ganz gebaut, das sind 1.200 Zeilen.", 18.5),
  tool("Datei", "web/src/lib/calLogic.ts", 18),
  tool("Befehl", "pnpm test", 17.8, "failed"),
  say("Ein Test war veraltet, ich passe ihn an.", 17.6),
  tool("Befehl", "pnpm test", 17.5),
  say("Die Suche antwortet jetzt sofort. Sie lädt die Termine einmal und filtert danach nur noch im Speicher.", 17.3),
  ...(RUNS ? [user("Und jetzt bitte auch für die Wochenansicht.", 1.2), say("Ich übernehme den Filter in die Wochenansicht.", 1.1), tool("Befehl", "pnpm test woche --reporter=dot --watch=false", 0.8, "running")] : []),
  ...(V === "alles" ? [{ id: "q1", kind: "queued", run: "r1", text: "Danach bitte ausliefern", position: 1, status: "queued", at: at(0.5) }] : []),
];
const summary = (o: object = {}) => ({ id: S.id, title: S.title, harness: "t3", host: "macbook", state: RUNS ? "running" : V === "limit" ? "failed" : "done", project: null, cwd: "/w/muster", branch: "t3/suche", updatedAt: NOW, ...(V === "limit" || V === "alles" ? { failure: { error: "You've hit your usage limit. Reset 18.12. 23:30", cls: "rate_limit", at: NOW - 60_000 } } : {}), ...o });
if (q.get("drag") === "1") items.push(say("Mehr dazu in der [Preisliste](https://muster.at/preise).\n\nMEDIA:/w/muster/bericht.csv", 17.2));
// &file=1: the newest answer ends with a file row, as in Alex's screenshot (27 Dec).
if (q.get("file") === "1") items.push(say("Der Bericht liegt bereit.\n\nMEDIA:/w/muster/bericht.csv\n", 0.3));
Object.assign(window, { bodies: [] as unknown[], sent: [] as string[], opened: [] as string[], summary });

const g = globalThis as unknown as { fetch: unknown; EventSource: unknown };
g.fetch = async (input: unknown, init?: { method?: string }) => {
  const u = new URL(String(input), "http://x");
  if (init?.method && init.method !== "GET") (window as unknown as { sent: string[] }).sent.push(u.pathname);
  if (init?.method === "POST" && u.pathname.endsWith("/send")) (window as unknown as { bodies: unknown[] }).bodies.push(JSON.parse(String((init as { body?: string }).body)));
  if (u.pathname === "/api/vault/file" || ((q.get("drag") === "1" || q.get("file") === "1") && u.pathname.endsWith("/file"))) return new Response("a;b", { headers: { "Content-Type": "text/csv" } });
  const body: unknown =
    u.pathname === "/api/uploads" ? { path: "/uploads/plan.csv", size: 3 } :
    u.pathname === "/api/projects" ? { projects: [{ id: "export", area: "app", name: "Export & Vorlagen", updated: NOW, closed: null }, { id: "rechnungen", area: "app", name: "Rechnungen", updated: NOW, closed: null }], vault: "muster", vaultWant: "" }
    : u.pathname === "/api/sessions" ? { sessions, harnesses: [{ id: "t3", online: true }] }
    : u.pathname.endsWith("/work") ? { host: "macbook", work: { cwd: "/w/muster", branch: V === "branch" || V === "alles" ? "main" : "t3/suche", base: null, files: [], add: 0, del: 0, untracked: 0, pr: null } }
    : init?.method === "POST" || init?.method === "DELETE" ? {}
    : undefined;
  return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => body ?? {}, text: async () => JSON.stringify(body ?? {}) };
};
g.EventSource = class {
  static CLOSED = 2;
  readyState = 1;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror = null;
  onopen = null;
  constructor(url: string) {
    if (!url.includes("/t3/events")) return;
    const push = (e: unknown) => this.onmessage?.({ data: JSON.stringify(e) });
    (window as unknown as { push: unknown }).push = push;
    queueMicrotask(() => push({ type: "snapshot", session: summary(), items, live: true }));
  }
  addEventListener() {}
  close() {}
};

const a = areas[0];
document.documentElement.style.background = dark ? "#141414" : "#f3f3f3";
const opened = (id: string) => void (window as unknown as { opened: string[] }).opened.push(id);
function App() {
  // The server's list moves too (window.list(state)): a finished turn ends in both sources.
  const [state, setState] = useState(S.state);
  // window.show(false/true): Alex leaves the session and comes back.
  const [shown, show] = useState(true);
  Object.assign(window, { list: setState, show });
  const S1 = useMemo(() => ({ ...S, state }), [state]);
  const sessions1 = useMemo(() => [S1, ...sessions.slice(1)], [S1]);
  return (
  <div className={"rd rd-root with-tb" + (dark ? " dark" : "")} style={{ "--ground": dark ? a.groundDark : a.ground, height: "100vh", boxSizing: "border-box" } as CSSProperties}>
    <TopBar view="bereich:app" go={nop} onAsk={nop} areas={areas} curArea="app" sums={{}} need={0} jeffMode="idle" user="Alex" agent="Jeff" side={false} onSide={nop} />
    <main className="rd-stage">
      <div className="rd-withside">
        <ThreadSplit
          onClose={nop}
          need={needRows(sessions1, "app", NOW).length}
          className="with-tree"
          list={
            <div className="rd-pad rd-narrow st-pad">
              <div className="st-top">
                <span className="st-top-t">Muster App</span>
              </div>
              <div className="rd-bscroll nl-scroll">
                <SessionTree all={sessions1} areas={areas} scope="app" open={S.id} onOpen={opened} onMenu={nop} onNew={nop} tip={(t) => t} />
              </div>
            </div>
          }
          pane={shown && <SessionView id={S.id} known={S1} all={sessions1} areas={areas} menuAreas={areas} agent="Jeff" onArea={nop} onOrigin={nop} onClose={nop} backTo={a} onSession={opened} />}
        />
      </div>
    </main>
    {q.get("drag") === "1" && (
      <div id="quellen" style={{ position: "fixed", right: 8, top: 60, zIndex: 50, background: "#fff", display: "grid" }}>
        <button type="button" id="dok" {...dragProps(fileRefOf("/v/muster/plan.csv", "mini", "/api/vault/file?path=muster%2Fplan.csv"))}>plan.csv</button>
        <div id="fremd" draggable onDragStart={(e) => e.dataTransfer.setData("application/x-buzz-row", "1")}>Buzz-Zeile</div>
      </div>
    )}
    <Tooltips />
  </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);

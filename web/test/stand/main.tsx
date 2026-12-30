// Long chats that change while Alex reads (DESIGN.md "Nichts springt"), for web/test/stand.browser.test.ts: the real
// session, coordinator, side question and T3 views in the real layout, the navbar on top, with made-up data.
//   ?k=hermes | koord | btw | t3 | wa (WhatsApp)
//   window.wa(messages)  WhatsApp's chat has these messages now (its server only ever tells the newest 60)
//   window.hist(rows, running)  what Hermes (or T3) has stored now     window.gw(type, payload)  an event of Hermes' live line
//   window.item(item), window.t3state(state)  events of T3's line      window.drop()  the line breaks and comes back
//   window.show(on)  Alex leaves the session and comes back            window.tape(words) / tapeEnd()  where a paragraph
//   stood in every painted frame                                       window.list(state)  the session list's own state
import { createRoot } from "react-dom/client";
import "../../src/elyx/Root.tsx"; // stylesheets, the German clock, a stub gateway
import fixture from "../../src/elyx/fixture.json";
import { ThreadSplit } from "../../src/ui/Split.tsx";
import { TopBar } from "../../src/ui/TopBar.tsx";
import { SessionView } from "../../src/ui/views/Session.tsx";
import { CoordinatorView } from "../../src/ui/views/Coordinator.tsx";
import { areaLooks } from "../../src/ui/areas.ts";
import type { JeffConfig } from "../../src/lib/api.ts";
import type { Session } from "../../src/lib/sessions.ts";
import type { Project } from "../../src/lib/projects.ts";
import { WhatsAppPage } from "../../src/ui/comms/WhatsApp.tsx";
import { btwFrame } from "../../src/lib/btw.ts";
import { useMemo, useState, type CSSProperties } from "react";

const K = (new URLSearchParams(location.search).get("k") ?? "hermes") as "hermes" | "koord" | "btw" | "t3" | "wa";
const NOW = fixture.time;
const nop = () => {};
localStorage.setItem("jeff.nav", "top");
const W = window as unknown as Record<string, any>;

const area = { id: "app", label: "Muster App", configLabel: "Muster App", color: "#56677f", logo: null, customLogo: false, buzz: null, repo: "muster-app" };
const areas = areaLooks({ user: { name: "Alex", buzz: null }, agent: { name: "Jeff", avatar: "/brand/jeff.png" }, areas: [area] } as unknown as JeffConfig);
const project = { id: "fein", area: "app", name: "Feinschliff", path: "muster/fein", aliases: [], people: [], updated: NOW, closed: null, goal: null, coordinator: true } as unknown as Project;
const ses = (p: Partial<Session>) => ({ harness: "hermes", area: "app", state: "replied", stateAt: NOW - 60_000, activeAt: NOW - 60_000, seenAt: NOW, createdAt: NOW - 3600_000, updatedAt: NOW - 60_000, item: null, buzz: null, ...p }) as Session;
/** The chat under test; the other one only stands beside it (btw). */
const S = K === "t3" ? ses({ id: "t3~stand", native: "stand", harness: "t3", title: "Lange Session" })
  : ses({ id: "hermes~stand", native: "stand", title: "Lange Session", ...(K === "koord" ? { coordinator: "fein", project: "fein" } : K === "btw" ? { side: true, parent: "hermes~haupt", forkQuestion: "Frage 0" } : {}) } as Partial<Session>);
const main = ses({ id: "hermes~haupt", native: "haupt", title: "Hauptsession" });
const child = ses({ id: "hermes~kind", native: "kind", title: "Karten prüfen", parent: S.id });
if (K === "btw") localStorage.setItem(`jeff-pane:${main.id}`, JSON.stringify({ btw: S.id }));

let rows: any[] = [];
let running = false;
// A side question's history begins with its frame (lib/btw.ts); what it copied from the session stands before it.
W.hist = (r: any[], run = false) => ((rows = K === "btw" ? [{ role: "user", content: btwFrame("Hauptsession", "Frage 0") }, ...r.slice(1)] : r), (running = run));

let wa: any[] = [];
let live: any = null;
W.wa = (m: any[]) => ((wa = m), live?.onmessage?.({ data: JSON.stringify({ t: "wa.chat", id: "wa1" }) }));
if (K === "wa") localStorage.setItem("jeff.wa.sel", "wa1");

// Hermes' line.
let line: any = null;
class Gateway {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  onopen: any = null; onmessage: any = null; onclose: any = null; readyState = 1;
  constructor() { line = this; queueMicrotask(() => this.onopen?.()); }
  send(raw: string) {
    const f = JSON.parse(raw);
    if (f.id == null) return;
    (W.sent ??= []).push(f.method);
    const sid = f.params?.session_id;
    const result = f.method === "session.resume" ? (sid === "stand" ? { session_id: "stand", running, messages: rows } : { session_id: sid, running: false, messages: [{ role: "user", content: "Hallo" }, { role: "assistant", content: "Ich bin da." }] }) : f.method === "subagent.list" ? { subagents: [] } : { status: "started" };
    setTimeout(() => this.onmessage?.({ data: JSON.stringify({ jsonrpc: "2.0", id: f.id, result }) }), 5);
  }
  close() {}
}
(globalThis as any).WebSocket = Gateway;
W.gw = (type: string, payload: object = {}) => line?.onmessage?.({ data: JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type, session_id: "stand", payload } }) });

// T3's line.
let es: any = null;
const summary = (state: string) => ({ id: S.id, title: S.title, harness: "t3", host: "macbook", state, project: null, cwd: "/w/muster", branch: "t3/stand", updatedAt: NOW });
const snapshot = () => es?.onmessage?.({ data: JSON.stringify({ type: "snapshot", session: summary(running ? "running" : "done"), items: rows, live: true }) });
W.item = (item: object) => es?.onmessage?.({ data: JSON.stringify({ type: "item", item }) });
W.t3state = (state: string) => es?.onmessage?.({ data: JSON.stringify({ type: "session", session: summary(state) }) });
W.drop = () => (K === "t3" ? snapshot() : line?.onclose?.());
const g = globalThis as any;
g.EventSource = class {
  static CLOSED = 2; readyState = 1; onmessage: any = null; onerror = null; onopen = null;
  constructor(url: string) { if (url.includes("/t3/events")) { es = this; setTimeout(snapshot, 5); } else if (url.includes("/api/live")) live = this; }
  addEventListener() {}
  close() {}
};
g.fetch = async (input: unknown, init?: { method?: string }) => {
  const u = new URL(String(input), "http://x");
  const body: unknown = u.pathname === "/api/wa/chats" ? { state: "ready", me: { id: "ich", name: "Alex" }, chats: [{ id: "wa1", name: "Mustergruppe", group: true, pinned: false, unread: 0, at: NOW, last: null }], pins: [] }
    : u.pathname === "/api/wa/messages" ? { messages: wa.slice(-60) }
    : u.pathname === "/api/wa/outbox" ? { items: [] }
    : u.pathname === "/api/sessions" ? { sessions: all0, harnesses: [{ id: "hermes", online: true }, { id: "t3", online: true }] }
    : u.pathname === "/api/projects" ? { projects: [project], vault: "muster", vaultWant: "" }
    : u.pathname === "/api/projects/coordinator" ? { session: S.id, on: true, parallel: 2, running: 0, waiting: [] }
    : u.pathname === "/api/hermes/notes" ? { notes: [] }
    : init?.method === "POST" ? {} : undefined;
  return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => body ?? {}, text: async () => JSON.stringify(body ?? {}) };
};

// Every painted frame, as it is painted.
const box = () => document.querySelector<HTMLElement>(K === "wa" ? ".mo-msgs.wa" : (K === "btw" ? ".is-btw " : "") + ".rd-scr")!;
W.box = box;
/** The innermost piece of the chat that says `words`. */
const find = (words: string) => [...box().querySelectorAll<HTMLElement>("p, li, td, h2, button, .rd-tr8-h, .rd-rep, .rd-note, .mo-wb")].filter((e) => e.textContent!.includes(words) && e.offsetHeight).at(-1);
type Tape = { run: boolean; words: string; y: number[]; rest: number[]; lost: number };
let tape: Tape | null = null;
W.tape = (words = "") => {
  const t: Tape = (tape = { run: true, words, y: [], rest: [], lost: 0 });
  const read = () => {
    if (!t.run) return;
    const b = box();
    t.rest.push(b.scrollHeight - b.scrollTop - b.clientHeight);
    if (words) { const e = find(words); if (e) t.y.push(e.getBoundingClientRect().top - b.getBoundingClientRect().top); else t.lost++; }
    requestAnimationFrame(after);
  };
  // A new ResizeObserver is heard once in this very frame, after layout and after the page's own ones: what it sees is painted.
  const after = () => { const o = new ResizeObserver(() => (o.disconnect(), read())); o.observe(document.body); };
  requestAnimationFrame(after);
};
W.tapeEnd = () => { const t = tape!; t.run = false; const y0 = t.y[0]; return { frames: t.rest.length, tops: t.y, off: Math.max(0, ...t.y.map((y) => Math.abs(y - y0))), end: (t.y.at(-1) ?? 0) - (y0 ?? 0), lost: t.lost, rest: Math.max(...t.rest), restEnd: t.rest.at(-1)! }; };
/** The first paragraph that begins in view, by its unique first words. */
W.reading = (skip = 0) => {
  const b = box().getBoundingClientRect();
  return [...box().querySelectorAll<HTMLElement>(K === "wa" ? ".mo-wb" : "p")].filter((e) => { const r = e.getBoundingClientRect(); return /Absatz \S+/.test(e.textContent!) && r.top >= b.top + 4 && r.top < b.bottom - 20; })[skip]?.textContent!.match(/Absatz \S+/)![0] + " ";
};

const a = areas[0];
let all0: Session[] = [];
function App() {
  const [state, setState] = useState<string>("replied");
  const [shown, show] = useState(true);
  Object.assign(W, { list: setState, show });
  const S1 = useMemo(() => ({ ...S, state }) as Session, [state]);
  const sessions = useMemo(() => (all0 = [S1, main, child]), [S1]);
  const open = K === "btw" ? main : S1;
  const view = K === "koord"
    ? <CoordinatorView area={a} areas={areas} project={project} sessions={sessions} agent="Jeff" onBack={nop} onSettings={nop} onDirect={nop} onSession={nop} />
    : <SessionView id={open.id} known={open} all={sessions} areas={areas} menuAreas={areas} agent="Jeff" onArea={nop} onOrigin={nop} onClose={nop} backTo={a} onSession={nop} />;
  return (
    <div className="rd rd-root with-tb" style={{ "--ground": a.ground, height: "100vh", boxSizing: "border-box" } as CSSProperties}>
      <TopBar view="bereich:app" go={nop} onAsk={nop} areas={areas} curArea="app" sums={{}} need={0} jeffMode="idle" user="Alex" agent="Jeff" side={false} onSide={nop} />
      <main className="rd-stage">
        <div className="rd-withside">{K === "wa" ? <WhatsAppPage focus={null} /> : K === "koord" ? <ThreadSplit pane={null} onClose={nop} need={0} className="" list={shown && view} /> : <ThreadSplit pane={shown && view} onClose={nop} need={0} className="with-tree" list={<div className="rd-pad rd-narrow">Liste</div>} />}</div>
      </main>
    </div>
  );
}
W.start = () => createRoot(document.getElementById("root")!).render(<App />);

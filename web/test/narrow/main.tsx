// Test page for the narrow session list beside an open session (web/test/narrow.browser.test.ts drives it
// headless): the real ThreadSplit and NarrowList on the real stylesheets, built the way index.tsx and Bereich.tsx
// build them (the list keyed by its Bereich, the session pane keyed by its id, data-arrive on the stage).
// Helpers on window: open(id) opens a session (and marks it seen, as the server does), live(id) is a live update
// (activeAt now, running), gone(id) archives one, add(id) starts a new one.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/ui/tokens.css";
import "../../src/ui/components.css";
import "../../src/ui/shell.css";
import "../../src/ui/bauteile.css";
import "../../src/ui/views/views.css";
import "../../src/ui/scroll.css";
import { ThreadSplit } from "../../src/ui/Split.tsx";
import { NarrowList, type NarrowGroup } from "../../src/ui/views/NarrowList.tsx";
import { useArrive } from "../../src/lib/stableOrder.ts";
import type { Session } from "../../src/lib/sessions.ts";

const W = window as unknown as Record<string, unknown>;
const T0 = Date.now() - 3_600_000;
const STATES = ["replied", "replied", "running", "replied", "waiting", "replied"] as const;
const seed: Session[] = Array.from({ length: 36 }, (_, i) => ({
  id: `s${i}`,
  harness: "t3",
  native: `n${i}`,
  area: ["immo", "jeff", "archisell"][i % 3],
  title: `Session ${i} mit einem etwas längeren Titel`,
  state: STATES[i % STATES.length],
  activeAt: T0 + i * 60_000,
  stateAt: T0 + i * 60_000,
  seenAt: i % 4 === 0 ? T0 + i * 60_000 + 1 : undefined,
  createdAt: T0 + i * 1000,
  updatedAt: T0 + i * 60_000,
}));
const AREAS = [
  { id: "immo", name: "immoautomation" },
  { id: "jeff", name: "Jeff App" },
  { id: "archisell", name: "Archisell" },
];

function List({ sessions, open, onOpen }: { sessions: Session[]; open: string | null; onOpen: (id: string) => void }) {
  // As Bereich.tsx on Jeff's page: one group per Bereich, the sessions in data order (NarrowList sorts).
  const groups: NarrowGroup[] = AREAS.map((a) => ({ key: a.id, name: a.name, sessions: sessions.filter((s) => s.area === a.id && !s.archived) }));
  return (
    <div className="rd-pad rd-narrow">
      <div className="rd-row" style={{ gap: 12 }}>
        <h1 className="rd-h1">Jeff</h1>
      </div>
      <p style={{ fontSize: 13, marginTop: 8 }}>Zahlen</p>
      {/* As Bereich.tsx: the narrow list only beside an open session, the wide list otherwise. */}
      {open ? (
        <div className="rd-bscroll nl-scroll">
          <NarrowList groups={groups} all={sessions} open={open} onOpen={onOpen} onMenu={() => {}} tip={(t) => t} />
        </div>
      ) : (
        <div className="rd-bscroll">Breite Liste</div>
      )}
    </div>
  );
}

function Page() {
  const [sessions, setSessions] = useState(seed);
  const [open, setOpen] = useState<string | null>(null);
  const view = open ? `jeff|${open}` : "jeff";
  // ?arrive=view: the old rule (every view change replays the arrival), for the before/after numbers.
  const arrive = useArrive(new URLSearchParams(location.search).get("arrive") === "view" ? view : "jeff");
  const patch = (id: string, p: Partial<Session>) => setSessions((ss) => ss.map((s) => (s.id === id ? { ...s, ...p } : s)));
  W.open = (id: string) => (setOpen(id), patch(id, { seenAt: Date.now() }));
  W.close = () => setOpen(null);
  W.live = (id: string) => patch(id, { activeAt: Date.now(), state: "running" });
  W.gone = (id: string) => patch(id, { archived: true });
  W.add = (id: string, area = "jeff") => setSessions((ss) => [...ss, { id, harness: "t3", native: id, area, title: `Neu ${id}`, state: "running", activeAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now() }]);
  return (
    <div className="rd rd-root" style={{ height: "100vh", display: "flex" }}>
      <main className="rd-stage" data-arrive={arrive ? "1" : undefined} style={{ display: "flex", minHeight: 0 }}>
        <div className="rd-withside" style={{ display: "flex", flex: 1, minHeight: 0 }}>
          <ThreadSplit
            pane={open ? <div key={open} className="pane">Session {open}</div> : null}
            onClose={() => setOpen(null)}
            list={<List key="jeff" sessions={sessions} open={open} onOpen={(id) => W.open && (W.open as (x: string) => void)(id)} />}
          />
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);

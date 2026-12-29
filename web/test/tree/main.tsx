// Test page for the session tree beside an open session (web/test/tree.browser.test.ts drives it headless): the real
// SessionTree on the real stylesheets, in a Bereich (scope) as index.tsx shows it. Helpers on window: open(id) opens a
// session (and marks it seen), done(id) is Erledigt, reopen(id) is Wieder öffnen.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/ui/tokens.css";
import "../../src/ui/components.css";
import "../../src/ui/shell.css";
import "../../src/ui/bauteile.css";
import "../../src/ui/views/views.css";
import "../../src/ui/scroll.css";
import { SessionTree } from "../../src/ui/views/SessionTree.tsx";
import type { Session } from "../../src/lib/sessions.ts";
import type { AreaLook } from "../../src/ui/areas.ts";

const W = window as unknown as Record<string, unknown>;
const T0 = Date.now() - 3_600_000;
const mk = (i: number, p: Partial<Session> = {}): Session => ({ id: `s${i}`, harness: "t3", native: `n${i}`, area: "jeff", title: `Session ${i}`, state: "replied", activeAt: T0 + i * 60_000, stateAt: T0 + i * 60_000, seenAt: T0 + i * 60_000 + 1, createdAt: T0 + i * 1000, updatedAt: T0 + i * 60_000, ...p });
const seed: Session[] = [
  mk(1), mk(2, { state: "running" }), mk(3), mk(4, { closedAt: T0 }), mk(5, { closedAt: T0 }),
  // s6 orchestrates: k1 runs, k2 is finished (folds into "+1")
  mk(6), mk(7, { title: "Unter 1", parent: "s6", state: "running" }), mk(8, { title: "Unter 2", parent: "s6" }),
  // s9 is a call (title only): c1 works in another project, c2 in another Bereich; c3 here was started by a call elsewhere (s90)
  mk(9, { title: "Anruf mit einem sehr langen Titel, der in der schmalen Liste sicher nicht mehr ganz Platz hat", call: true, state: "running" }),
].map((s, i) => (s.parent ? { ...s, id: `k${i - 5}` } : s));
seed.push(
  mk(11, { id: "c1", title: "Vom Anruf, anderes Projekt", parent: "s9", project: "t3", state: "running" }),
  mk(12, { id: "c2", title: "Vom Anruf, anderer Bereich", parent: "s9", area: "immo", state: "running" }),
  mk(90, { id: "s90", title: "Anruf anderswo", area: "immo", call: true, state: "running" }),
  mk(13, { id: "c3", title: "Von einem Anruf anderswo", parent: "s90", state: "running" }),
);
const AREAS: AreaLook[] = [{ id: "jeff", name: "Jeff App", color: "#5b7cfa", ground: "", groundDark: "" }];

function Page() {
  const many = Number(new URLSearchParams(location.search).get("n") ?? 0);
  const [sessions, setSessions] = useState(() => [...seed, ...Array.from({ length: many }, (_, i) => mk(20 + i, { title: `Weitere Session ${i + 1}` }))]);
  const [open, setOpen] = useState<string | null>(null);
  const patch = (id: string, p: Partial<Session>) => setSessions((ss) => ss.map((s) => (s.id === id ? { ...s, ...p } : s)));
  W.open = (id: string) => (setOpen(id), patch(id, { seenAt: Date.now() }));
  W.done = (id: string) => patch(id, { closedAt: Date.now(), state: "replied" });
  W.reopen = (id: string) => patch(id, { closedAt: undefined });
  // state(id, "waiting"): what waits comes to the top ("Braucht dich")
  W.state = (id: string, state: string) => patch(id, { state: state as Session["state"], stateAt: Date.now(), ...(state === "waiting" ? { ask: { question: "Welcher Weg?" } } : { ask: null }) } as Partial<Session>);
  return (
    <div className="rd rd-root" style={{ height: "100vh", display: "flex" }}>
      <div className="rd-pad rd-narrow st-pad" style={{ width: 300 }}>
        <div className="rd-bscroll nl-scroll">
          <SessionTree all={sessions} areas={AREAS} scope="jeff" open={open} onOpen={(id) => (W.open as (x: string) => void)(id)} onMenu={() => {}} onNew={() => {}} tip={(t) => t} />
        </div>
      </div>
      <div style={{ flex: 1, padding: 24 }}>Session {open}</div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);

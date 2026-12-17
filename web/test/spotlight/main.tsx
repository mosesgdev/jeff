// Test page for the Spotlight panel (web/test/spotlight.browser.test.ts drives it headless): the real panel with
// made-up sessions, Bereiche, Eingang and an answer. `?dark=1` dark, `?q=…` typed, `?answer=1` the answer view.
// What the panel does goes to window.__log; window.__state is its state.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { SpotlightPanel } from "../../src/ui/views/Spotlight.tsx";
import { EMPTY, type SpotState } from "../../src/lib/spotlight.ts";
import type { Session } from "../../src/lib/sessions.ts";
import type { ChatMsg } from "../../src/lib/hermes.ts";

const W = window as unknown as { __log: unknown[]; __state: SpotState };
W.__log = [];
const P = new URLSearchParams(location.search);
const now = new Date("2026-12-17T10:30:00").getTime();
const min = 60_000;
const ses = (id: string, title: string, o: Partial<Session>): Session => ({ id, harness: "hermes", native: id, area: null, title, state: "idle", createdAt: now - 864e5, updatedAt: now - 5 * min, ...o });
const sessions: Session[] = [
  ses("s1", "Mietvertrag Hauptstraße 12 prüfen", { area: "immo", state: "waiting", preview: "Freigabe: Mail an Frau Berger senden", activeAt: now - 4 * min }),
  ses("s2", "Nebenkostenabrechnung 2025", { area: "immo", state: "waiting", preview: "Welche Abrechnung nehme ich (Oktober oder korrigiert)?", ask: { question: "Welche Abrechnung nehme ich?", options: [{ label: "Oktober" }, { label: "Korrigiert" }] }, activeAt: now - 22 * min }),
  ses("s3", "Steuerberater: Unterlagen sammeln", { area: "steuern", state: "running", activeAt: now - 1 * min }),
  ses("s4", "Wochenplan für Montag", { area: null, state: "replied", stateAt: now - 70 * min, activeAt: now - 70 * min }),
  ses("s5", "Angebot Dachdecker vergleichen", { area: "immo", state: "replied", seenAt: now, stateAt: now - 3 * 60 * min, activeAt: now - 3 * 60 * min }),
  ses("s6", "Steuererklärung 2025 vorbereiten", { area: "steuern", state: "idle", activeAt: now - 26 * 60 * min }),
];
const areas = [
  { id: "", name: "Jeff", color: "#56677f", ground: "", groundDark: "" },
  { id: "immo", name: "Immobilien", color: "#b08a4f", ground: "", groundDark: "" },
  { id: "steuern", name: "Steuern", color: "#5f8f6b", ground: "", groundDark: "" },
];
const eingang = [{ id: "mail:1", title: "Rückfrage Steuerbüro zu Belegen", sub: "Kanzlei Weber" }, { id: "mail:2", title: "Einladung Eigentümerversammlung", sub: "Hausverwaltung" }];
const answer: ChatMsg[] = [
  { role: "user", text: "Wann ist die nächste Eigentümerversammlung?" },
  {
    role: "assistant",
    text: "",
    parts: [
      { t: "tool", id: "t1", name: "search_mail", ctx: "Eigentümerversammlung", done: true, dur: 1.2 },
      { t: "text", text: "Am **Donnerstag, 14. Januar um 18 Uhr** im Gemeindesaal, Kirchweg 3. Die Einladung kam gestern von der Hausverwaltung; auf der Tagesordnung stehen die Dachsanierung und der Wirtschaftsplan 2027.\n\nSoll ich dir den Termin in den Kalender legen?" },
    ],
    took: 6,
  },
];

function Page() {
  const [st, setSt0] = useState<SpotState>(P.get("answer") ? { ...EMPTY, mode: "answer", session: "s7" } : { ...EMPTY, q: P.get("q") ?? "" });
  const setSt = (f: SpotState | ((s: SpotState) => SpotState)) => setSt0((s) => (W.__state = typeof f === "function" ? f(s) : f));
  W.__state = st;
  const log = (x: unknown) => W.__log.push(x);
  const asked = st.session ? ses("s7", "Nächste Eigentümerversammlung", { state: "replied", activeAt: now }) : undefined;
  return (
    <div className="stage">
      <SpotlightPanel
        st={st}
        setSt={setSt}
        dark={!!P.get("dark")}
        agent="Jeff"
        sessions={sessions}
        areas={areas}
        eingang={eingang}
        session={asked}
        msgs={st.mode === "answer" && st.session ? answer : []}
        running={false}
        status={null}
        since={null}
        now={now}
        onOpen={(view) => log({ open: view })}
        onClose={() => log({ close: true })}
        onAsk={(text) => (log({ ask: text }), setSt((s) => ({ ...s, session: "s7" })))}
        onFollow={(session, text) => log({ follow: text, session })}
      />
    </div>
  );
}

// Behind the panel: a stand-in for the desktop (the real panel shows the system's blur there).
const dark = !!P.get("dark");
document.body.style.cssText = `margin:0;padding:40px;background:${dark ? "linear-gradient(135deg,#1d2430,#2b2420)" : "linear-gradient(135deg,#c9d3df,#e7dccd)"};min-height:100vh;box-sizing:border-box`;
document.documentElement.style.colorScheme = dark ? "dark" : "light";
const css = document.createElement("style");
css.textContent = ".stage{width:680px;margin:0 auto}.stage .sp{box-shadow:inset 0 0 0 1px var(--line),0 24px 60px rgba(0,0,0,.22)}";
document.head.append(css);
createRoot(document.getElementById("root")!).render(<Page />);

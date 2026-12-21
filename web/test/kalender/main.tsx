// Test page for the Kalender (web/test/kalender.browser.test.ts drives it headless): the real KalenderPage on the real
// stylesheets, on the ground like in the app. The API answers come from the test (page.route); nothing reaches a server.
import { createRoot } from "react-dom/client";
import "../../src/ui/tokens.css";
import "../../src/ui/components.css";
import "../../src/ui/shell.css";
import "../../src/ui/bauteile.css";
import "../../src/ui/views/views.css";
import "../../src/ui/scroll.css";
// Routines shown (off by default, like in Life OS); set before the store reads it.
localStorage.setItem("jeff.cal.routines", "1");
const { setDeleteWindow } = await import("../../src/lib/cal/data.ts");
const { KalenderPage } = await import("../../src/ui/views/Kalender.tsx");

const q = new URLSearchParams(location.search);
const W = window as unknown as Record<string, unknown>;
W.opened = [];
setDeleteWindow(Number(q.get("undo") ?? 1500));
createRoot(document.getElementById("root")!).render(
  <div className={`rd rd-root${q.get("dark") ? " dark" : ""}`} style={{ height: "100vh", display: "flex", background: "var(--ground)" }}>
    <main className="rd-stage" style={{ display: "flex", flex: 1, minHeight: 0, paddingLeft: 12 }}>
      <KalenderPage plan={q.get("plan") === "week" ? "week" : q.get("plan") === "day" ? "day" : null} onSession={(id) => (W.opened as string[]).push(`session:${id}`)} onView={(v) => (W.opened as string[]).push(v)} />
    </main>
  </div>,
);

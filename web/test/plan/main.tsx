// Test page for Kalender → Planen (web/test/plan.browser.test.ts drives it headless): the real KalenderPage in its
// Planen mode on the real stylesheets. The API answers come from the test (page.route), nothing reaches a server.
import { createRoot } from "react-dom/client";
import "../../src/ui/tokens.css";
import "../../src/ui/components.css";
import "../../src/ui/shell.css";
import "../../src/ui/bauteile.css";
import "../../src/ui/views/views.css";
import "../../src/ui/scroll.css";
import { KalenderPage } from "../../src/ui/views/Kalender.tsx";

const W = window as unknown as Record<string, unknown>;
W.opened = [];
createRoot(document.getElementById("root")!).render(
  <div className="rd rd-root" style={{ height: "100vh", display: "flex" }}>
    <main className="rd-stage" style={{ display: "flex", flex: 1, minHeight: 0, padding: 12 }}>
      <KalenderPage plan={new URLSearchParams(location.search).get("plan") === "week" ? "week" : "day"} onSession={(id) => (W.opened as string[]).push(`session:${id}`)} onView={(v) => (W.opened as string[]).push(v)} />
    </main>
  </div>,
);

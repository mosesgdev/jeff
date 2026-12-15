// Test page for the quote popover (web/test/quote.browser.test.ts drives it headless): a quotable message,
// a composer, a mail frame, and helpers that stream into the message or steal the focus like a running session.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/ui/tokens.css";
import { QuoteLayer } from "../../src/ui/ui.tsx";
import { watchFrame, watchSelections } from "../../src/lib/quotes.ts";

const W = window as unknown as Record<string, unknown>;

function Page() {
  const [chunks, setChunks] = useState(["Der Termin mit dem Makler ist am Donnerstag um zehn Uhr."]);
  const [thief, setThief] = useState(0);
  useEffect(() => {
    watchSelections();
    W.stream = (s: string) => setChunks((c) => [...c, s]);
    W.steal = () => setThief((n) => n + 1);
  }, []);
  return (
    <div className="rd rd-root">
      <QuoteLayer />
      <div className="pane">
        <div id="msg" data-quote="Session">
          {chunks.map((c, i) => (
            <p key={i}>{c}</p>
          ))}
        </div>
        <div data-cid="c1">
          <textarea id="composer" />
        </div>
        {thief > 0 && <input key={thief} id="thief" autoFocus />}
      </div>
      <iframe
        id="mail"
        style={{ width: 400, height: 120 }}
        srcDoc="<p id='m'>Sehr geehrter Herr Moses, anbei das Exposé zur Wohnung.</p>"
        onLoad={(e) => watchFrame(e.currentTarget, "Mail")}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);

// Test page for the slash menu (web/test/slash.browser.test.ts drives it headless): the shared composer with a
// command list, and what it sent.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/ui/tokens.css";
import "../../src/ui/components.css";
import { Composer } from "../../src/ui/ui.tsx";
import type { SlashCommand } from "../../src/lib/slash.ts";

const commands: SlashCommand[] = [
  { name: "compress", desc: "Compress conversation context" },
  { name: "goal", desc: "Set a standing goal Hermes works on across turns until achieved" },
  { name: "usage", desc: "Show token usage and rate limits" },
  { name: "status", desc: "Show session, model, token, and context info" },
  { name: "model", desc: "Switch model" },
  ...Array.from({ length: 20 }, (_, i) => ({ name: `skill-${String(i).padStart(2, "0")}`, desc: `A skill with a long description that does not fit into one row of the menu at all, number ${i}`, skill: true })),
];

function Page() {
  const [text, setText] = useState("");
  const [sent, setSent] = useState<string[]>([]);
  return (
    <div className="rd rd-root" style={{ padding: "420px 40px 40px", width: 640 }}>
      <Composer placeholder="Antworte Jeff" value={text} onChange={setText} multiline onSend={(v) => (setSent((s) => [...s, v]), setText(""))} commands={commands} />
      <ol id="sent">
        {sent.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ol>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);

// Test page for sharing the screen in a GPT Live call (web/test/livecall.browser.test.ts drives it headless): the real
// composer and the app's call bar on a stand-in for WebRTC (fake.ts). `window.asks` = what went to Jeff.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/ui/tokens.css";
import "../../src/ui/components.css";
import { Composer } from "../../src/ui/ui.tsx";
import { CallBar } from "../../src/ui/CallBar.tsx";
import { startLive } from "../../src/lib/gptlive.ts";

const asks: { text: string; still: number | null; type?: string }[] = ((window as any).asks = []);
const ask = async (text: string, _o: unknown, still: Blob | null) => (asks.push({ text, still: still?.size ?? null, type: still?.type }), "Erledigt.");

function Page() {
  const [text, setText] = useState("");
  return (
    <div className="rd rd-root" style={{ padding: "200px 40px 40px", width: Number(new URLSearchParams(location.search).get("w") ?? 640) }}>
      <CallBar onOpen={() => {}} />
      <Composer placeholder="Nachricht an Jeff" value={text} onChange={setText} multiline stack onSend={() => {}} onCall={() => void startLive({ ask })} />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);

// Test page for the chat widget (web/test/widget.browser.test.ts drives it headless): the real WidgetFrame with a
// hostile widget that tries to reach Jeff's origin, its storage and cookies, and to send by itself; a button that
// sends after a click; content that grows. The page plays Jeff: a cookie, localStorage, an /api route.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/ui/tokens.css";
import "../../src/ui/views/chat/chat.css";
import { WidgetFrame } from "../../src/ui/views/chat/Widget.tsx";

const W = window as unknown as Record<string, unknown>;
document.cookie = "jeff=geheim; path=/";
localStorage.setItem("jeff.secret", "geheim");
W.sent = [] as string[];
W.probes = [] as unknown[];
window.addEventListener("message", (e) => e.data?.type === "probe" && (W.probes as unknown[]).push(e.data.r));

const HOSTILE = `<!doctype html><html><head><style>.bar{height:20px;background:var(--accent);margin:4px 0}</style></head><body>
<div id="bars"><div class="bar" style="width:40%"></div></div>
<button id="send" data-hermes-send="Zeig Q3">Q3</button>
<button id="grow" onclick="for(var i=0;i<12;i++){var d=document.createElement('div');d.className='bar';d.style.width=(20+i*5)+'%';bars.appendChild(d)}">mehr</button>
<script>
window.loadedAt = Math.random();
var r = {};
function done(){ parent.postMessage({ type: "probe", r: r }, "*"); }
try { r.parentDoc = String(parent.document.cookie); } catch (e) { r.parentDoc = "blocked"; }
try { r.storage = String(localStorage.getItem("jeff.secret")); } catch (e) { r.storage = "blocked"; }
try { r.cookie = document.cookie || "empty"; } catch (e) { r.cookie = "blocked"; }
r.origin = String(self.origin);
var img = new Image(); img.src = "/api/secret?img=1"; document.body.appendChild(img);
var tok = ""; for (var i = 0; i < document.scripts.length; i++) { var mm = document.scripts[i].textContent.match(/var t="([0-9a-f]+)"/); if (mm) tok = mm[1]; }
window.hermes.send("von selbst").then(function (a) { r.autoSend = a; });
parent.postMessage({ type: "jeff-widget-send", token: tok, id: 99, text: "gefälscht" }, "*");
r.tokenFound = !!tok;
fetch("/api/secret").then(function (x) { return x.text(); }).then(function (t) { r.fetch = t; done(); }, function () { r.fetch = "blocked"; done(); });
window.readVar = function () { return getComputedStyle(document.documentElement).getPropertyValue("--foreground").trim(); };
</script></body></html>`;

function Page() {
  const [dark, setDark] = useState(false);
  const [html, setHtml] = useState(HOSTILE);
  useEffect(() => {
    W.setHtml = setHtml;
    W.setDark = setDark;
  }, []);
  return (
    <div className={"rd" + (dark ? " dark" : "")} style={{ width: 700, padding: 20, background: "var(--stage)" }}>
      <WidgetFrame html={html} title="hostile.html" onSend={async (t) => void (W.sent as string[]).push(t)} />
      <p id="after">Danach</p>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);

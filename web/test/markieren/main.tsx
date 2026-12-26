// Marking a place in the document viewer, for web/test/markieren.browser.test.ts: the real DocView beside the real
// composer and quote popover, with made-up files.   ?f=bild | pdf | html   &dark=1   &composer=0 (none belongs to it)
// window.sent = what the composer sent; window.shots = the pictures asked of the (stand-in) Mac app.
import { useState, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import "../../src/elyx/Root.tsx"; // stylesheets, the German clock
import { DocView } from "../../src/ui/views/DocView.tsx";
import { Composer, QuoteLayer, Tooltips } from "../../src/ui/ui.tsx";
import { quoteImages, type Quote } from "../../src/lib/quotes.ts";

const q = new URLSearchParams(location.search);
const F = q.get("f") ?? "bild";
const dark = q.get("dark") === "1";
const W = Object.assign(window as unknown as Record<string, unknown>, { sent: [] as unknown[], shots: [] as unknown[] });

/** A plain PDF: `n` A4 pages with one line of text each, 72pt from the left, 100pt from the top. */
function pdf(n: number): string {
  const objs: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${n} /Kids [${Array.from({ length: n }, (_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  for (let i = 1; i <= n; i++) {
    const s = `BT /F1 24 Tf 72 742 Td (Seite ${i} Angebot) Tj ET\n1 0 0 rg 300 400 100 50 re f`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + (i - 1) * 2} 0 R${i === 1 ? " /Annots [<< /Type /Annot /Subtype /Link /Rect [72 600 200 620] /Border [0 0 0] /A << /S /URI /URI (https://example.com/pdf) >> >>]" : ""} >>`, `<< /Length ${s.length} >>\nstream\n${s}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const at = objs.map((o, i) => {
    const p = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return p;
  });
  const x = out.length;
  return out + `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((p) => String(p).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
}
/** A 2000×1500 picture: quarters in four colours. */
function picture(): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = 2000;
  c.height = 1500;
  const g = c.getContext("2d")!;
  ["#d33", "#3a3", "#33d", "#dd3"].forEach((f, i) => ((g.fillStyle = f), g.fillRect((i % 2) * 1000, i > 1 ? 750 : 0, 1000, 750)));
  return new Promise((ok) => c.toBlob((b) => ok(b!), "image/png"));
}
const html = `<style>body{font:16px sans-serif;margin:24px}</style><h1>Bericht</h1>${Array.from({ length: 60 }, (_, i) => `<p>Absatz ${i + 1}</p>`).join("")}<script>parent.document.title="unsicher"</script>`;

(window as unknown as { jeffShell: unknown }).jeffShell = {
  kind: "electron",
  onKey: () => () => {},
  onOpen: () => () => {},
  capture: async (r: unknown) => {
    // while it is taken nothing of Jeff's own may lie on the page
    (W.shots as unknown[]).push({ r, clear: [...document.querySelectorAll<HTMLElement>(".rd-mark-f, .rd-mark-h, .rd-qpop")].every((e) => getComputedStyle(e).visibility === "hidden") });
    return "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z";
  },
};
const blob = F === "bild" ? await picture() : F === "pdf" ? new Blob([pdf(4)], { type: "application/pdf" }) : new Blob([html], { type: "text/html" });
const src = URL.createObjectURL(blob);
// Root.tsx answers every fetch from its fixture; the file itself comes from here.
(globalThis as unknown as { fetch: unknown }).fetch = async () => new Response(blob);
const name = F === "bild" ? "plan.png" : F === "pdf" ? "angebot.pdf" : "bericht.html";

function App() {
  const [text, setText] = useState("");
  return (
    <div className={"rd rd-root" + (dark ? " dark" : "")} style={{ height: "100vh", display: "flex", gap: 12, padding: 12, boxSizing: "border-box" } as CSSProperties}>
      <div style={{ flex: "0 0 380px", display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
        <Composer className="rd-scomp" placeholder="Antworte Jeff" value={text} onChange={setText} multiline stack quoteImages onSend={(v: string, qs: Quote[] = []) => ((W.sent as unknown[]).push({ text: v, files: quoteImages(qs).map((f) => [f.name, f.size]) }), setText(""))} />
      </div>
      <div className="rd-pane is-doc" style={{ flex: "1 1 0", minWidth: 0, display: "flex", flexDirection: "column" }}>
        <DocView path={`/muster/${name}`} src={src} download={src} onClose={() => (W.closed = true)} onLink={(u) => (W.link = u)} composer={q.get("composer") === "0" ? undefined : () => document.querySelector<HTMLElement>("[data-cid]")?.dataset.cid ?? ""} />
      </div>
      <QuoteLayer />
      <Tooltips />
    </div>
  );
}
document.documentElement.style.background = dark ? "#141414" : "#f3f3f3";
createRoot(document.getElementById("root")!).render(<App />);

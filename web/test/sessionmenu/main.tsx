// Test page for a session's menu in the session tree beside an open session (web/test/sessionmenu.browser.test.ts
// drives it headless): the real SessionTree, useContextMenu and sessionMenu, wired exactly as index.tsx wires them
// (sessionMenu(s, { areas, onOpen })). The server is a fetch stub: four Bereiche (immo with projects, beta with its
// own, leer with a vault folder and no project, ohne without either); "spaet" answers only after window.release().
// Moving a session patches it here like the live event would. Nothing reaches a real server.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../src/ui/tokens.css";
import "../../src/ui/components.css";
import "../../src/ui/shell.css";
import "../../src/ui/bauteile.css";
import "../../src/ui/views/views.css";
import "../../src/ui/scroll.css";
import { SessionTree } from "../../src/ui/views/SessionTree.tsx";
import { sessionMenu } from "../../src/ui/views/Bereich.tsx";
import { useContextMenu } from "../../src/ui/ContextMenu.tsx";
import type { Session } from "../../src/lib/sessions.ts";
import type { AreaLook } from "../../src/ui/areas.ts";

const W = window as unknown as Record<string, unknown>;
const T0 = Date.now() - 3_600_000;
const mk = (id: string, area: string, p: Partial<Session> = {}): Session => ({ id, harness: "t3", native: `n-${id}`, area, title: `Session ${id}`, state: "replied", activeAt: T0, stateAt: T0, seenAt: T0 + 1, createdAt: T0, updatedAt: T0, ...p });
const seed: Session[] = [mk("i1", "immo"), mk("i2", "immo", { project: "editor" }), mk("b1", "beta"), mk("l1", "leer"), mk("o1", "ohne"), mk("z1", "spaet")];
const look = (id: string, name: string): AreaLook => ({ id, name, color: "#5b7cfa", ground: "", groundDark: "" });
const AREAS = [look("immo", "immoautomation"), look("beta", "Beta"), look("leer", "Leer"), look("ohne", "Ohne Vault"), look("spaet", "Spät")];
const pj = (area: string, id: string, name: string, closed: number | null = null) => ({ id, area, name, path: `${area}/${id}`, aliases: [], people: [], updated: T0, closed });
const many = Array.from({ length: 24 }, (_, i) => pj("spaet", `p${i}`, `Projekt ${i + 1}`));
const LISTS: Record<string, unknown> = {
  immo: { projects: [pj("immo", "manychat", "ManyChat Clone"), pj("immo", "editor", "Editor"), pj("immo", "alt", "Altes Projekt", T0)], vault: "immo", vaultWant: "immo" },
  beta: { projects: [pj("beta", "website", "Website")], vault: "beta", vaultWant: "beta" },
  leer: { projects: [], vault: "leer", vaultWant: "leer" },
  ohne: { projects: [], vault: null, vaultWant: "ohne" },
  spaet: { projects: many, vault: "spaet", vaultWant: "spaet" },
};
let release: () => void = () => {};
const later = new Promise<void>((r) => (release = r));
W.release = () => release();
let patchSession: (id: string, p: Partial<Session>) => Session = () => ({}) as Session;
const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { "Content-Type": "application/json" } });
W.posts = [] as unknown[];
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = new URL(String(input), location.href);
  if (u.pathname === "/api/projects" && (init?.method ?? "GET") === "GET") {
    const area = u.searchParams.get("area")!;
    if (area === "spaet") await later;
    return json(LISTS[area] ?? { projects: [], vault: null, vaultWant: "" });
  }
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  (W.posts as unknown[]).push({ path: u.pathname, body });
  if (u.pathname === "/api/projects") {
    const p = pj(body.area, body.name.toLowerCase(), body.name);
    (LISTS[body.area] as { projects: unknown[] }).projects.push(p);
    return json(p);
  }
  const m = u.pathname.match(/^\/api\/sessions\/([^/]+)\/project$/);
  if (m) return json(patchSession(m[1], { project: body.project ?? undefined }));
  return json({});
}) as typeof fetch;

function Page() {
  const [sessions, setSessions] = useState(seed);
  patchSession = (id, p) => {
    const s = { ...seed.find((x) => x.id === id)!, ...p };
    setSessions((ss) => ss.map((x) => (x.id === id ? { ...x, ...p } : x)));
    return s;
  };
  const treeMenu = useContextMenu();
  return (
    <div className="rd rd-root" style={{ height: "100vh", display: "flex" }}>
      <div className="rd-pad rd-narrow st-pad" style={{ width: 300 }}>
        <div className="rd-bscroll nl-scroll">
          <SessionTree all={sessions} areas={AREAS} scope={null} open="i1" onOpen={() => {}} onMenu={(e, s) => treeMenu.show(e, sessionMenu(s, { areas: AREAS, onOpen: () => {} }))} onNew={() => {}} tip={(t) => t} />
        </div>
        {treeMenu.node}
      </div>
      <div style={{ flex: 1, padding: 24 }}>Session i1</div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);

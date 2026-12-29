// Where a session from Jeff's page belongs (Alex, 29 Dec; server/projects/triage.ts, PRODUCT.md "Bereich automatisch"),
// one row above the session's composer: Jeff's question when it is unclear, or the note that a throwaway question was
// put away. Never in the way: Jeff answers meanwhile, and one click settles it.
import { useState } from "react";
import { archiveSession, moveSession, type Session } from "../../lib/sessions.ts";
import type { AreaLook } from "../areas.ts";
import type { CtxItem } from "../ContextMenu.tsx";
import { info } from "../eingang/store.ts";
import { Chip, Swatch } from "../ui.tsx";
import { GhostRow } from "./Ghost.tsx";

const fail = (e: unknown) => info(e instanceof Error ? e.message : String(e));

export function AreaAsk({ s, areas }: { s: Session; areas: AreaLook[] }) {
  const [busy, setBusy] = useState(false);
  const go = (p: Promise<unknown>) => {
    setBusy(true);
    p.catch(fail).finally(() => setBusy(false));
  };
  const known = (s.areaAsk ?? []).flatMap((o) => { const a = areas.find((x) => x.id && x.id === o.area); return a ? [{ ...o, a }] : []; });
  if (s.ghost) return <GhostRow s={s} />;
  if (s.autoHidden)
    return (
      <div className="rd-aask">
        <span className="rd-aask-q">Ausgeblendet, weil hier einen Tag nichts war.</span>
        <Chip disabled={busy} onClick={() => go(archiveSession(s.id, false))}>Wieder zeigen</Chip>
      </div>
    );
  if (!known.length || s.area || s.archived || s.state === "done") return null;
  return (
    <div className="rd-aask" role="group" aria-label="Wohin gehört die Session?">
      <span className="rd-aask-q">Wohin gehört das?</span>
      {known.map(({ a, project, projectName }) => (
        <Chip key={a.id} disabled={busy} title={projectName ? `${a.name} · ${projectName}` : undefined} onClick={() => go(moveSession(s.id, a.id, project))}>
          <Swatch color={a.color} logo={a.logo} logoFull={a.logoFull} size={a.logo ? 16 : 10} />
          <span className="rd-tr">{projectName ? `${a.name} · ${projectName}` : a.name}</span>
        </Chip>
      ))}
      <Chip disabled={busy} onClick={() => go(moveSession(s.id, null))}>Ohne Bereich</Chip>
    </div>
  );
}

/** The Bereich choice behind the head's "automatisch": the current one first confirms it (the mark goes). */
export const areaItems = (s: Session, areas: AreaLook[]): CtxItem[] => [
  { heading: "Bereich" },
  ...areas.filter((a) => a.id).map((a) => ({ label: a.name, icon: a.id === s.area ? ("check" as const) : undefined, run: () => void moveSession(s.id, a.id).then(() => info(`In ${a.name}.`)).catch(fail) })),
  { label: "Ohne Bereich", run: () => void moveSession(s.id, null).then(() => info("Ohne Bereich.")).catch(fail) },
];

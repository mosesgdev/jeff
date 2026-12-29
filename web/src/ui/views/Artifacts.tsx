// A project's Claude artifacts (Alex, 23 Dec): what the agents of its sessions published, each once, the newest
// first, with its title and the session it came from (server/projects/artifacts.ts). A click opens it where links
// open (the browser pane, else a new window). In the coordinator's column a tab of its own, in a project's plain
// column a card under Projektkontext.
import { useState } from "react";
import { dragProps, linkRef } from "../../lib/drag.ts";
import { useArtifacts, type ProjectArtifact } from "../../lib/projects.ts";
import { activeOf } from "../../lib/sessionOrder.ts";
import { kindLabel } from "../../lib/answer.ts";
import type { Session } from "../../lib/sessions.ts";
import { Icon, cx } from "../ui.tsx";
import { since } from "./Bereich.tsx";

/** When something in the project last happened: asking again after that finds new artifacts. */
export const projectStamp = (sessions: Session[], area: string, project: string) =>
  sessions.reduce((t, s) => ((s.area ?? "") === area && (s.project === project || s.coordinator === project) ? Math.max(t, activeOf(s)) : t), 0);

export function useProjectArtifacts(area: string, project: string | null, sessions: Session[]) {
  return useArtifacts(area, project, project ? projectStamp(sessions, area, project) : 0);
}

/** `own`: in the list of the session it came from, so its name is not said again. */
export function ArtifactRow({ a, onOpen, own }: { a: ProjectArtifact; onOpen: (a: ProjectArtifact) => void; own?: boolean }) {
  const link = linkRef(a.url, a.title);
  return (
    <button type="button" className="rd-cs-row rd-art-row" {...(link ? dragProps(link) : {})} onClick={() => onOpen(a)} title={a.title}>
      <span className="rd-cs-mark">
        <Icon name="doc" size={14} />
      </span>
      <span className="rd-cs-txt">
        <span className="rd-cs-t">
          <span className="rd-tr">{a.title}</span>
        </span>
        {(!own || a.kind) && <span className="rd-cs-l">{[a.kind && kindLabel(a.kind), !own && a.sessionTitle].filter(Boolean).join(" · ")}</span>}
      </span>
      <span className="rd-cs-time">{since(a.at)}</span>
    </button>
  );
}

/** The list (the coordinator's tab): all of them, or a calm line while there are none. */
export function ArtifactList({ list, onOpen, own }: { list: ProjectArtifact[] | null; onOpen: (a: ProjectArtifact) => void; own?: boolean }) {
  if (!list) return <p className="rd-cs-empty">Lädt …</p>;
  if (!list.length) return <p className="rd-cs-empty">Keine Artefakte. Was die Sessions als Claude-Artefakt veröffentlichen, erscheint hier.</p>;
  return (
    <section className="rd-cs-sec" aria-label="Artefakte">
      {list.map((a) => (
        <ArtifactRow key={a.id} a={a} onOpen={onOpen} own={own} />
      ))}
    </section>
  );
}

/** The card in a project's plain column: the newest five, then "Alle N anzeigen"; left out while there are none. */
export function ArtifactCard({ list, onOpen }: { list: ProjectArtifact[] | null; onOpen: (a: ProjectArtifact) => void }) {
  const [all, setAll] = useState(false);
  if (!list?.length) return null;
  return (
    <section className={cx("rd-sc open rd-art-card")} aria-label="Artefakte">
      <div className="rd-sc-h static">
        <span className="rd-sc-ico">
          <Icon name="doc" size={13} />
        </span>
        <span className="rd-sp">Artefakte</span>
        <span className="rd-mono">{list.length}</span>
      </div>
      {(all ? list : list.slice(0, 5)).map((a) => (
        <ArtifactRow key={a.id} a={a} onOpen={onOpen} />
      ))}
      {list.length > 5 && (
        <button type="button" className="rd-sc-more" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? "Weniger" : `Alle ${list.length} anzeigen`}
        </button>
      )}
    </section>
  );
}

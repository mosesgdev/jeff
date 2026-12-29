// The way back in a project's head, the same with its coordinator (Coordinator.tsx) and without one (Bereich.tsx).
import type { AreaLook } from "../areas.ts";
import { Icon, Swatch } from "../ui.tsx";

/** The session Alex came from (index.tsx keeps it in the history entry): its title and the way back to it. */
export type From = { title: string; run: () => void };

/** The way back in a project's head: to the session he came from (Alex, 29 Dec), else to the Bereich. */
export function ProjectBack({ area, from, onBack, project }: { /** the project's settings: back leads to the project */ project?: string; area: AreaLook; from?: From | null; onBack: () => void }) {
  if (from)
    return (
      <button type="button" className="rd-back" onClick={from.run} aria-label={`Zurück zur Session ${from.title}`} data-tip={`Zurück zur Session „${from.title}“`}>
        <Icon name="left" size={14} />
        <span className="rd-tr">{from.title}</span>
      </button>
    );
  if (project)
    return (
      <button type="button" className="rd-back" onClick={onBack} aria-label={`Zurück zu ${project}`} data-tip={`Zurück zu ${project}`}>
        <Icon name="left" size={14} />
        <span className="rd-tr">Projekt</span>
      </button>
    );
  return (
    <button type="button" className="rd-back" onClick={onBack} aria-label={`Zurück zu ${area.name}`} data-tip={`Alle Projekte in ${area.name}`}>
      <Icon name="left" size={14} />
      {area.logo ? <Swatch color={area.color} logo={area.logo} logoFull={area.logoFull} size={16} /> : <span className="rd-swq" style={{ background: area.color, width: 10, height: 10 }} />}
      <span className="rd-tr">{area.name}</span>
    </button>
  );
}

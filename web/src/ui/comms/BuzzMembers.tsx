// The channel header's member faces as Buzz Desktop shows them (src/bundled/channels/ChannelMemberAvatars.tsx):
// up to three faces and the count; a click lists everyone (people first, then agents). Reading only: adding,
// removing and roles stay in Buzz (docs/buzz-parity.md, "Kanalkopf mit Mitgliedern").
import { useRef, useState } from "react";
import type { BuzzPerson } from "../../lib/buzz.ts";
import { useDismiss } from "../ui.tsx";
import { BuzzFace } from "./BuzzFace.tsx";

export function MemberFaces({ members, people, me }: { members: string[]; people: Record<string, BuzzPerson>; me: string | null }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useDismiss(open, () => setOpen(false), ref);
  const name = (pk: string) => people[pk]?.name ?? pk.slice(0, 8);
  const sorted = [...members].sort((a, b) => Number(!!people[a]?.bot) - Number(!!people[b]?.bot) || Number(b === me) - Number(a === me) || name(a).localeCompare(name(b), "de"));
  // Faces of people with a picture first, as Buzz fronts pictured members.
  const front = [...sorted.filter((pk) => people[pk]?.picture), ...sorted.filter((pk) => !people[pk]?.picture)].slice(0, 3);
  if (!members.length) return null;
  return (
    <span className="bz-memw" ref={ref}>
      <button type="button" className="bz-mem" aria-haspopup="dialog" aria-expanded={open} aria-label={`${members.length} Mitglieder ansehen`} data-tip="Mitglieder" onClick={() => setOpen(!open)}>
        <span className="bz-stack">
          {front.map((pk) => (
            <BuzzFace key={pk} name={name(pk)} picture={people[pk]?.picture} bot={people[pk]?.bot} size={20} />
          ))}
        </span>
        <span className="rd-num">{members.length}</span>
      </button>
      {open && (
        <div className="bz-pins bz-mems rd-pop" role="dialog" aria-label="Mitglieder">
          <h3 className="bz-pins-h">
            Mitglieder · <span className="rd-num">{members.length}</span>
          </h3>
          <ul>
            {sorted.map((pk) => (
              <li key={pk} className="bz-memr">
                <BuzzFace name={name(pk)} picture={people[pk]?.picture} bot={people[pk]?.bot} size={24} />
                <span className="rd-tr rd-sp">{name(pk)}</span>
                {pk === me ? <span className="bz-meta">Du</span> : people[pk]?.bot ? <span className="bz-meta">Agent</span> : null}
              </li>
            ))}
          </ul>
          <p className="bz-mems-n">Mitglieder hinzufügen oder entfernen geht in Buzz.</p>
        </div>
      )}
    </span>
  );
}

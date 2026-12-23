// "In Arbeit": an Eingang item that became a session. It shows what the session does right now and links
// forward to it. When the session needs Alex, the card carries Jeff's question and the quick answers
// (choices, a short reply, Erlauben/Ablehnen) so he can answer without leaving the Eingang.
import type { AreaLook } from "../areas.ts";
import type { Item } from "../eingang/model.ts";
import { shelfTip } from "../eingang/model.ts";
import type { ItemState } from "../eingang/store.ts";
import { cleanPreview } from "../../lib/preview.ts";
import type { Session } from "../../lib/sessions.ts";
import { Button, Dot, IconButton, IconSwap, Tag, WorkDot } from "../ui.tsx";
import { QuickButtons, QuickReply, useQuickAnswer } from "../views/QuickAnswer.tsx";

export function WorkCard({ it, s, session, areas, agent, onSession, onAct }: { it: Item; s: ItemState; session?: Session; areas: AreaLook[]; agent: string; onSession: (id: string) => void; onAct: (kind: "done" | "later") => void }) {
  const w = s.work!;
  const a = areas.find((x) => x.id === (w.area ?? it.area));
  const need = !!w.need;
  const q = useQuickAnswer(need ? session : undefined);
  const mins = Math.max(1, Math.floor((Date.now() - w.t0) / 60000) + 1);
  const now = cleanPreview(session?.preview) || (session ? "Läuft" : "Startet");
  const open = () => w.session && onSession(w.session);
  return (
    <article className={"rd-card rd-wcard" + (need ? " need" : "")} data-card={it.id}>
      <header className="rd-card-h">
        <IconSwap on={!need} a={<WorkDot color={a?.color} />} b={<span style={{ padding: "0 var(--s1)" }}><Dot kind="b" /></span>} />
        <span className="rd-tr rd-sp" title={it.title}>
          {it.title}
        </span>
        {!need && <span className="rd-wst">seit {mins} min</span>}
        {a && (
          <Tag color={a.color} logo={a.logo} logoFull={a.logoFull} onClick={open} title={`Session in ${a.name} öffnen`}>
            {a.name}
          </Tag>
        )}
      </header>
      <div className="rd-card-b">
        {need ? (
          <p className="rd-wq">{now}</p>
        ) : (
          <p className="rd-wstep">
            <span className="rd-i4">Gerade:</span>
            <span className="rd-tr">{now}</span>
          </p>
        )}
        {need && session && <QuickReply q={q} agent={agent} className="rd-nreply rd-wreply" />}
      </div>
      <footer className="rd-card-f">
        {need && session ? (
          <QuickButtons q={q} s={session} />
        ) : null}
        {w.session && (
          <Button size="sm" variant={need && session ? "quiet" : undefined} onClick={open}>
            Session öffnen ↗
          </Button>
        )}
        <span className="rd-sp" />
        <IconButton icon="bell" size={13} label="Später" onClick={() => onAct("later")} />
        <IconButton icon="check" size={13} label={shelfTip(it, null)} onClick={() => onAct("done")} />
      </footer>
    </article>
  );
}

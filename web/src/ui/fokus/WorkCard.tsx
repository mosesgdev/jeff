// "In Arbeit": an Eingang item that became a session. It shows what the session does right now and links
// forward to it; when the session needs Alex it turns blue, when it finishes the item comes back.
import type { AreaLook } from "../areas.ts";
import type { Item } from "../eingang/model.ts";
import { shelfTip } from "../eingang/model.ts";
import type { ItemState } from "../eingang/store.ts";
import type { Session } from "../../lib/sessions.ts";
import { Button, Dot, IconButton, IconSwap, JeffAvatar, Swatch, WorkDot } from "../ui.tsx";

export function WorkCard({ it, s, session, areas, agent, onSession, onAct }: { it: Item; s: ItemState; session?: Session; areas: AreaLook[]; agent: string; onSession: (id: string) => void; onAct: (kind: "done" | "later") => void }) {
  const w = s.work!;
  const a = areas.find((x) => x.id === (w.area ?? it.area));
  const need = !!w.need;
  const mins = Math.max(1, Math.floor((Date.now() - w.t0) / 60000) + 1);
  const now = session?.preview?.trim() || (session ? "arbeitet" : "startet");
  return (
    <article className="rd-card" data-card={it.id}>
      <header className="rd-card-h" style={{ background: "color-mix(in srgb, #888888 6%, var(--stage))" }}>
        <IconSwap on={!need} a={<WorkDot color={a?.color} />} b={<Dot kind="b" style={{ margin: "0 4px" }} />} />
        <span className="rd-tr rd-sp">{it.title}</span>
        <span className={"rd-wst" + (need ? " rd-blue" : "")}>{need ? "Braucht dich in der Session" : `${agent} arbeitet daran · seit ${mins} min`}</span>
      </header>
      <div className="rd-card-b">
        <p className={"rd-wstep" + (need ? " rd-blue" : "")}>
          <JeffAvatar k={"w" + it.id} size={32} mode={need ? "need" : "work"} style={{ margin: -6 }} />
          {need ? (
            <span>
              {agent} hat eine Frage: {now}
            </span>
          ) : (
            <>
              <span className="rd-i4">Gerade:</span>
              <span className="rd-tr">{now}</span>
            </>
          )}
        </p>
        {w.session && (
          <button type="button" className="rd-wfwd" onClick={() => onSession(w.session!)}>
            {a && <Swatch color={a.color} size={10} />}
            <span>{a?.name ?? "Session"}</span>
            <span className="rd-i4">›</span>
            <span className="rd-tr rd-sp">{session?.title ?? w.title}</span>
          </button>
        )}
      </div>
      <footer className="rd-card-f">
        {w.session && (
          <Button size="sm" onClick={() => onSession(w.session!)}>
            {need ? "Zur Frage ↗" : "Zur Session ↗"}
          </Button>
        )}
        <IconButton icon="bell" size={13} label="Später" onClick={() => onAct("later")} />
        <IconButton icon="check" size={13} label={shelfTip(it, null)} onClick={() => onAct("done")} />
      </footer>
    </article>
  );
}

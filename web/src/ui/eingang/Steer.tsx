// Steuern (DESIGN.md "Steuern"): Alex tells Jeff right in the card what to change about the draft. "Steuern" in
// the foot turns the buttons into one inline field (his avatar, a pill with "@Jeff"); a send goes the Fokus way
// (focSay → /api/ask, one chat per item), Jeff rewrites the draft in place (undo), and the rounds stay under the
// draft as comments. Typed text survives Esc and a click outside; only a send empties the field.
import { useRef, useSyncExternalStore } from "react";
import { Avatar, Button, Composer, JeffStatic, useDismiss } from "../ui.tsx";
import { closed, steer, when, type SteerAct, type SteerState } from "../../lib/steer.ts";
import { focSay, focUndo, fxOf } from "../fokus/ops.ts";
import { preparedHtml } from "./Cards.tsx";
import { requestDraft } from "../../lib/drafts.ts";
import { stOf, useEin } from "./store.ts";
import type { Item } from "./model.ts";

/* One steer field per item, kept while the app runs; the typed text also outlives a reload (localStorage). */
const KEY = "jeff.steer.";
const mem = new Map<string, SteerState>();
const subs = new Set<() => void>();
let version = 0;
const read = (id: string): SteerState => {
  let s = mem.get(id);
  if (!s) {
    let text = "";
    try {
      text = localStorage.getItem(KEY + id) ?? "";
    } catch {
      /* none kept */
    }
    s = { ...closed, text };
    mem.set(id, s);
  }
  return s;
};
export function steerDo(id: string, a: SteerAct) {
  const s = steer(read(id), a);
  mem.set(id, s);
  try {
    s.text ? localStorage.setItem(KEY + id, s.text) : localStorage.removeItem(KEY + id);
  } catch {
    /* the text stays in memory */
  }
  version++;
  subs.forEach((f) => f());
}
/** Re-render on any steer field change (the Eingang list, which swaps a card's foot). */
export const useSteers = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => version,
  );
export const useSteer = (id: string) =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => read(id),
  );

/** The card shows a draft: Jeff's own, or one taken over in Fokus (mail and chat show that). */
const hasDraft = (it: Item) => preparedHtml(it) != null || (stOf(it.id).text != null && (it.body.k === "mail" || it.body.k === "chat"));
/** A card can be steered when it shows a draft, or when it waits for Alex's answer (Jeff drafts one first). */
export const steerable = (it: Item) => hasDraft(it) || !!it.reply;

/** "Steuern" in a card's foot. On a card without a draft it asks Jeff for one first (the field opens at once). */
export function SteerButton({ it }: { it: Item }) {
  const open = () => {
    const r = it.reply;
    if (!hasDraft(it) && r && r.state !== "working" && r.state !== "ready") void requestDraft(r.key).catch(() => {});
    steerDo(it.id, { t: "open" });
  };
  return (
    <Button size="sm" icon="edit" onClick={open}>
      Steuern
    </Button>
  );
}

/** The inline steer field that replaces the foot's buttons. */
export function SteerRow({ it, user, agent }: { it: Item; user: string; agent: string }) {
  useEin();
  const s = useSteer(it.id);
  const busy = !!fxOf(it.id).busy;
  const box = useRef<HTMLDivElement>(null);
  const close = () => steerDo(it.id, { t: "close" });
  useDismiss(s.open, close, box);
  // Until Jeff's draft is there, Alex can type but not send: a steer changes a draft.
  const ready = hasDraft(it);
  const send = (t: string) => {
    if (busy || !ready) return;
    steerDo(it.id, { t: "sent" });
    void focSay({ it, user, agent, draft: () => preparedHtml(it) }, t, { steer: true });
  };
  return (
    <div className="rd-card-f rd-sfoot" ref={box}>
      <Composer
        variant="inline"
        avatar={<Avatar name={user} me size={26} />}
        token={s.token ? `@${agent}` : null}
        onUntoken={() => steerDo(it.id, { t: "untoken" })}
        onEscape={close}
        placeholder={ready ? `Sag ${agent}, was er ändern soll …` : `${agent} entwirft zuerst eine Antwort …`}
        label={`${agent} steuern`}
        value={s.text}
        onChange={(v) => steerDo(it.id, { t: "type", text: v })}
        onSend={send}
        disabled={busy}
        multiline
        autoFocus
      />
    </div>
  );
}

/** The steer rounds under the draft: Alex's comment, then Jeff's answer when it was one (a rewrite shows on top
 *  instead), and while Jeff works one quiet line. */
export function SteerThread({ it, user, agent }: { it: Item; user: string; agent: string }) {
  useEin();
  const f = fxOf(it.id);
  const rows: React.ReactNode[] = [];
  f.msgs.forEach((m, i) => {
    if (m.r !== "u" || !m.steer) return;
    rows.push(
      <div key={"u" + i} className="rd-scm">
        <Avatar name={user} me size={26} />
        <div className="rd-scm-b">
          <div className="rd-scm-h">
            <span className="rd-scm-n">Du</span>
            <span className="rd-scm-t">{when(m.at)}</span>
          </div>
          <p className="rd-scm-x">
            <span className="rd-ctok">@{agent}</span> {m.t}
          </p>
        </div>
      </div>,
    );
    const a = f.msgs[i + 1];
    if (a && a.r === "j" && a.chg == null)
      rows.push(
        <div key={"j" + i} className="rd-scm">
          <span className="rd-scm-j">
            <JeffStatic size={26} />
          </span>
          <div className="rd-scm-b">
            <div className="rd-scm-h">
              <span className="rd-scm-n">{agent}</span>
              <span className="rd-scm-t">{when(a.at)}</span>
            </div>
            <p className={"rd-scm-x" + (a.err ? " rd-i3" : "")}>{a.t}</p>
          </div>
        </div>,
      );
  });
  const last = f.msgs[f.msgs.length - 1];
  if (f.busy && last?.r === "u" && last.steer)
    rows.push(
      <div key="busy" className="rd-scm" role="status">
        <span className="rd-scm-j">
          <JeffStatic size={26} />
        </span>
        <div className="rd-scm-b">
          <div className="rd-scm-h">
            <span className="rd-scm-n">{agent}</span>
            <span className="rd-scm-t rd-fbusy">schreibt um …</span>
          </div>
        </div>
      </div>,
    );
  return rows.length ? <div className="rd-sth">{rows}</div> : null;
}

/** Jeff's line on top of the card after a steer rewrote the draft: what he changed, with undo. */
export function SteerTop({ it, agent }: { it: Item; agent: string }) {
  useEin();
  const f = fxOf(it.id);
  let k = -1;
  for (let i = f.msgs.length - 1; i > 0; i--)
    if (f.msgs[i].r === "j" && f.msgs[i].chg != null && f.msgs[i - 1].steer) {
      k = i;
      break;
    }
  if (k < 0) return null;
  const m = f.msgs[k];
  const c = f.ch[m.chg!];
  return (
    <div className="rd-stop">
      <JeffStatic size={20} />
      <span className="rd-stop-n">{agent}</span>
      <span className="rd-stop-t">{m.t}</span>
      {c?.undone ? (
        <span className="rd-stop-u">Rückgängig gemacht</span>
      ) : (
        <button type="button" className="rd-link" onClick={() => focUndo(it, m.chg!)}>
          Rückgängig
        </button>
      )}
    </div>
  );
}

/** Whether the card's steer field is open (read during render; the card re-renders through useSteer's store). */
export const steerOpen = (id: string) => read(id).open;

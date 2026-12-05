// Answering a waiting session without opening it: Jeff's offered choices as buttons, an inline reply,
// or Erlauben/Ablehnen for an approval. Used by the Braucht-dich rows and the Eingang cards alike.
import { useState } from "react";
import { choicesOf } from "../../lib/preview.ts";
import { answerSession, sendToSession, type Session } from "../../lib/sessions.ts";
import { info } from "../eingang/store.ts";
import { Button } from "../ui.tsx";

const fail = (e: unknown) => info(`Hat nicht geklappt: ${e instanceof Error ? e.message : String(e)}`);

export function useQuickAnswer(s: Session | undefined) {
  const [reply, setReply] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const approval = !!s && s.state === "waiting" && (s.preview ?? "").startsWith("Freigabe:");
  const choices = s && !approval ? choicesOf(s.preview) : [];
  const go = (p: Promise<unknown>, done: string) => {
    setBusy(true);
    p.then(() => (setReply(null), info(done)))
      .catch(fail)
      .finally(() => setBusy(false));
  };
  const send = (t: string) => s && t.trim() && go(s.state === "waiting" ? answerSession(s.id, { text: t }) : sendToSession(s.id, t), "Gesendet.");
  return { reply, setReply, busy, approval, choices, send, go };
}
export type Quick = ReturnType<typeof useQuickAnswer>;

/** The buttons: choices or Antworten, or Erlauben/Ablehnen. */
export function QuickButtons({ q, s, noReply }: { q: Quick; s: Session; /** "Antworten" sits elsewhere (the card footer). */ noReply?: boolean }) {
  if (q.approval)
    return (
      <>
        <Button size="sm" variant="primary" disabled={q.busy} onClick={() => q.go(answerSession(s.id, { choice: "once" }), "Erlaubt.")}>
          Erlauben
        </Button>
        <Button size="sm" disabled={q.busy} onClick={() => q.go(answerSession(s.id, { choice: "deny" }), "Abgelehnt.")}>
          Ablehnen
        </Button>
      </>
    );
  return (
    <>
      {q.choices.map((c) => (
        <Button key={c} size="sm" disabled={q.busy} onClick={() => q.send(c)}>
          {c}
        </Button>
      ))}
      {!noReply && (
        <Button size="sm" variant={q.choices.length ? "quiet" : undefined} disabled={q.busy} onClick={() => q.setReply(q.reply == null ? "" : null)}>
          Antworten
        </Button>
      )}
    </>
  );
}

/** The inline reply field, shown after "Antworten". */
export function QuickReply({ q, agent, className = "rd-nreply" }: { q: Quick; agent: string; className?: string }) {
  if (q.reply == null) return null;
  return (
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        q.send(q.reply ?? "");
      }}
    >
      <input autoFocus className="rd-nin" value={q.reply} placeholder={`Antwort an ${agent}`} disabled={q.busy} onChange={(e) => q.setReply(e.target.value)} onKeyDown={(e) => e.key === "Escape" && q.setReply(null)} />
      <Button size="sm" variant="primary" disabled={q.busy || !q.reply.trim()}>
        Senden
      </Button>
    </form>
  );
}

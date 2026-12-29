// The ghost (Alex, 29 Dec; PRODUCT.md "Wegwerf-Chat", DESIGN.md "Wegwerf-Chat"): top right in the empty new chat it
// switches the next chat to a Wegwerf-Chat and back; while one is open it says so and leads there. A part of its own:
// it needs the session list and a way to open one, nothing of the page it stands on.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { carryDraft, ghostSay, openGhost, setGhostMode, useGhostMode, useGhostSaid } from "../../lib/ghost.ts";
import { askFocus } from "../../lib/launcher.ts";
import { ownKind } from "../../lib/homeStatus.ts";
import { endGhost, keepGhost, type Session } from "../../lib/sessions.ts";
import { Chip, cx, Toast } from "../ui.tsx";

export const GHOST_LINE = "Wegwerf-Chat. Er steht in keiner Liste.";

const BODY = "M3 17.2V9a7 7 0 0 1 14 0v8.2q-.4 1.7-1.8.5-1.4-1.9-2.8 0-2.4 2.6-4.8 0-1.4-1.9-2.8 0-1.4 1.2-1.8-.5Z";
const EYES = "M6.15 9a1.25 1.6 0 1 0 2.5 0a1.25 1.6 0 1 0-2.5 0ZM11.35 9a1.25 1.6 0 1 0 2.5 0a1.25 1.6 0 1 0-2.5 0Z";
/** Off: its outline with eyes. On: filled, the eyes are holes. */
export function GhostIcon({ size = 16 }: { size?: number }) {
  return (
    <svg className="rd-ghost-i" width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <path d={BODY} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path className="fill" d={BODY + EYES} fill="currentColor" fillRule="evenodd" />
      <path className="eyes" d={EYES} fill="currentColor" />
    </svg>
  );
}

function GhostSaid() {
  const t = useGhostSaid();
  const stage = document.querySelector(".rd-stage");
  return t && stage ? createPortal(<Toast float>{t}</Toast>, stage) : null;
}

function GhostSwitch({ sessions, onOpen }: { sessions: Session[]; onOpen: (id: string) => void }) {
  const on = useGhostMode();
  const open = openGhost(sessions);
  // It belongs to this empty chat: gone with the page.
  useEffect(() => () => setGhostMode(false), []);
  if (open && !on) {
    const waits = ownKind({ ...open, archived: false }).k === "need";
    return (
      <button type="button" className="rd-ghost open" onClick={() => (carryDraft(open.id), onOpen(open.id))} data-tip={open.title}>
        <GhostIcon />
        <span>{waits ? "Wegwerf-Chat wartet auf dich" : "Wegwerf-Chat offen"}</span>
      </button>
    );
  }
  return (
    <button type="button" className={cx("rd-ghost", on && "on")} onClick={() => (setGhostMode(!on), askFocus())} aria-pressed={on} aria-label="Wegwerf-Chat" data-tip={on ? "Wegwerf-Chat ausschalten" : "Wegwerf-Chat"}>
      <GhostIcon />
    </button>
  );
}

export const GhostButton = (p: { sessions: Session[]; onOpen: (id: string) => void }) => (
  <>
    <GhostSwitch {...p} />
    <GhostSaid />
  </>
);

/** The line above the start composer while the ghost is on. */
export const GhostLine = () => (
  <div className="rd-aask ghost start" role="status">
    <span className="rd-aask-q">{GHOST_LINE}</span>
  </div>
);

/** The same line in the chat itself, with its two ways out. */
export function GhostRow({ s }: { s: Session }) {
  const [busy, setBusy] = useState(false);
  const go = (p: Promise<unknown>, then: () => void) => {
    setBusy(true);
    p.then(then, (e) => ghostSay(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };
  const works = s.state === "running" && !s.heldByWorkers;
  const end = () =>
    go(endGhost(s.id), () => {
      ghostSay(works ? "Weggelegt. Jeff schreibt seine Antwort noch fertig, die Suche findet den Chat." : "Weggelegt. Die Suche findet den Chat.");
      location.hash = "jeff";
    });
  return (
    <div className="rd-aask ghost" role="group" aria-label="Wegwerf-Chat">
      <span className="rd-aask-q">{s.ghostEnded ? "Weggelegt. Die Suche findet diesen Chat." : GHOST_LINE}</span>
      <Chip disabled={busy} onClick={() => go(keepGhost(s.id), () => {})}>Behalten</Chip>
      {!s.ghostEnded && <Chip disabled={busy} onClick={end}>Beenden</Chip>}
      <GhostSaid />
    </div>
  );
}

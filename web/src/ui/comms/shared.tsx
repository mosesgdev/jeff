// Shared parts of the module pages Buzz, Mail and WhatsApp (DESIGN.md section 9, "Module surfaces"):
// German time labels, the send (goes out at once; on failure the text goes back into the composer)
// and the quiet connection line.
import { shortDate, deFormat } from "../../lib/dates.ts";
import { useEffect, useState, type ReactNode } from "react";
import { Button, Toast } from "../ui.tsx";

const two = (n: number) => String(n).padStart(2, "0");
/** "14:02" */
export const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
/** Day separator: "Heute", "Gestern", "Mittwoch, 2. Dezember". */
export const dayLabel = (ms: number) => {
  const d = new Date(ms);
  const now = new Date();
  if (sameDay(d, now)) return "Heute";
  if (sameDay(d, new Date(Date.now() - 864e5))) return "Gestern";
  return deFormat(d, { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
};
/** Messages grouped by day, each with its index in the whole list. A day's pill sticks only within its
 *  own group, so the next day pushes it away instead of all pills piling up at the top. */
export function byDay<T>(list: T[], ms: (x: T) => number) {
  const out: { label: string; items: { m: T; i: number }[] }[] = [];
  list.forEach((m, i) => {
    const label = dayLabel(ms(m));
    if (out[out.length - 1]?.label !== label) out.push({ label, items: [] });
    out[out.length - 1].items.push({ m, i });
  });
  return out;
}
/** Short time in a list: "14:02" today, "Gestern", "Mo" this week, else "02.12." (the app's one short date). */
export const shortTime = (ms: number) => {
  const d = new Date(ms);
  const now = new Date();
  if (sameDay(d, now)) return hhmm(ms);
  if (sameDay(d, new Date(Date.now() - 864e5))) return "Gestern";
  if (Date.now() - ms < 6 * 864e5) return deFormat(d, { weekday: "short" }).replace(/\.$/, "");
  return shortDate(ms);
};
/** "vor 5 Min.", "vor 3 Std.", "vor 2 Tagen" */
export const ago = (ms: number) => {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return "gerade eben";
  if (s < 3600) return `vor ${Math.floor(s / 60)} Min.`;
  if (s < 86400) return `vor ${Math.floor(s / 3600)} Std.`;
  const d = Math.floor(s / 86400);
  return d === 1 ? "vor einem Tag" : `vor ${d} Tagen`;
};

export interface Sending {
  id: string;
  /** Where it shows up in the page while it goes out (a channel, a chat, a mail). */
  place: string;
  text: string;
  /** Buzz files that go with the text; back in the composer if the send fails. */
  files?: import("../../lib/buzz.ts").BuzzFile[];
}
export type SendSpec = Omit<Sending, "id"> & {
  run: () => Promise<unknown>;
  /** Called after a failed send, besides the restore event (e.g. Mail puts its draft back). */
  onFail?: () => void;
};

/** Sends go out at once (Alex, 9 Dec 2026: "einfach sofort abschicken"), no hold and no Rückgängig.
 *  While the call runs the message shows in the page as "sendet …"; the real one replaces it when it
 *  arrives. On failure the text goes back into the composer, through `restoreEvent` ({ place, text, files }) or the
 *  send's own `onFail` (Buzz: lib/buzzDraft.ts, which also reaches a composer that is not open), and a short note says "Nicht gesendet – nochmal?". */
export function useSend(restoreEvent?: string) {
  const [sending, setSending] = useState<Sending[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const send = ({ run, onFail, ...s }: SendSpec) => {
    const x: Sending = { ...s, id: Math.random().toString(36).slice(2) };
    setSending((l) => [...l, x]);
    setNote(null);
    run().then(
      () => setSending((l) => l.filter((y) => y.id !== x.id)),
      (e) => {
        setSending((l) => l.filter((y) => y.id !== x.id));
        if (restoreEvent) window.dispatchEvent(new CustomEvent(restoreEvent, { detail: x }));
        onFail?.();
        const why = String(e?.message ?? e ?? "").trim();
        setNote(`Nicht gesendet – nochmal?${why ? ` (${why.slice(0, 80)})` : ""}`);
      },
    );
  };
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 5000);
    return () => clearTimeout(t);
  }, [note]);
  return { sending, send, note, setNote };
}

/** The one toast of a module page: a short note (sends have no toast while they go out). */
export function CommsToast({ note }: { note: string | null }) {
  if (note) return <Toast float>{note}</Toast>;
  return null;
}

/** Quiet state of a source that is not there: one sentence, at most one way on. */
export function Quiet({ children, action, onAction }: { children: ReactNode; action?: string; onAction?: () => void }) {
  return (
    <div className="rd-empty mo-quiet">
      <p>{children}</p>
      {action && (
        <Button size="sm" onClick={onAction}>
          {action}
        </Button>
      )}
    </div>
  );
}

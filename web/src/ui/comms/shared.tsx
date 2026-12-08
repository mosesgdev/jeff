// Shared parts of the module pages Buzz, Mail and WhatsApp (DESIGN.md section 9, "Module surfaces"):
// German time labels, the held send (8 s with Rückgängig, then it really goes out) and the quiet
// connection line.
import { useEffect, useRef, useState, type ReactNode } from "react";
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
  return d.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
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
/** Short time in a list: "14:02" today, "Gestern", "Mo" this week, else "2. Dez". */
export const shortTime = (ms: number) => {
  const d = new Date(ms);
  const now = new Date();
  if (sameDay(d, now)) return hhmm(ms);
  if (sameDay(d, new Date(Date.now() - 864e5))) return "Gestern";
  if (Date.now() - ms < 6 * 864e5) return d.toLocaleDateString("de-DE", { weekday: "short" }).replace(/\.$/, "");
  return d.toLocaleDateString("de-DE", { day: "numeric", month: "short" }).replace(/\.$/, "");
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

export interface Held {
  id: string;
  /** What the toast says while it waits, e.g. "Wird an #bugs gesendet". */
  label: string;
  /** Where it shows up in the page while held (a channel, a chat, a mail). */
  place: string;
  text: string;
  /** Buzz files that go with the text; back in the composer on Rückgängig. */
  files?: import("../../lib/buzz.ts").BuzzFile[];
  run: () => Promise<unknown>;
  t0: number;
}

/** A send is held 8 s with Rückgängig, then it goes out. One at a time: a second send makes the first final. */
export function useHeldSend(onError: (text: string, err: string) => void) {
  const [held, setHeld] = useState<Held | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const ref = useRef<Held | null>(null);
  const timer = useRef(0);
  const fire = () => {
    const h = ref.current;
    ref.current = null;
    clearTimeout(timer.current);
    setHeld(null);
    if (!h) return;
    h.run().then(
      () => {},
      (e) => onError(h.text, String(e?.message ?? e)),
    );
  };
  const hold = (h: Omit<Held, "id" | "t0">) => {
    if (ref.current) fire();
    const x = { ...h, id: Math.random().toString(36).slice(2), t0: Date.now() };
    ref.current = x;
    setHeld(x);
    setNote(null);
    timer.current = window.setTimeout(fire, 8000);
  };
  const undo = () => {
    const h = ref.current;
    clearTimeout(timer.current);
    ref.current = null;
    setHeld(null);
    return h;
  };
  // Leaving the page sends what was held, like the 8 s would have.
  useEffect(() => () => void (ref.current && fire()), []);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(t);
  }, [note]);
  return { held, hold, undo, note, setNote };
}

/** The one toast of a module page: the held send with its bar, or a short note. */
export function CommsToast({ held, note, onUndo }: { held: Held | null; note: string | null; onUndo: () => void }) {
  if (held)
    return (
      <Toast key={held.id} float bar action="Rückgängig" onAction={onUndo}>
        {held.label}
      </Toast>
    );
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

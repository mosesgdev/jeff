// The one sidebar button (Alex, 21 Dec: never two sidebar icons side by side). What it does depends on the moment:
// a pane folded the list beside a session away ("Liste zeigen", Split.tsx), the browser took the whole content area
// ("Session einblenden", SessionPane.tsx). While a rail stands, its sidebar button does that (Rail.tsx) and the heads'
// own buttons (class rd-list-btn) hide; with the navbar on top or in Fokusmodus the heads show them.
import { useEffect, useState } from "react";

/** `rank`: the higher one wins (the session hidden behind a full pane comes before a folded list). */
export type SideAction = { label: string; run: () => void; rank: number };
const EVENT = "jeff-side-action";
let stack: SideAction[] = [];
const top = () => stack.reduce<SideAction | null>((b, a) => (!b || a.rank >= b.rank ? a : b), null);

/** Claims the sidebar button while mounted; the highest rank wins, then the latest. Returns the release. */
export function claimSide(a: SideAction): () => void {
  stack = [...stack, a];
  window.dispatchEvent(new Event(EVENT));
  return () => {
    stack = stack.filter((x) => x !== a);
    window.dispatchEvent(new Event(EVENT));
  };
}

/** What the sidebar button does now, or null (then it opens and closes the rail). */
export function useSideAction(): SideAction | null {
  const [a, setA] = useState<SideAction | null>(top);
  useEffect(() => {
    const on = () => setA(top());
    on();
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return a;
}

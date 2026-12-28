// The stored draft of a Buzz composer (one per place: channel, DM or thread), and the one way anything else puts text
// into it: Jeff's draft ("In Nachricht übernehmen") and a failed send. Added text joins what is there, it never
// replaces it. An open composer takes the addition itself (its field is newer than the store); without one the store
// is merged, and the composer finds it when it opens.
import type { BuzzFile } from "./buzz.ts";

/** Someone picked for a mention: notified, or named quietly ("@."). */
export type Pick = { pk: string; name: string; quiet?: boolean };
/** What a draft holds besides its text. `links`: "#name" picked from the list → the channel's id; `add`: people outside
 *  the channel to add on sending; `also`: a thread reply that also goes to the channel. */
export type DraftMore = { files: BuzzFile[]; links: [string, string][]; add: string[]; also: boolean };
export type DraftAdd = Partial<DraftMore> & {
  text: string;
  picks?: Pick[];
  /** "below": under what is there (Jeff's draft). "above": it was written first (a failed send). */
  at: "above" | "below";
  /** The field gets the focus, caret at the end. */
  focus?: boolean;
};
const NONE: DraftMore = { files: [], links: [], add: [], also: false };

export const draftKey = (c: string, ch: string, root: string | null) => `jeff.buzz.draft:${c}:${ch}:${root ?? ""}`;
const read = <T,>(k: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(k) ?? "null") as T | null;
  } catch {
    return null;
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v) localStorage.setItem(k, v);
    else localStorage.removeItem(k);
  } catch {
    /* storage full or blocked: the open field still has it */
  }
};
export const storedText = (key: string) => localStorage.getItem(key) ?? "";
export const storeText = (key: string, v: string) => write(key, v);
export const storedPicks = (key: string) => read<Pick[]>(key + ":who") ?? [];
export const storePicks = (key: string, l: Pick[]) => write(key + ":who", l.length ? JSON.stringify(l) : null);
export const storedMore = (key: string): DraftMore => ({ ...NONE, ...read<Partial<DraftMore>>(key + ":more") });
export const storeMore = (key: string, m: DraftMore) => write(key + ":more", m.files.length || m.links.length || m.add.length || m.also ? JSON.stringify(m) : null);

/** Both texts, a blank line between them. Taking the same draft twice adds it once. */
export function joinDraft(cur: string, add: string, at: "above" | "below"): string {
  if (!add.trim()) return cur;
  if (!cur.trim()) return add;
  if (at === "above") return add.trimEnd() + "\n\n" + cur;
  return cur === add || cur.endsWith("\n\n" + add) ? cur : cur.trimEnd() + "\n\n" + add;
}
/** What is there wins over what comes back (the same person, the same channel name). */
export const joinPicks = (cur: Pick[], add: Pick[] = []) => [...cur, ...add.filter((x) => !cur.some((y) => y.pk === x.pk))];
export const joinMore = <F extends BuzzFile>(cur: Omit<DraftMore, "files"> & { files: F[] }, a: DraftAdd, empty: boolean): Omit<DraftMore, "files"> & { files: (F | BuzzFile)[] } => ({
  files: [...(a.files ?? []), ...cur.files],
  links: [...(a.links ?? []).filter(([n]) => !cur.links.some(([m]) => m === n)), ...cur.links],
  add: [...new Set([...cur.add, ...(a.add ?? [])])],
  // "Auch an #… senden" was meant for the failed text alone: over a new one it stays as Alex has it now
  also: cur.also || (empty && !!a.also),
});

const open = new Map<string, (a: DraftAdd) => void>();
let focusNext: string | null = null;
/** An open composer: it takes additions for its place from now on. */
export function onDraftAdd(key: string, take: (a: DraftAdd) => void) {
  open.set(key, take);
  return () => void (open.get(key) === take && open.delete(key));
}
/** Asked once by a composer that just opened: was it opened to go on with an added draft? */
export const wantsFocus = (key: string) => focusNext === key && ((focusNext = null), true);

export function addToDraft(key: string, a: DraftAdd) {
  const take = open.get(key);
  if (take) return take(a);
  const cur = storedText(key);
  storeText(key, joinDraft(cur, a.text, a.at));
  storePicks(key, joinPicks(storedPicks(key), a.picks));
  storeMore(key, joinMore(storedMore(key), a, !cur.trim()));
  if (a.focus) focusNext = key;
}

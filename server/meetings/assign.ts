// Which project a meeting belongs to (Alex, 8 Dec): Alex's own correction first, then the project's name in the
// title (as legacy-app projectsOf did), then the calendar invite (its title and description), then the people: a
// project's listed people, or guests who so far met Alex only about that one project. Pure, no I/O.
// A closed project (Abschließen, 10 Dec) takes no new meetings on its own; Alex's own correction still holds.

export type Candidate = { id: string; area: string; name: string; aliases?: string[]; people?: string[]; closed?: number | null };
export type Placed = { area: string; project: string | null; by: "manuell" | "titel" | "einladung" | "teilnehmer" | "bereich" | "inhalt" };
export type MeetingFacts = {
  title: string;
  /** Names of the people in it (not Alex). */
  people: string[];
  /** Their addresses (server only), lower case. */
  emails?: string[];
  /** The calendar invite, when Jeff knows it: its description and its attendees' names and addresses. */
  invite?: { text: string; people: string[] } | null;
};

const esc = (s: string) => s.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The name as a whole word in the text; names under 4 letters never match ("HV" would be everywhere). */
export const mentions = (text: string, name: string) => name.length >= 4 && new RegExp(`(^|[^\\p{L}\\p{N}])${esc(name)}([^\\p{L}\\p{N}]|$)`, "u").test(text.toLowerCase());

/** The projects a text names, the most specific (longest name) first. */
export function named(text: string, projects: Candidate[]): Candidate[] {
  const hits = projects
    .map((p) => ({ p, len: Math.max(0, ...[p.name, ...(p.aliases ?? [])].filter((n) => mentions(text, n)).map((n) => n.length)) }))
    .filter((x) => x.len > 0);
  return hits.sort((a, b) => b.len - a.len).map((x) => x.p);
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Someone in the meeting the project lists by name or address. */
function listed(p: Candidate, people: string[], emails: string[]) {
  return (p.people ?? []).some((x) => (x.includes("@") ? emails.includes(x.toLowerCase()) : people.some((n) => same(n, x) || n.toLowerCase().startsWith(`${x.toLowerCase()} `))));
}

/** Guests → project, learned from the meetings already placed by title, invite or Alex: a person counts for a
 *  project when at least two of their meetings are in it and it holds most of their meetings. Team members, who are
 *  in everything, never get there. */
export function learnPeople(placed: { people: string[]; key: string | null }[]): Map<string, string> {
  const per = new Map<string, Map<string, number>>();
  const total = new Map<string, number>();
  for (const m of placed)
    for (const n of m.people) {
      const k = n.toLowerCase();
      total.set(k, (total.get(k) ?? 0) + 1);
      if (!m.key) continue;
      const c = per.get(k) ?? new Map<string, number>();
      c.set(m.key, (c.get(m.key) ?? 0) + 1);
      per.set(k, c);
    }
  const out = new Map<string, string>();
  for (const [k, c] of per) {
    if (c.size !== 1) continue;
    const [key, n] = [...c][0];
    if (n >= 2 && n / (total.get(k) ?? n) > 0.5) out.set(k, key);
  }
  return out;
}

export const keyOf = (p: { area: string; id: string }) => `${p.area}/${p.id}`;

/** Where a meeting goes. `areas`: Bereich names, for a meeting that names a Bereich but none of its projects. */
export function place(m: MeetingFacts, projects: Candidate[], o: { manual?: { area: string; project: string | null } | null; learned?: Map<string, string>; areas?: { id: string; name: string }[]; fallback?: string | null } = {}): Placed | null {
  if (o.manual) return { ...o.manual, by: "manuell" };
  projects = projects.filter((p) => !p.closed);
  const t = named(m.title, projects)[0];
  if (t) return { area: t.area, project: t.id, by: "titel" };
  if (m.invite) {
    const i = named(m.invite.text, projects)[0] ?? projects.find((p) => listed(p, m.invite!.people, []));
    if (i) return { area: i.area, project: i.id, by: "einladung" };
  }
  const l = projects.find((p) => listed(p, m.people, m.emails ?? []));
  if (l) return { area: l.area, project: l.id, by: "teilnehmer" };
  if (o.learned) {
    const votes = new Map<string, number>();
    for (const n of m.people) {
      const k = o.learned.get(n.toLowerCase());
      if (k) votes.set(k, (votes.get(k) ?? 0) + 1);
    }
    const best = [...votes].sort((a, b) => b[1] - a[1])[0];
    const p = best && projects.find((x) => keyOf(x) === best[0]);
    if (p) return { area: p.area, project: p.id, by: "teilnehmer" };
  }
  const a = (o.areas ?? []).filter((x) => mentions(m.title, x.name)).sort((x, y) => y.name.length - x.name.length)[0];
  if (a) return { area: a.id, project: null, by: "bereich" };
  return o.fallback ? { area: o.fallback, project: null, by: "bereich" } : null;
}

// Kalender → Planen, the pure part: what a focus block is, the Google event Jeff writes for it, how a Google event is
// recognised as Jeff's own, and which reminders are due. No I/O here, so tests drive it directly.

/** What a block was planned for: a session, a project (`<area>/<project id>`) or a free task. */
export type BlockKind = "session" | "project" | "task";

/** A focus block. `id` is the Google event id (the block exists only once Google has it). Times in Unix ms. */
export type PlanBlock = {
  id: string;
  cal: string;
  title: string;
  area: string | null;
  kind: BlockKind | null;
  ref: string | null;
  s: number;
  e: number;
  remind: boolean;
  html: string | null;
  /** When Jeff told Alex the block starts (the reminder went out for this start time). */
  told?: number;
};

/** A free task: something to plan that is neither a session nor a project. */
export type PlanTask = { id: string; title: string; area: string | null; at: number };

export const MIN_BLOCK = 15 * 60_000;
export const MAX_BLOCK = 12 * 3_600_000;

/** The marks Jeff puts on its events (extendedProperties.private), so it knows them and touches nothing else. */
export function marks(b: Pick<PlanBlock, "area" | "kind" | "ref">): Record<string, string> {
  return { jeff: "1", ...(b.area ? { area: b.area } : {}), ...(b.kind ? { kind: b.kind } : {}), ...(b.ref ? { ref: b.ref.slice(0, 900) } : {}) };
}

/** A Google event is Jeff's when it carries jeff=1 in its private extended properties. */
export const isJeffEvent = (ev: { extendedProperties?: { private?: Record<string, string> } } | null | undefined) => ev?.extendedProperties?.private?.jeff === "1";

/** The Google event body for a new block: only Alex's own calendar, no guests, no Meet link, a popup at the start. */
export function eventBody(b: Pick<PlanBlock, "title" | "area" | "kind" | "ref" | "s" | "e" | "remind">, tz = "Europe/Berlin") {
  return {
    summary: b.title,
    description: "Fokusblock aus Jeff (Kalender → Planen).",
    start: { dateTime: new Date(b.s).toISOString(), timeZone: tz },
    end: { dateTime: new Date(b.e).toISOString(), timeZone: tz },
    transparency: "opaque",
    guestsCanInviteOthers: false,
    reminders: reminderBody(b.remind),
    extendedProperties: { private: marks(b) },
  };
}
export const reminderBody = (on: boolean) => ({ useDefault: false, overrides: on ? [{ method: "popup", minutes: 0 }] : [] });

/** Checks a new or changed time span: whole minutes, at least 15 minutes, at most 12 hours. */
export function checkSpan(s: unknown, e: unknown): { s: number; e: number } | string {
  const a = Number(s), b = Number(e);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0) return "Zeit fehlt.";
  if (b - a < MIN_BLOCK) return "Ein Block dauert mindestens 15 Minuten.";
  if (b - a > MAX_BLOCK) return "Ein Block dauert höchstens 12 Stunden.";
  return { s: Math.round(a / 60_000) * 60_000, e: Math.round(b / 60_000) * 60_000 };
}

/** A Google event as the calendar fetch sees it (only what the sync needs). */
export type SeenEvent = { id: string; title: string; start: string; end: string | null; allDay: boolean; html: string | null; jeff: { area: string | null; kind: string | null; ref: string | null } | null };

/** Google is the truth for a block's time and title: Alex may move or delete it there. Given what the calendar said
 *  for a range of the plan calendar, returns the blocks as they are now (moved ones updated, deleted ones gone,
 *  blocks outside the range untouched) and whether anything changed. */
export function syncBlocks(blocks: PlanBlock[], seen: SeenEvent[], cal: string, from: number, to: number): { blocks: PlanBlock[]; changed: boolean } {
  const by = new Map(seen.filter((x) => x.jeff && !x.allDay).map((x) => [x.id, x]));
  let changed = false;
  const out: PlanBlock[] = [];
  for (const b of blocks) {
    const inRange = b.cal === cal && b.s < to && b.e > from;
    const x = by.get(b.id);
    if (!x) {
      // Deleted in Google (or moved out of this range: then the next range that holds it brings it back below).
      if (inRange) changed = true;
      else out.push(b);
      continue;
    }
    const s = new Date(x.start).getTime(), e = x.end ? new Date(x.end).getTime() : s + 3_600_000;
    if (s !== b.s || e !== b.e || x.title !== b.title) {
      changed = true;
      out.push({ ...b, s, e, title: x.title, told: s !== b.s ? undefined : b.told });
    } else out.push(b);
  }
  // Jeff blocks Google has that the list does not (made on another server, or the list was lost): take them in.
  for (const x of by.values()) {
    if (out.some((b) => b.id === x.id)) continue;
    const s = new Date(x.start).getTime(), e = x.end ? new Date(x.end).getTime() : s + 3_600_000;
    const kind = x.jeff!.kind === "session" || x.jeff!.kind === "project" || x.jeff!.kind === "task" ? x.jeff!.kind : null;
    out.push({ id: x.id, cal, title: x.title, area: x.jeff!.area, kind, ref: x.jeff!.ref, s, e, remind: true, html: x.html });
    changed = true;
  }
  return { blocks: out, changed };
}

/** Blocks whose start has come (within the last 10 minutes) and that still need their reminder. */
export function dueReminders(blocks: PlanBlock[], now: number, late = 10 * 60_000): PlanBlock[] {
  return blocks.filter((b) => b.remind && b.told !== b.s && b.s <= now && now - b.s <= late && b.e > now);
}

/** When the next reminder falls due (ms), or null. */
export const nextReminder = (blocks: PlanBlock[], now: number) => blocks.filter((b) => b.remind && b.told !== b.s && b.s > now).reduce<number | null>((m, b) => (m === null || b.s < m ? b.s : m), null);

/** Where a tap on the reminder leads: the session, the project inside its Bereich, else the Kalender. */
export function targetOf(b: Pick<PlanBlock, "kind" | "ref" | "area">): { session?: string; view?: string } {
  if (b.kind === "session" && b.ref) return { session: b.ref };
  if (b.kind === "project" && b.ref && b.area) {
    const id = b.ref.includes("/") ? b.ref.slice(b.ref.indexOf("/") + 1) : b.ref;
    return { view: `bereich:${b.area}/${encodeURIComponent(id)}` };
  }
  return { view: "kalender" };
}

const hm = (t: number) => new Date(t).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
/** The reminder's line: "Jetzt bis 11:30 · Zur Session". */
export const reminderLine = (b: Pick<PlanBlock, "kind" | "e">) => `Jetzt bis ${hm(b.e)}${b.kind === "session" ? " · Zur Session" : b.kind === "project" ? " · Zum Projekt" : ""}.`;

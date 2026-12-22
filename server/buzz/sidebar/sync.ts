// Alex's Buzz sidebar order (workspaces, favorites, mutes, sort, filter), read from and written to the
// relay exactly as Buzz Desktop does it: kind 30078, NIP-44 encrypted to himself, one replaceable record
// per coordinate (d tag). There is no Jeff copy: Buzz Desktop and Jeff show and change the same records.
//
// The write path follows Buzz's native-sidebar.ts (Apache 2.0, see NOTICE): read the fresh head, apply
// only the requested leaves with Buzz's own edit functions (sidebar-edits.ts, which keep every other field,
// register and tombstone), check the result against Buzz's own validation, sign, publish, read back and
// confirm. Jeff adds guards on top, because a broken record would break Alex's sidebar in Buzz too:
//  - nothing is written while any record could not be read or has a shape Jeff does not know;
//  - before the unified record (channel-workspaces) exists, Jeff does what Buzz does (session.ts
//    readPreferences, native-sidebar.ts mutate): the old team record (channel-sections) is the base and the
//    first change creates the unified record. Buzz's old Solo record (buzz-me-kit-v1:…:groups:me) is read,
//    verified and merged in as Buzz does (legacy-solo.ts); it is never written. Only when it cannot be
//    verified, or the ids cannot be merged, does Jeff stay read-only (Buzz's "migration pending");
//  - before the first write in a process, every head (and the Solo record) is saved raw to data/buzz-sidebar-backup/;
//  - writes run one at a time, and only on an explicit request (Alex's click), never on their own.
import { verifyEvent, finalizeEvent, getPublicKey, type Event } from "nostr-tools/pure";
import * as nip44 from "nostr-tools/nip44";
import {
  projectSidebarPreferences,
  projectWorkspacePreferences,
  projectWorkspaceGroups,
  expandWorkspaceRecord,
  workspacePayloadForSigning,
  workspaceSectionOrder,
  workspaceBaseRecord,
  WORKSPACE_COORDINATE,
  WORKSPACE_SORT_COORDINATE,
  WORKSPACE_FILTER_COORDINATE,
  type SidebarPreferences,
  type SidebarGroups,
  type SidebarSortMode,
  type SidebarFilterMode,
  type SidebarAssignmentIntent,
  type SidebarSectionEdit,
} from "./sidebar-preferences.ts";
import { importWorkspaceFallback, projectSidebarRecord } from "./sidebar-registers.ts";
import {
  editSidebarAssignment,
  editSidebarSectionOrder,
  editSidebarSectionRemoval,
  editSidebarSectionRename,
  editSidebarSort,
  editSidebarFilter,
  editSidebarToggle,
  validSidebarAssignment,
  validSidebarChannelId,
  validSidebarSectionOrder,
  validSidebarSectionRemoval,
  validSidebarSectionRename,
  validSidebarSort,
  validSidebarFilter,
} from "./sidebar-edits.ts";
import { defaultSidebarSort } from "./sidebar-sort.ts";
import { validateSidebarPayload } from "./validate.ts";
import { legacyWorkspaceRecipeCoordinate, mergeLegacyWorkspaces, readSoloHead, relayCommunity } from "./legacy-solo.ts";

export const COORDINATES = ["channel-sections", WORKSPACE_COORDINATE, "channel-stars", "channel-mutes", "channel-sort", "channel-filter", WORKSPACE_SORT_COORDINATE, WORKSPACE_FILTER_COORDINATE] as const;
export type Coordinate = (typeof COORDINATES)[number];
export const isSidebarCoordinate = (d: string): d is Coordinate => (COORDINATES as readonly string[]).includes(d);
const BUDGET = 128 * 1024;
type Head = { payload: Record<string, unknown>; createdAt: number; event: Event | null };
type Filter = Record<string, unknown>;

export type SidebarIO = {
  /** REQ … EOSE on the relay (Alex's own connection). */
  query(filters: Filter[]): Promise<Event[]>;
  /** Publish an event Jeff signed with Alex's key; resolves on the relay's OK. */
  publish(ev: Event): Promise<unknown>;
  /** Raw heads before the first write (data/buzz-sidebar-backup). */
  backup(events: Event[]): Promise<void> | void;
};

export type SidebarState = {
  prefs: SidebarPreferences | null;
  /** Why Jeff does not write (and maybe does not show) Alex's order; null when all is fine. */
  error: string | null;
  /** the technical reason behind `error`, for the log and tests; the UI shows only `error` */
  detail?: string;
  /** while pending: why, in plain words (null: Buzz Desktop has not set the groups up yet) */
  note?: string | null;
  writable: boolean;
  /** No unified record yet: Buzz Desktop has not migrated this account; Jeff only reads. */
  pending: boolean;
  loaded: boolean;
};

const empty = (c: Coordinate): Record<string, unknown> =>
  c === "channel-sections" ? { version: 1, sections: [], assignments: {} } : c.endsWith("-sort") || c.endsWith("-filter") ? { version: 1, groups: {} } : { version: 1, channels: {} };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const bytes = (s: string) => new TextEncoder().encode(s).length;

/** Buzz's old Solo workspaces coordinate (channel-templates/model.ts legacyWorkspaceRecipeCoordinate with
 * communities/destination.ts relayOrigin: https origin, no trailing dot). */
export const soloCoordinate = (relayUrl: string) => legacyWorkspaceRecipeCoordinate(relayCommunity(relayUrl));

/** The newest of several replaceable events (NIP-01: later created_at, then the lower id). */
export function newest(evs: Event[]): Event | undefined {
  return [...evs].sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1))[0];
}

export class BuzzSidebar {
  private readonly sk: Uint8Array;
  readonly me: string;
  private readonly io: SidebarIO;
  private readonly convKey: Uint8Array;
  private queue: Promise<unknown> = Promise.resolve();
  private backedUp = false;
  /** Buzz's old Solo workspaces record for this relay; null when the relay origin is unknown. */
  readonly soloCoordinate: string | null;
  private readonly community: string | null;
  /** Why the sidebar stays read-only, in Alex's words; null when it is writable or the reason is the default. */
  private pendingNote: string | null = null;
  /** The old team groups Buzz imports (mergeLegacyWorkspaces without Solo); undefined = not available. */
  private legacy: SidebarGroups | undefined;
  state: SidebarState = { prefs: null, error: null, writable: false, pending: false, loaded: false };
  onChange: (s: SidebarState) => void = () => {};

  constructor(sk: Uint8Array, io: SidebarIO, relayUrl?: string) {
    this.community = relayUrl ? relayCommunity(relayUrl) : null;
    this.soloCoordinate = this.community ? legacyWorkspaceRecipeCoordinate(this.community) : null;
    this.sk = sk;
    this.me = getPublicKey(sk);
    this.io = io;
    this.convKey = nip44.v2.utils.getConversationKey(sk, this.me);
  }

  /** One record: signature, author, exactly one d tag, known coordinate, decrypts, plaintext within budget, JSON. */
  decode(ev: Event): { coordinate: Coordinate; payload: Record<string, unknown> } {
    const ds = ev.tags.filter((t) => t[0] === "d");
    const d = ds[0]?.[1] ?? "";
    if (ev.kind !== 30078 || ev.pubkey !== this.me || ds.length !== 1 || !isSidebarCoordinate(d) || !verifyEvent(ev)) throw new Error(`Eintrag ${d || "?"} ist kein gültiger Sidebar-Eintrag`);
    let plain: string;
    try {
      plain = nip44.v2.decrypt(ev.content, this.convKey);
    } catch {
      throw new Error(`Eintrag ${d} lässt sich nicht entschlüsseln`);
    }
    if (bytes(plain) > BUDGET) throw new Error(`Eintrag ${d} ist zu groß`);
    const payload = JSON.parse(plain);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error(`Eintrag ${d} hat ein unbekanntes Format`);
    return { coordinate: d, payload };
  }

  private async heads(coords: readonly Coordinate[]): Promise<Map<Coordinate, Head>> {
    const evs = await this.io.query(coords.map((c) => ({ kinds: [30078], authors: [this.me], "#d": [c], limit: 1, consistency: "strong" })));
    const out = new Map<Coordinate, Head>();
    for (const c of coords) {
      const ev = newest(evs.filter((e) => e.pubkey === this.me && e.tags.some((t) => t[0] === "d" && t[1] === c)));
      if (!ev) {
        out.set(c, { payload: empty(c), createdAt: 0, event: null });
        continue;
      }
      const { payload } = this.decode(ev);
      out.set(c, { payload, createdAt: ev.created_at, event: ev });
    }
    return out;
  }

  /** Buzz's readPreferences (session.ts): the decode of native-sidebar.ts, and while there is no unified order
   * yet (no sectionOrder) the merged legacy groups as the base (projectWorkspaceGroups(workspaceBaseRecord)). */
  static project(raw: Partial<Record<Coordinate, Record<string, unknown>>>, legacy?: SidebarGroups): SidebarPreferences {
    const current = BuzzSidebar.decodeRecords(raw, legacy);
    if (current.sectionOrder || !legacy) return current;
    return { ...current, ...projectWorkspaceGroups(workspaceBaseRecord(legacy)) };
  }

  private static decodeRecords(raw: Partial<Record<Coordinate, Record<string, unknown>>>, legacy?: SidebarGroups): SidebarPreferences {
    if (raw[WORKSPACE_COORDINATE] !== undefined)
      return projectWorkspacePreferences(importWorkspaceFallback(expandWorkspaceRecord(raw[WORKSPACE_COORDINATE]), legacy), raw["channel-stars"], raw["channel-mutes"], raw[WORKSPACE_SORT_COORDINATE] ?? raw["channel-sort"], raw[WORKSPACE_FILTER_COORDINATE] ?? raw["channel-filter"]);
    if (raw[WORKSPACE_SORT_COORDINATE] || raw[WORKSPACE_FILTER_COORDINATE])
      return projectWorkspacePreferences(undefined, raw["channel-stars"], raw["channel-mutes"], raw[WORKSPACE_SORT_COORDINATE] ?? raw["channel-sort"], raw[WORKSPACE_FILTER_COORDINATE] ?? raw["channel-filter"]);
    return projectSidebarPreferences(raw["channel-sections"], raw["channel-stars"], raw["channel-mutes"], raw["channel-sort"], undefined, raw["channel-filter"]);
  }

  /** Reads every record; a failure keeps the last good order on screen but stops writing. */
  async load(): Promise<SidebarState> {
    try {
      const heads = await this.heads(COORDINATES);
      const raw: Partial<Record<Coordinate, Record<string, unknown>>> = {};
      for (const [c, h] of heads) if (h.createdAt) raw[c] = h.payload;
      // Every present record must pass Buzz's own write validation too, else Jeff would not know its shape.
      for (const [c, p] of Object.entries(raw)) validateSidebarPayload(c, p);
      this.legacy = await this.readLegacy(raw["channel-sections"]);
      const prefs = BuzzSidebar.project(raw, this.legacy);
      const pending = !heads.get(WORKSPACE_COORDINATE)!.createdAt && !this.legacy;
      this.state = { prefs, error: null, detail: undefined, note: pending ? this.pendingNote : null, writable: !pending, pending, loaded: true };
    } catch (e: any) {
      // The technical reason goes to the log; the sidebar says what it means for Alex.
      const detail = String(e?.message ?? e);
      console.warn(`[buzz] Seitenleiste nicht lesbar: ${detail}`);
      this.state = { ...this.state, detail, error: "Die Ordnung aus Buzz ist nicht lesbar. Jeff zeigt die Kanäle ohne Gruppen und ändert an der Ordnung nichts.", writable: false, loaded: true };
    }
    this.onChange(this.state);
    return this.state;
  }

  private project(c: Coordinate, value: unknown, sectionIds?: readonly string[]) {
    if (c === WORKSPACE_COORDINATE) return projectWorkspacePreferences(value);
    return projectSidebarPreferences(
      c === "channel-sections" ? value : undefined,
      c === "channel-stars" ? value : undefined,
      c === "channel-mutes" ? value : undefined,
      c === "channel-sort" || c === WORKSPACE_SORT_COORDINATE ? value : undefined,
      sectionIds,
      c === "channel-filter" || c === WORKSPACE_FILTER_COORDINATE ? value : undefined,
      c === WORKSPACE_SORT_COORDINATE || c === WORKSPACE_FILTER_COORDINATE,
    );
  }

  private async head(c: Coordinate): Promise<Head> {
    const h = (await this.heads([c])).get(c)!;
    if (!h.createdAt) return h;
    validateSidebarPayload(c, h.payload);
    this.project(c, h.payload);
    const payload = c === WORKSPACE_COORDINATE ? expandWorkspaceRecord(h.payload) : c === "channel-sections" ? projectSidebarRecord("channel-sections", h.payload) : c === WORKSPACE_SORT_COORDINATE || c === "channel-sort" ? projectSidebarRecord("channel-sort", h.payload) : c === WORKSPACE_FILTER_COORDINATE || c === "channel-filter" ? projectSidebarRecord("channel-filter", h.payload) : h.payload;
    return { ...h, payload };
  }

  /** Buzz's readLegacyWorkspaces (session.ts): the old team groups merged with the old Solo record
   * (mergeLegacyWorkspaces). A Solo record that cannot be verified, or ids that cannot be merged, give
   * undefined: Buzz's own "migration pending" case, read-only. */
  private async readLegacy(sections: Record<string, unknown> | undefined): Promise<SidebarGroups | undefined> {
    this.pendingNote = null;
    if (!this.soloCoordinate || !this.community) return this.why("Relay-Adresse unbekannt", null);
    let solo;
    try {
      const evs = await this.io.query([{ kinds: [30078], authors: [this.me], "#d": [this.soloCoordinate], limit: 1, consistency: "strong" }]);
      let seen = "keiner";
      solo = readSoloHead(evs, this.me, this.convKey, this.community, (x) => (seen = x));
      // counts only, never names: what the merge builds on, once per change
      const team = sections && Array.isArray(sections.sections) ? sections.sections.length : 0;
      const line = `alter Solo-Eintrag: ${seen}; alte Team-Gruppen: ${team}`;
      if (line !== this.lastSolo) console.log(`[buzz] Seitenleiste: ${line}`);
      this.lastSolo = line;
    } catch (e: any) {
      return this.why(`alter Solo-Eintrag nicht lesbar: ${e?.message ?? e}`, "Nur lesbar: Die alten Gruppen aus Buzz sind nicht lesbar. Jeff ändert nichts an der Ordnung, damit nichts verloren geht.");
    }
    const team = projectSidebarPreferences(sections, undefined);
    try {
      return mergeLegacyWorkspaces({ sections: team.sections, assignments: team.assignments }, solo);
    } catch (e: any) {
      return this.why(`Gruppen nicht zusammenführbar: ${e?.message ?? e}`, "Nur lesbar: Die alten Gruppen aus Buzz lassen sich nicht zusammenführen. Jeff ändert nichts an der Ordnung.");
    }
  }

  private lastWhy = "";
  private lastSolo = "";
  private why(reason: string, note: string | null): undefined {
    if (reason !== this.lastWhy) console.log(`[buzz] Seitenleiste nur lesen: ${reason}`);
    this.lastWhy = reason;
    this.pendingNote = note;
    return undefined;
  }

  private async backupOnce() {
    if (this.backedUp) return;
    // The old Solo record too: Jeff never writes it, but it is part of what the first write builds on.
    const ds: string[] = [...COORDINATES, ...(this.soloCoordinate ? [this.soloCoordinate] : [])];
    const evs = await this.io.query(ds.map((c) => ({ kinds: [30078], authors: [this.me], "#d": [c], limit: 1, consistency: "strong" })));
    await this.io.backup(evs);
    this.backedUp = true;
  }

  /** Buzz's mutate(): fresh head, edit, validate, sign, publish, read back, confirm. One at a time. */
  private mutate<T>(c: Coordinate, prepare: (current: Record<string, unknown>, createdAt: number) => { next: Record<string, unknown>; result: T }, confirms: (v: Record<string, unknown>) => boolean, conflict: string): Promise<T> {
    const run = this.queue.catch(() => {}).then(async () => {
      if (!this.state.loaded) await this.load();
      if (!this.state.writable) throw new Error(this.state.error ?? (this.state.pending ? this.state.note ?? "Nur lesbar: Buzz hat die Gruppen noch nicht eingerichtet. Einmal in Buzz Desktop die Seitenleiste ändern, dann geht es auch hier." : "Die Ordnung aus Buzz ist nicht geladen."));
      // Fresh unified record and legacy read; without the unified record the legacy base is required.
      const ws = await this.head(WORKSPACE_COORDINATE);
      const legacy = c === WORKSPACE_COORDINATE ? await this.readLegacy((await this.head("channel-sections")).payload) : this.legacy;
      if (!ws.createdAt && !legacy) throw new Error(this.pendingNote ?? "Nur lesbar: Buzz hat die Gruppen noch nicht eingerichtet. Einmal in Buzz Desktop die Seitenleiste ändern, dann geht es auch hier.");
      const current = c === WORKSPACE_COORDINATE ? ws : await this.head(c);
      const fallback: Coordinate | undefined = c === WORKSPACE_SORT_COORDINATE ? "channel-sort" : c === WORKSPACE_FILTER_COORDINATE ? "channel-filter" : undefined;
      const base = fallback && !current.createdAt ? await this.head(fallback) : current;
      const withLegacy = (h: Head) => (c !== WORKSPACE_COORDINATE ? h.payload : h.createdAt ? importWorkspaceFallback(h.payload, legacy) : workspaceBaseRecord(legacy!));
      const payload = withLegacy(base);
      const draft = prepare(payload, base.createdAt);
      if (same(payload, draft.next)) return draft.result;
      this.project(c, draft.next);
      const next = c === WORKSPACE_COORDINATE ? workspacePayloadForSigning(draft.next, legacy, payload) : draft.next;
      validateSidebarPayload(c, next);
      const plain = JSON.stringify(next);
      if (bytes(plain) > BUDGET) throw new Error("Die Ordnung ist zu groß für Buzz.");
      // nostr-tools encrypts up to 64 KiB (standard NIP-44); a larger record stays Buzz Desktop's job.
      if (bytes(plain) > 65535) throw new Error("Die Ordnung ist zu groß, um sie aus Jeff zu ändern. In Buzz Desktop geht es.");
      await this.backupOnce();
      const ev = finalizeEvent({ kind: 30078, created_at: Math.max(Math.floor(Date.now() / 1000), base.createdAt + 1), tags: [["d", c], ["t", c]], content: nip44.v2.encrypt(plain, this.convKey) }, this.sk);
      await this.io.publish(ev);
      const confirmed = await this.head(c);
      const value = withLegacy(confirmed);
      if (!confirms(value)) throw new Error(conflict);
      return prepare(value, confirmed.createdAt).result;
    });
    this.queue = run;
    // Whatever happened, show what is on the relay now.
    return run.finally(() => this.load().catch(() => {}));
  }

  private toggle(c: "channel-stars" | "channel-mutes", field: "starred" | "muted", ids: string[], on: boolean, conflict: string) {
    if (!ids.length || !ids.every(validSidebarChannelId)) throw new Error("Ungültiger Kanal");
    return this.mutate(
      c,
      (current) => {
        let next = current;
        for (const id of ids) next = editSidebarToggle(next, id, field, on);
        return { next, result: this.project(c, next)[field === "starred" ? "starred" : "muted"] };
      },
      (v) => ids.every((id) => {
        const entry = (v.channels as Record<string, Record<string, unknown>>)[id];
        return entry?.[field] === on || (field === "starred" && !on && entry === undefined);
      }),
      conflict,
    );
  }

  private workspace(intent: SidebarAssignmentIntent) {
    if (!validSidebarAssignment(intent)) throw new Error("Ungültige Zuordnung");
    const { channelId, sectionId, createSection } = intent;
    const section = createSection?.id ?? sectionId;
    return this.mutate(
      WORKSPACE_COORDINATE,
      (cur, at) => {
        const next = editSidebarAssignment(cur, at, intent);
        return { next, result: projectWorkspaceGroups(next) };
      },
      (v) => {
        const assigned = v.assignments as Record<string, string>;
        return (channelId === undefined || assigned[channelId] === section) && (!createSection || (v.sections as SidebarGroups["sections"]).some((s) => s.id === section && s.name === createSection.name.trim() && (createSection.icon === undefined || s.icon === createSection.icon)));
      },
      CONFLICT,
    );
  }

  // ---- What Alex can do (sidebar-preferences-store.ts move/setStar semantics). ----

  /** Into a workspace (or a new one), back home (no section), or into Favorites. Like Buzz, any move that
   *  is not "into Favorites" also takes the star away, and unstarring sends it back home. */
  async move(channelId: string, to: { sectionId?: string; createSection?: SidebarAssignmentIntent["createSection"]; starred?: boolean }) {
    const starring = to.starred !== undefined;
    if (!(starring && to.starred)) await this.workspace({ channelId, ...(to.createSection ? { createSection: to.createSection } : to.sectionId ? { sectionId: to.sectionId } : {}) });
    await this.toggle("channel-stars", "starred", [channelId], starring && !!to.starred, "Favoriten wurden gerade woanders geändert, bitte noch einmal.");
  }

  /** Jeff's old local pins become Buzz favorites, once, on Alex's first own change to his favorites. */
  adoptStars(channelIds: string[]) {
    return this.toggle("channel-stars", "starred", channelIds, true, "Favoriten wurden gerade woanders geändert, bitte noch einmal.");
  }

  createSection(section: { id: string; name: string; icon?: string; position?: "first" }) {
    return this.workspace({ createSection: section });
  }

  removeSection(sectionId: string) {
    if (!validSidebarSectionRemoval(sectionId)) throw new Error("Ungültige Gruppe");
    return this.mutate(
      WORKSPACE_COORDINATE,
      (cur, at) => {
        const next = editSidebarSectionRemoval(cur, at, sectionId);
        return { next, result: projectWorkspaceGroups(next) };
      },
      (v) => {
        const { sections, assignments } = this.project(WORKSPACE_COORDINATE, v);
        return !sections.some(({ id }) => id === sectionId) && !Object.values(assignments).includes(sectionId);
      },
      CONFLICT,
    );
  }

  renameSection(intent: SidebarSectionEdit & { sectionId: string; expectedName?: string }) {
    if (!validSidebarSectionRename(intent.sectionId, intent.name, intent.icon)) throw new Error("Ungültiger Name");
    return this.mutate(
      WORKSPACE_COORDINATE,
      (cur, at) => {
        const next = editSidebarSectionRename(cur, at, intent.sectionId, intent);
        return { next, result: projectWorkspaceGroups(next) };
      },
      (v) => same(v, editSidebarSectionRename(v, 0, intent.sectionId, intent)),
      CONFLICT,
    );
  }

  /** The whole card order (section keys as workspaceSectionOrder lists them, hidden ones included). */
  order(keys: string[]) {
    if (!validSidebarSectionOrder(keys)) throw new Error("Ungültige Reihenfolge");
    return this.mutate(
      WORKSPACE_COORDINATE,
      (cur, at) => {
        const next = editSidebarSectionOrder(cur, at, keys);
        return { next, result: projectWorkspaceGroups(next) };
      },
      (v) => same(v, editSidebarSectionOrder(v, 0, keys)),
      CONFLICT,
    );
  }

  mute(channelId: string, muted: boolean) {
    return this.toggle("channel-mutes", "muted", [channelId], muted, "Stummschaltungen wurden gerade woanders geändert, bitte noch einmal.");
  }

  private sectionIds() {
    return (this.state.prefs?.sections ?? []).map((s) => s.id);
  }

  sort(group: string, mode: SidebarSortMode) {
    const ids = this.sectionIds();
    if (!validSidebarSort(group, mode, ids)) throw new Error("Ungültige Sortierung");
    return this.mutate(
      WORKSPACE_SORT_COORDINATE,
      (cur, at) => {
        const next = editSidebarSort(cur, at, group, mode, Date.now());
        return { next, result: this.project(WORKSPACE_SORT_COORDINATE, next, ids).sort ?? {} };
      },
      (v) => (this.project(WORKSPACE_SORT_COORDINATE, v, ids).sort?.[group] ?? defaultSidebarSort(group)) === mode,
      "Die Sortierung wurde gerade woanders geändert, bitte noch einmal.",
    );
  }

  filter(group: string, mode: SidebarFilterMode, activeWindowSeconds?: number | null) {
    const ids = this.sectionIds();
    if (!validSidebarFilter(group, mode, ids, activeWindowSeconds)) throw new Error("Ungültiger Filter");
    return this.mutate(
      WORKSPACE_FILTER_COORDINATE,
      (cur, at) => {
        const next = editSidebarFilter(cur, at, group, mode, Date.now(), activeWindowSeconds);
        const s = this.project(WORKSPACE_FILTER_COORDINATE, next, ids);
        return { next, result: { filters: s.filters ?? {}, activeWindowSeconds: s.activeWindowSeconds ?? {} } };
      },
      (v) => editSidebarFilter(v, 0, group, mode, Date.now(), activeWindowSeconds) === v,
      "Der Filter wurde gerade woanders geändert, bitte noch einmal.",
    );
  }

  /** Card order as Buzz shows it (pages and solo included, which Jeff does not draw). */
  cardOrder(): readonly string[] {
    return workspaceSectionOrder(this.state.prefs ?? undefined);
  }
}

const CONFLICT = "Die Gruppen wurden gerade woanders geändert, bitte noch einmal.";

// Buzz's old Solo workspaces record ("buzz-me-kit-v1:<community>:groups:me") and how Buzz folds it into the
// unified sidebar. Ported from Buzz Desktop (Apache-2.0, commit a3811ada2c63, see NOTICE):
//   - readSolo: channel-templates/capability.ts readLegacyGroups, with the checks of the desktop decoder
//     (src-tauri/src/relay/kit.rs validate_ciphertext, record, admission) and model.ts parseKitRecord (groups).
//   - mergeLegacyWorkspaces: relay/workspace-migration.ts, verbatim apart from types.
// Jeff only reads this record. It is never written, changed or deleted here.
import { verifyEvent, type Event } from "nostr-tools/pure";
import * as nip44 from "nostr-tools/nip44";
import type { SidebarGroups } from "./sidebar-preferences.ts";

export const ME_KIT_TAG = "buzz-me-kit-v1";

export type Group = { id: string; name: string; defaultTemplateId: string };
export type Groups = { type: "groups"; id: "me"; groups: Group[]; assignments: Record<string, string> };

/** relay origin as Buzz uses it for a community (communities/destination.ts relayOrigin): https, no trailing dot. */
export function relayCommunity(relayUrl: string) {
  const url = new URL(relayUrl.trim());
  url.protocol = "https:";
  if (url.hostname.endsWith(".")) url.hostname = url.hostname.slice(0, -1);
  return url.origin;
}
export const legacyWorkspaceRecipeCoordinate = (community: string) => `${ME_KIT_TAG}:${encodeURIComponent(community)}:groups:me`;

const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const bytes = (s: string) => new TextEncoder().encode(s).length;
const INVALID = "ungültiger Solo-Eintrag";
const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(INVALID);
  return v as Record<string, unknown>;
};
const only = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every((k) => allowed.includes(k));
const text = (v: unknown, max: number) => typeof v === "string" && v.length <= max && !!v.trim();

/** kit.rs record() + model.ts parseKitRecord for `groups:me`: the strict shape, nothing else is accepted. */
export function parseSoloRecord(raw: unknown, community: string): { deleted: boolean; value: Groups } {
  const r = obj(raw);
  const plain = JSON.stringify(r);
  if (!only(r, ["version", "community", "deleted", "value"]) || bytes(plain) > 16 * 1024 || r.version !== 1 || r.community !== community || typeof r.deleted !== "boolean") throw new Error(INVALID);
  const v = obj(r.value);
  if (v.type !== "groups" || v.id !== "me" || !only(v, ["type", "id", "groups", "assignments", "channels"])) throw new Error(INVALID);
  if (v.channels !== undefined) {
    // Records from before the Solo label also list `channels`; checked, then dropped (as Buzz does).
    if (!Array.isArray(v.channels) || v.channels.length > 1000 || new Set(v.channels).size !== v.channels.length || v.channels.some((c) => typeof c !== "string" || !uuid.test(c))) throw new Error(INVALID);
  }
  if (!Array.isArray(v.groups) || v.groups.length > 100) throw new Error(INVALID);
  const groups = v.groups.map((x) => {
    const g = obj(x);
    if (!only(g, ["id", "name", "defaultTemplateId"]) || typeof g.id !== "string" || !idPattern.test(g.id) || !text(g.name, 120)) throw new Error(INVALID);
    if (typeof g.defaultTemplateId !== "string" || (g.defaultTemplateId !== "" && !idPattern.test(g.defaultTemplateId))) throw new Error(INVALID);
    return { id: g.id, name: g.name as string, defaultTemplateId: g.defaultTemplateId };
  });
  if (new Set(groups.map((g) => g.id)).size !== groups.length) throw new Error(INVALID);
  const assignments = Object.entries(obj(v.assignments));
  if (assignments.length > 1000 || assignments.some(([channel, group]) => !uuid.test(channel) || typeof group !== "string" || !groups.some((g) => g.id === group))) throw new Error(INVALID);
  return { deleted: r.deleted, value: { type: "groups", id: "me", groups, assignments: Object.fromEntries(assignments) as Record<string, string> } };
}

/** kit.rs admission(): exactly one d (the coordinate) and one t (the me-kit tag), only client-id besides. */
function admitted(ev: Event, coordinate: string) {
  let d = 0;
  let t = 0;
  for (const tag of ev.tags) {
    if (tag.length !== 2) return false;
    if (tag[0] === "d" && tag[1] === coordinate) d++;
    else if (tag[0] === "t" && tag[1] === ME_KIT_TAG) t++;
    else if (!(tag[0] === "client-id" && tag[1].length <= 128)) return false;
  }
  return d === 1 && t === 1;
}

/** readLegacyGroups: the newest head, verified and decrypted (NIP-44 v2 to self). undefined = no record or a
 * deleted one; throws when the record exists but cannot be verified, as Buzz does. */
export function readSoloHead(evs: Event[], me: string, convKey: Uint8Array, community: string, onSolo?: (summary: string) => void): Groups | undefined {
  const coordinate = legacyWorkspaceRecipeCoordinate(community);
  const ev = [...evs].filter((e) => e.tags.some((t) => t[0] === "d" && t[1] === coordinate)).sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))[0];
  if (!ev) return undefined;
  if (ev.kind !== 30078 || ev.pubkey !== me || !verifyEvent(ev) || ev.content.length > 64 * 1024) throw new Error(INVALID);
  let plain: string;
  try {
    plain = nip44.v2.decrypt(ev.content, convKey);
  } catch {
    throw new Error("Solo-Eintrag lässt sich nicht entschlüsseln");
  }
  if (bytes(plain) > 48 * 1024) throw new Error(INVALID);
  let raw: unknown;
  try {
    raw = JSON.parse(plain);
  } catch {
    throw new Error(INVALID);
  }
  const record = parseSoloRecord(raw, community);
  if (!admitted(ev, coordinate)) throw new Error(INVALID);
  onSolo?.(record.deleted ? "gelöscht" : `${record.value.groups.length} Gruppen, ${Object.keys(record.value.assignments).length} Zuordnungen`);
  return record.deleted ? undefined : record.value;
}

const displacedTeamPrefix = "legacy-team:";

/** Both sources are verified heads. Preserve Solo IDs as template coordinates. (workspace-migration.ts) */
export function mergeLegacyWorkspaces(team: SidebarGroups, solo: Groups | undefined): SidebarGroups {
  if (!solo) return team;
  const soloIds = new Set(solo.groups.map(({ id }) => id));
  const teamIds = new Set(team.sections.map(({ id }) => id));
  const remapTeam = (id: string) => {
    if (!soloIds.has(id)) return id;
    const remapped = displacedTeamPrefix + id;
    if (teamIds.has(remapped)) throw new Error("Saved workspace IDs could not be merged.");
    return remapped;
  };
  const sections = [
    ...solo.groups.map(({ id, name }) => ({ id, name })),
    ...team.sections.map((section) => ({
      ...section,
      id: remapTeam(section.id),
    })),
  ].map((section, order) => ({ ...section, order }));
  const live = new Set(sections.map(({ id }) => id));
  const groupKeys = sections.map(({ id }) => `group:${id}`);
  const soloCount = solo.groups.length;
  return {
    sections,
    ...(soloCount
      ? {
          // The old Solo sidebar listed workspaces above its loose chats.
          sectionOrder: [...groupKeys.slice(0, soloCount), "solo", "starred", ...groupKeys.slice(soloCount)],
        }
      : {}),
    assignments: {
      ...Object.fromEntries(Object.entries(team.assignments).map(([conversation, id]) => [conversation, remapTeam(id)])),
      ...Object.fromEntries(Object.entries(solo.assignments).filter(([, id]) => live.has(id))),
    },
    legacyTemplates: Object.fromEntries(solo.groups.flatMap(({ id, defaultTemplateId }) => (defaultTemplateId ? [[id, defaultTemplateId]] : []))),
  } as SidebarGroups;
}

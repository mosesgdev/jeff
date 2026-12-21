// Slash commands for Hermes sessions on the server side.
//
// - GET /api/hermes/commands?profile=<name>: the menu, from the profile's gateway (`commands.catalog`, the
//   source Hermes Desktop's menu reads), filtered to what works in Jeff (web/src/lib/slash.ts).
// - Notes: what a pure command answered (/usage, /compact …) is a calm line in the transcript. Hermes does not
//   store it, so Jeff keeps it here per session (`turns` = user turns before it, where it sits), for the page
//   and the phone alike.
import { openerText } from "./openers.ts";
import { HttpError, need, route } from "../core/http.ts";
import { JsonFile } from "../core/state.ts";
import { menuFromCatalog, type SlashCommand, type SlashNote } from "../../web/src/lib/slash.ts";
export { withNotes } from "../../web/src/lib/slash.ts";
import { gatewayClient } from "./client.ts";
import { DEFAULT_PROFILE, profileHome } from "./runtime.ts";

const notes = new JsonFile<{ notes: Record<string, SlashNote[]> }>("slash-notes.json", { notes: {} });
const MAX_NOTES = 40;

export function addNote(session: string, n: Omit<SlashNote, "at"> & { at?: number }) {
  const text = n.text.trim().slice(0, 8000);
  if (!session || !text) return;
  notes.update((v) => {
    const list = (v.notes[session] ??= []);
    list.push({ text, ...(n.bad ? { bad: true } : {}), ...(n.cmd ? { cmd: n.cmd.slice(0, 200) } : {}), turns: Math.max(0, Math.floor(n.turns) || 0), at: n.at ?? Date.now() });
    if (list.length > MAX_NOTES) list.splice(0, list.length - MAX_NOTES);
  });
}

export const notesOf = (session: string): SlashNote[] => notes.value.notes[session] ?? [];

const cache = new Map<string, { at: number; list: SlashCommand[] }>();
const TTL = 60_000;

/** The menu for a profile (cached a minute; a failed fetch keeps the last good list). */
export async function commandMenu(profile = DEFAULT_PROFILE): Promise<SlashCommand[]> {
  const hit = cache.get(profile);
  if (hit && Date.now() - hit.at < TTL) return hit.list;
  try {
    const raw = await gatewayClient(profile).rpc<any>("commands.catalog", { ...(profile !== DEFAULT_PROFILE ? { profile } : {}) }, 30_000);
    const list = menuFromCatalog(raw);
    cache.set(profile, { at: Date.now(), list });
    return list;
  } catch (e) {
    if (hit) return hit.list;
    throw e;
  }
}

export function commandRoutes() {
  route("GET", "/api/hermes/commands", async (req) => {
    const profile = req.query.get("profile") || DEFAULT_PROFILE;
    try {
      profileHome(profile);
    } catch {
      throw new HttpError(400, "unknown profile");
    }
    try {
      return { commands: await commandMenu(profile) };
    } catch (e) {
      throw new HttpError(503, `Hermes nicht erreichbar: ${(e as Error).message}`);
    }
  });

  /** `opener`: a session just started, its first message until Hermes has stored it (server/hermes/openers.ts). */
  route("GET", "/api/hermes/notes", async (req) => {
    const session = need(req.query.get("session"), "session");
    const opener = openerText(session);
    return { notes: notesOf(session), ...(opener ? { opener } : {}) };
  });

  /** The page ran a command on its own gateway line: keep its answer for the transcript. */
  route("POST", "/api/hermes/notes", async (req) => {
    const b = await req.body();
    const session = need(b.session, "session");
    addNote(session, { text: need(b.text, "text"), bad: b.bad === true, cmd: typeof b.cmd === "string" ? b.cmd : undefined, turns: Number(b.turns) || 0 });
    return { ok: true };
  });
}

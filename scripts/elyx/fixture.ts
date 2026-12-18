// Builds the data Elyx's code components render with (web/src/elyx/fixture.json) from a replay snapshot of
// mini1 (scripts/elyx/app-shots.ts): already anonymized there; here links go and the lists are trimmed to
// what the immo screens show. Run: node scripts/elyx/fixture.ts <snapshot.json>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { anonText } from "./anon.ts";

const snap = JSON.parse(readFileSync(process.argv[2], "utf8"));
// no links, addresses or paths of the real setup: keys that hold one go, URLs and mail addresses inside texts too
const drop = (v: any): any =>
  Array.isArray(v)
    ? v.map(drop)
    : v && typeof v === "object"
      ? Object.fromEntries(Object.entries(v).filter(([k]) => !/link|url|href|path|file|cwd|dir/i.test(k)).map(([k, x]) => [k, drop(x)]))
      : typeof v === "string"
        ? (/\s/.test(v) ? anonText(v) : v.replace(/google|bsk/gi, "video")).replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "192.0.2.1").replace(/https?:\/\/\S+/g, "https://example.org").replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "name@example.org").replace(/\/Users\/\S+/g, "~/…")
        : v;
const api = snap.api;
// sessions of the last three weeks (Jeff's main view counts all Bereiche; older ones only make "N erledigt")
const sessions = (api["/api/sessions"].sessions as any[]).filter((s) => snap.time - (s.activeAt ?? s.updatedAt ?? 0) < 21 * 864e5 || s.state === "running");
const meetings = api["/api/meetings?area=immo"];
const pick: Record<string, unknown> = {
  "/api/config": api["/api/config"],
  "/api/sessions": { ...api["/api/sessions"], sessions },
  "/api/projects?area=immo": api["/api/projects?area=immo"],
  "/api/meetings?area=immo": { ...meetings, meetings: meetings.meetings.slice(0, 40) },
  "/api/context?area=immo": api["/api/context?area=immo"],
  "/api/documents?area=immo": api["/api/documents?area=immo"],
  "/api/activity?area=immo&days=14&limit=30": api["/api/activity?area=immo&days=14&limit=30"],
  "/api/context?area=": api["/api/context?area="],
  "/api/ops/learned": api["/api/ops/learned"],
  // the Eingang's per-item state, flags only (done, later, work): which session items still wait in the side column
  "/api/eingang/state": {
    items: Object.fromEntries(
      Object.entries(api["/api/eingang/state"]?.items ?? {}).map(([id, v]: [string, any]) => [
        id,
        { done: v?.done ? { kind: v.done.kind } : undefined, later: v?.later ? true : undefined, work: v?.work ? { session: v.work.session, need: v.work.need, finished: v.work.finished } : undefined, lastSession: v?.lastSession },
      ]),
    ),
  },
  [`/api/meetings/${snap.meeting}`]: api[`/api/meetings/${snap.meeting}`],
  [`/api/sessions/${snap.session}/agents`]: api[`/api/sessions/${snap.session}/agents`],
};
// the session's transcript as Hermes' gateway answered session.resume (the Elyx canvas has no WebSocket)
const out = { time: snap.time, session: snap.session, meeting: snap.meeting, api: drop(pick), rpc: drop(snap.rpc) };
// Bereich names stay as the app shows them (they are in the repo's test fixtures already)
out.api["/api/config"] = pick["/api/config"];
writeFileSync(join(import.meta.dirname, "../../web/src/elyx/fixture.json"), JSON.stringify(out, null, 1) + "\n");
console.log("fixture:", sessions.length, "sessions,", out.api["/api/meetings?area=immo"].meetings.length, "meetings");

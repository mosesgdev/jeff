// Builds the data Elyx's code components render with (web/src/elyx/fixture.json) from a replay snapshot of
// mini1 (scripts/elyx/app-shots.ts): already anonymized there; here links go and the lists are trimmed to
// what the immo screens show. Run: node scripts/elyx/fixture.ts <snapshot.json>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const snap = JSON.parse(readFileSync(process.argv[2], "utf8"));
// no links, addresses or paths of the real setup: keys that hold one go, URLs and mail addresses inside texts too
const drop = (v: any): any =>
  Array.isArray(v)
    ? v.map(drop)
    : v && typeof v === "object"
      ? Object.fromEntries(Object.entries(v).filter(([k]) => !/link|url|href|path|file|cwd|dir/i.test(k)).map(([k, x]) => [k, drop(x)]))
      : typeof v === "string"
        ? v.replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "192.0.2.1").replace(/https?:\/\/\S+/g, "https://example.org").replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "name@example.org").replace(/\/Users\/\S+/g, "~/…")
        : v;
const api = snap.api;
const sessions = (api["/api/sessions"].sessions as any[]).filter((s) => s.area === "immo");
const meetings = api["/api/meetings?area=immo"];
const pick: Record<string, unknown> = {
  "/api/config": api["/api/config"],
  "/api/sessions": { ...api["/api/sessions"], sessions },
  "/api/projects?area=immo": api["/api/projects?area=immo"],
  "/api/meetings?area=immo": { ...meetings, meetings: meetings.meetings.slice(0, 40) },
  "/api/context?area=immo": api["/api/context?area=immo"],
  "/api/documents?area=immo": api["/api/documents?area=immo"],
  "/api/activity?area=immo&days=14&limit=30": api["/api/activity?area=immo&days=14&limit=30"],
};
const out = { time: snap.time, api: drop(pick) };
writeFileSync(join(import.meta.dirname, "../../web/src/elyx/fixture.json"), JSON.stringify(out, null, 1) + "\n");
console.log("fixture:", sessions.length, "sessions,", out.api["/api/meetings?area=immo"].meetings.length, "meetings");

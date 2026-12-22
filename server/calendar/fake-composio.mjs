#!/usr/bin/env node
// Stand-in for the Composio CLI in the calendar tests (COMPOSIO_BIN): speaks `composio proxy <google-calendar-url> -X M [-d -]`
// against a small Google Calendar kept in $CAL_FAKE_STATE (JSON, seeded by the test). Writes are appended to $CAL_FAKE_LOG
// with their full URL, so a test sees sendUpdates and the body. Nothing leaves the machine.
// Ported from Life OS scripts/fixtures/calendar-fake.mjs (body on stdin, as Jeff's composioCall sends it).
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";

const a = process.argv.slice(2);
const out = (o) => (process.stdout.write(JSON.stringify(o)), process.exit(0));
const fail = (code, message) => out({ error: { code, message } });
if (a[0] !== "proxy") out({});
const url = new URL(a[1]);
const opt = (f) => {
  const i = a.indexOf(f);
  return i >= 0 ? a[i + 1] : undefined;
};
const method = (opt("-X") ?? "GET").toUpperCase();
const raw = opt("-d") === "-" ? readFileSync(0, "utf8") : opt("-d");
const body = raw ? JSON.parse(raw) : undefined;
const st = JSON.parse(readFileSync(process.env.CAL_FAKE_STATE, "utf8"));
const save = () => writeFileSync(process.env.CAL_FAKE_STATE, JSON.stringify(st));
const log = () => appendFileSync(process.env.CAL_FAKE_LOG, `${method} ${url.pathname}${url.search} ${body ? JSON.stringify(body) : ""}\n`);
const p = decodeURIComponent(url.pathname.replace(/^\/calendar\/v3/, ""));
let m;
if (p === "/users/me/calendarList") out({ items: st.calendars });
const resolve = (cid) => (cid === "primary" ? st.calendars.find((c) => c.primary)?.id : cid);
if ((m = p.match(/^\/calendars\/(.+)\/events\/([^/]+)$/))) {
  const cid = resolve(m[1]), eid = m[2];
  const list = st.events[cid];
  if (!list) fail(404, "Not Found");
  const i = list.findIndex((e) => e.id === eid);
  if (method === "GET") i < 0 ? fail(404, "Not Found") : out(list[i]);
  log();
  if (method === "DELETE") {
    if (i < 0) fail(410, "Gone");
    list[i] = { ...list[i], status: "cancelled", etag: `"e-${eid}-${++st.seq}"`, updated: new Date().toISOString() };
    save();
    process.exit(0); // 204: no output
  }
  if (method === "PATCH") {
    if (i < 0) fail(404, "Not Found");
    const e = { ...list[i] };
    for (const [k, v] of Object.entries(body)) v === null ? delete e[k] : (e[k] = v);
    if (body.conferenceData?.createRequest) (e.hangoutLink = "https://meet.google.com/new-fake-link"), delete e.conferenceData;
    e.etag = `"e-${eid}-${++st.seq}"`;
    e.updated = new Date().toISOString();
    list[i] = e;
    save();
    out(e);
  }
}
if ((m = p.match(/^\/calendars\/(.+)\/events$/))) {
  const cid = resolve(m[1]);
  const list = st.events[cid];
  if (!list) fail(404, "Not Found");
  if (method === "POST") {
    log();
    if (list.some((e) => e.id === body.id)) fail(409, "The requested identifier already exists.");
    const e = { status: "confirmed", organizer: { email: cid, self: true }, creator: { email: cid, self: true }, htmlLink: `https://calendar.google.com/event?eid=${body.id}`, ...body, etag: `"e-${body.id}-${++st.seq}"`, updated: new Date().toISOString() };
    if (body.conferenceData?.createRequest) (e.hangoutLink = "https://meet.google.com/new-fake-link"), delete e.conferenceData;
    list.push(e);
    save();
    out(e);
  }
  const tMin = url.searchParams.get("timeMin"), tMax = url.searchParams.get("timeMax"), upd = url.searchParams.get("updatedMin");
  const deleted = url.searchParams.get("showDeleted") === "true";
  const when = (x) => Date.parse(x.dateTime ?? x.date);
  out({ items: list.filter((e) => (deleted || e.status !== "cancelled") && (!upd || Date.parse(e.updated) >= Date.parse(upd)) && (e.status === "cancelled" || (when(e.end) > Date.parse(tMin) && when(e.start) < Date.parse(tMax)))) });
}
fail(404, `unhandled ${method} ${p}`);

// Meeting → project: Alex's correction, the title, the calendar invite, the people, then the Bereich.
import { test } from "node:test";
import assert from "node:assert/strict";
import { learnPeople, mentions, named, place, type Candidate } from "./assign.ts";

const P: Candidate[] = [
  { id: "onoffice", area: "immo", name: "onOffice" },
  { id: "onoffice-api", area: "immo", name: "onOffice API" },
  { id: "crm", area: "impact", name: "CRM", aliases: ["Musterstrasse"] },
  { id: "huber", area: "immo", name: "Huber Onboarding", people: ["Max Huber", "office@huber.at"] },
];
const areas = [{ id: "immo", name: "acme" }, { id: "client", name: "Client" }];

test("a project's name or alias as a whole word in the title; the longest name wins", () => {
  assert.equal(named("Austausch onOffice API x acme", P)[0].id, "onoffice-api");
  assert.equal(named("onOffice Schulung", P)[0].id, "onoffice");
  assert.equal(named("Begehung Musterstrasse", P)[0].id, "crm");
  assert.deepEqual(named("onOfficeX Termin", P), []);
  assert.equal(mentions("CRM Review", "CRM"), false); // under 4 letters: never
});

test("Alex's correction beats everything", () => {
  const r = place({ title: "onOffice Schulung", people: [] }, P, { manual: { area: "immo", project: null } });
  assert.deepEqual(r, { area: "immo", project: null, by: "manuell" });
});

test("title first, then the invite, then listed people", () => {
  assert.deepEqual(place({ title: "onOffice Schulung", people: ["Max Huber"] }, P), { area: "immo", project: "onoffice", by: "titel" });
  assert.deepEqual(place({ title: "Kurzer Call", people: [], invite: { text: "Kurzer Call\nThema: Begehung Musterstrasse", people: [] } }, P), { area: "impact", project: "crm", by: "einladung" });
  assert.deepEqual(place({ title: "Kurzer Call", people: ["Max Huber"] }, P), { area: "immo", project: "huber", by: "teilnehmer" });
  assert.deepEqual(place({ title: "Kurzer Call", people: ["Martin"] }, P), null);
  assert.deepEqual(place({ title: "Kurzer Call", people: ["Anna"], emails: ["office@huber.at"] }, P)?.project, "huber");
});

test("without a project: a Bereich named in the title, else the fallback", () => {
  assert.deepEqual(place({ title: "Client Sync", people: [] }, P, { areas, fallback: "immo" }), { area: "client", project: null, by: "bereich" });
  assert.deepEqual(place({ title: "Kurzer Call", people: [] }, P, { areas, fallback: "immo" }), { area: "immo", project: null, by: "bereich" });
  assert.equal(place({ title: "Kurzer Call", people: [] }, P, { areas }), null);
});

test("guests learned from placed meetings; team members who are everywhere are not", () => {
  const placed = [
    { people: ["Ben Bauer", "Anna"], key: "immo/onoffice" },
    { people: ["Ben Bauer", "Anna"], key: "immo/onoffice" },
    { people: ["Anna"], key: "impact/crm" },
    { people: ["Anna", "Ben"], key: null },
    { people: ["Eva"], key: "impact/crm" }, // once only: not enough
  ];
  const l = learnPeople(placed);
  assert.equal(l.get("ben bauer"), "immo/onoffice");
  assert.equal(l.has("anna"), false);
  assert.equal(l.has("eva"), false);
  assert.deepEqual(place({ title: "Kurzer Call", people: ["Ben Bauer", "Anna"] }, P, { learned: l }), { area: "immo", project: "onoffice", by: "teilnehmer" });
});

test("one project and a team member in most meetings: still not learned when most of their meetings are elsewhere", () => {
  const placed = [
    { people: ["Anna"], key: "immo/onoffice" },
    { people: ["Anna"], key: "immo/onoffice" },
    { people: ["Anna"], key: null },
    { people: ["Anna"], key: null },
    { people: ["Anna"], key: null },
  ];
  assert.equal(learnPeople(placed).has("anna"), false);
});

// /api/media serves attachments only from Hermes' cache: no way out by "..", symlinks or key files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "jeff-media-")));
process.env.HOME = home;
const up = join(home, ".hermes/cache/jeff-uploads");
mkdirSync(up, { recursive: true });
mkdirSync(join(home, ".ssh"));
writeFileSync(join(up, "a.png"), "png");
writeFileSync(join(up, "b.pdf"), "pdf");
writeFileSync(join(home, ".ssh/id_rsa"), "key");
writeFileSync(join(home, "secret.pdf"), "x");
symlinkSync(join(home, "secret.pdf"), join(up, "link.pdf"));
const { resolveMedia, UPLOADS } = await import("./media.ts");

test("uploads are served with their type", async () => {
  assert.equal(UPLOADS, up);
  assert.equal((await resolveMedia(join(up, "a.png")))?.type, "image/png");
  assert.equal((await resolveMedia(join(up, "b.pdf")))?.type, "application/pdf");
});

test("nothing outside the cache: .., symlinks, relative paths, key files", async () => {
  assert.equal(await resolveMedia(`${up}/../../../secret.pdf`), null);
  assert.equal(await resolveMedia(`${up}/../../../.ssh/id_rsa`), null);
  assert.equal(await resolveMedia(join(up, "link.pdf")), null);
  assert.equal(await resolveMedia("secret.pdf"), null);
  assert.equal(await resolveMedia(join(up, "missing.pdf")), null);
});

/* Files Jeff names in an answer outside the cache (MEDIA: or a Markdown image): copied into
 * ~/.hermes/cache/jeff-media only when the session's own answers name exactly that path. */
const { setAnswerSource, COPIES, namedPaths } = await import("./media.ts");
const proj = join(home, "projects/jeff/web/public/brand");
mkdirSync(proj, { recursive: true });
mkdirSync(join(home, "projects/jeff/.git"), { recursive: true });
writeFileSync(join(proj, "jeff.png"), "png-bytes");
writeFileSync(join(proj, "shot one.jpg"), "jpg");
writeFileSync(join(proj, "notes.exe"), "exe");
writeFileSync(join(home, "projects/jeff/.git/x.png"), "git");
const outside = realpathSync(mkdtempSync(join(tmpdir(), "jeff-out-")));
writeFileSync(join(outside, "o.png"), "o");
const answers: Record<string, string[]> = {
  "hermes:s1": [
    `Hier ist es:\nMEDIA:${proj}/jeff.png`,
    `![Shot](<${proj}/shot one.jpg>) und MEDIA:${proj}/notes.exe\nMEDIA:${proj}/notes.exe\nMEDIA:${home}/projects/jeff/.git/x.png\nMEDIA:${outside}/o.png`,
  ],
};
setAnswerSource(async (id) => answers[id] ?? []);

test("namedPaths finds MEDIA lines and Markdown images with absolute paths", () => {
  assert.deepEqual([...namedPaths(`a\nMEDIA: /x/a b.png \n![b](/y/b.jpg) ![c](rel.png) ![d](</z/d e.png> "t")`)], ["/x/a b.png", "/y/b.jpg", "/z/d e.png"]);
});

test("a file a session's answer names is copied into jeff-media and served from there", async () => {
  const f = await resolveMedia(join(proj, "jeff.png"), "hermes:s1");
  assert.ok(f);
  assert.equal(f.type, "image/png");
  assert.ok(f.path.startsWith(COPIES + "/") && f.path.endsWith("-jeff.png"), f.path);
  assert.equal(readFileSync(f.path, "utf8"), "png-bytes");
  assert.equal((await resolveMedia(join(proj, "jeff.png"), "hermes:s1"))?.path, f.path); // same copy again
  assert.equal((await resolveMedia(join(proj, "shot one.jpg"), "hermes:s1"))?.type, "image/jpeg"); // Markdown image
});

test("not named in that session, or no session: nothing", async () => {
  assert.equal(await resolveMedia(join(proj, "jeff.png")), null);
  assert.equal(await resolveMedia(join(proj, "jeff.png"), "hermes:other"), null);
  writeFileSync(join(proj, "other.png"), "o");
  assert.equal(await resolveMedia(join(proj, "other.png"), "hermes:s1"), null);
});

test("named but blocked, wrong type, outside $HOME or missing: nothing", async () => {
  assert.equal(await resolveMedia(join(home, "projects/jeff/.git/x.png"), "hermes:s1"), null);
  assert.equal(await resolveMedia(join(proj, "notes.exe"), "hermes:s1"), null);
  assert.equal(await resolveMedia(join(outside, "o.png"), "hermes:s1"), null);
  answers["hermes:s1"].push(`MEDIA:${proj}/gone.png`);
  assert.equal(await resolveMedia(join(proj, "gone.png"), "hermes:s1"), null);
});

/* ::preview{file="/abs/x.html"} (generative UI): the widget's HTML is served only when the session's answer names
 * exactly this path in a ::preview line, by the same rules as MEDIA (realpath, BLOCKED, $HOME, size), and only as a
 * download (the chat puts it into a sandboxed frame; it never becomes a page on Jeff's origin). */
const widgets = join(home, "projects/demo/widgets");
mkdirSync(widgets, { recursive: true });
writeFileSync(join(widgets, "chart.html"), "<p>v1</p>");
writeFileSync(join(widgets, "other.html"), "<p>x</p>");
mkdirSync(join(home, "projects/demo/.git"), { recursive: true });
writeFileSync(join(home, "projects/demo/.git/w.html"), "<p>git</p>");
answers["hermes:w"] = [
  `Das Diagramm:\n::preview{file="${widgets}/chart.html"}\n::preview{file="${home}/projects/demo/.git/w.html"}\n::preview{file="widgets/rel.html"}`,
  "```\n::preview{file=\"" + widgets + "/other.html\"}\n```",
];

test("namedPaths finds ::preview files (absolute only, not inside code fences)", () => {
  assert.deepEqual([...namedPaths('a\n::preview{file="/x/a b.html"}\n::preview{file="rel.html"}\n  ::preview{height="300" file="/y/c.html"}  ')], ["/x/a b.html", "/y/c.html"]);
  assert.deepEqual([...namedPaths('```\n::preview{file="/x/in-code.html"}\n```\nMEDIA:/x/m.png')], ["/x/m.png"]);
});

test("::preview: a named widget is served (as HTML), a not named or blocked one is not", async () => {
  const f = await resolveMedia(join(widgets, "chart.html"), "hermes:w");
  assert.equal(f?.type, "text/html; charset=utf-8");
  assert.equal(readFileSync(f!.path, "utf8"), "<p>v1</p>");
  assert.equal(await resolveMedia(join(widgets, "other.html"), "hermes:w"), null); // only inside a code fence
  assert.equal(await resolveMedia(join(widgets, "chart.html"), "hermes:other"), null);
  assert.equal(await resolveMedia(join(widgets, "chart.html")), null);
  assert.equal(await resolveMedia(join(home, "projects/demo/.git/w.html"), "hermes:w"), null); // BLOCKED
  assert.equal(await resolveMedia("widgets/rel.html", "hermes:w"), null); // relative: never
});

test("::preview: a widget Hermes writes again shows its new state (a new copy)", async () => {
  const a = await resolveMedia(join(widgets, "chart.html"), "hermes:w");
  writeFileSync(join(widgets, "chart.html"), "<p>version 2</p>");
  const b = await resolveMedia(join(widgets, "chart.html"), "hermes:w");
  assert.notEqual(a?.path, b?.path);
  assert.equal(readFileSync(b!.path, "utf8"), "<p>version 2</p>");
});

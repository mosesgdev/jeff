import { test } from "node:test";
import assert from "node:assert/strict";
import { docKind, frontMatter, parseCsv } from "../../web/src/lib/doc.ts";

test("docKind follows the name", () => {
  assert.equal(docKind("roadmap.md"), "md");
  assert.equal(docKind("A.PDF"), "pdf");
  assert.equal(docKind("x.csv"), "csv");
  assert.equal(docKind("site.html"), "html");
  assert.equal(docKind("conf.yaml"), "text");
  assert.equal(docKind("Vertrag.docx"), "none");
  assert.equal(docKind("noext"), "none");
});

test("parseCsv: quotes, doubled quotes, newlines in quotes", () => {
  assert.deepEqual(parseCsv('a,b\n"x, y","he said ""hi"""\n"multi\nline",2'), [["a", "b"], ["x, y", 'he said "hi"'], ["multi\nline", "2"]]);
  assert.deepEqual(parseCsv("a\tb\n1\t2"), [["a", "b"], ["1", "2"]]);
});

test("frontMatter splits YAML from the body", () => {
  const r = frontMatter("---\ntype: roadmap\nstand: 2026-12-14\n---\n# Titel\n");
  assert.deepEqual(r.meta, [["type", "roadmap"], ["stand", "2026-12-14"]]);
  assert.equal(r.body, "# Titel\n");
  assert.deepEqual(frontMatter("# nur Text").meta, []);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { frontMatter, parseLog } from "./index.ts";

const rec = (h: string, ct: number, body: string, files: string) => `\x1e${h}\x1f${ct}\x1f${body}\x1d\n${files}\n`;

test("parseLog keeps added and changed fact files, with the writer from the trailer", () => {
  const out =
    rec("aaa", 100, "Writer: t3@Pro\nSource: t3:1\n", "A\tprojekte/acme/memory/reference_x.md\nM\tprojekte/acme/memory/MEMORY.md\nM\tindex.md") +
    rec("bbb", 90, "", "M\tprojekte/example-co/memory/feedback_y.md\nD\tprojekte/example-co/memory/old.md\nA\tprojekte/example-co/memory/_inbox/decision_z.md\nA\tprojekte/jeff/context.md");
  const l = parseLog(out);
  assert.deepEqual(l.map((c) => [c.commit, c.status, c.bereich, c.stem, c.writer]), [["aaa", "A", "acme", "reference_x", "t3"], ["bbb", "M", "example-co", "feedback_y", ""]]);
  assert.equal(l[0].at, 100_000);
});

test("parseLog skips imports (many facts in one commit)", () => {
  const files = Array.from({ length: 20 }, (_, i) => `A\tprojekte/acme/memory/project_${i}.md`).join("\n");
  assert.equal(parseLog(rec("ccc", 1, "", files)).length, 0);
});

test("frontMatter flattens nested maps and strips quotes", () => {
  assert.deepEqual(frontMatter('---\nname: a\ndescription: "b c"\nmetadata:\n  type: project\n---\n\ntext'), { name: "a", description: "b c", type: "project" });
});

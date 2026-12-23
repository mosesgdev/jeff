// The spacing rules (DESIGN.md "Spacing"), enforced: no new violation against the live state. Runs in `pnpm test` and so
// in the deploy's gate (scripts/check.ts). Below the check itself: the tests that it cannot be got round.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compare, say } from "./compare.ts";
import { CSS_EXCEPTIONS, MARKDOWN, SWIFT_EXCEPTIONS } from "./exceptions.ts";
import { radius, scan, token, type Files } from "./scan.ts";
import { at, here, liveCommit } from "./states.ts";

const files = here();
const DESIGN = readFileSync(join(import.meta.dirname, "../../DESIGN.md"), "utf8");
const SPACING = DESIGN.slice(DESIGN.indexOf("### Spacing"), DESIGN.indexOf("## 4. Colour"));

test("no new spacing violation against the live state", () => {
  const live = liveCommit();
  console.log(`Abstände: Vergleich mit ${live.sha.slice(0, 7)}, ${live.from}`);
  const r = compare(scan(at(live.sha)), scan(files));
  assert.equal(r.fresh.length, 0, `${r.fresh.length} neue Abstandsverstöße (DESIGN.md "Spacing"):\n${r.fresh.map(say).join("\n")}\n`);
});

describe("tokens, DESIGN.md and exceptions say the same", () => {
  test("the scale and the roles have the values of DESIGN.md", () => {
    const want: Record<string, number> = { "--s05": 2, "--s1": 4, "--s15": 6, "--s2": 8, "--s3": 12, "--s4": 16, "--s6": 24, "--s8": 32, "--page-m": 40, "--page-l": 64 };
    const rows = [...SPACING.matchAll(/(\d+) `(--(?:gap|pad)[\w-]*)`/g)];
    assert.ok(rows.length >= 16, "the role table was read");
    for (const [, n, name] of rows) want[name] = +n;
    for (const [name, n] of Object.entries(want)) assert.equal(token(files, name), n, name);
    const known = [...files.get("web/src/ui/tokens.css")!.matchAll(/^ {2}(--(?:s\d+|page-\w|(?:gap|pad)[\w-]*)):/gm)].map((m) => m[1]);
    assert.deepEqual([...new Set(known)].sort(), Object.keys(want).sort(), "no token beside the table");
  });
  test("the exceptions are exactly the list in DESIGN.md, point 6", () => {
    const six = SPACING.slice(SPACING.indexOf("**6."), SPACING.indexOf("**What stays"));
    const rows = [...six.matchAll(/^\| (.+?) \| (\d+) \| .+ \|$/gm)].map((m) => `${m[1]}: ${m[2]}`).sort();
    const mine = [...new Set([...CSS_EXCEPTIONS, ...SWIFT_EXCEPTIONS].map((e) => `${e.where}: ${e.value}`))].sort();
    assert.ok(rows.length > 0);
    assert.deepEqual(mine, rows);
  });
  test("every exception is in use, and its radius rule holds", () => {
    for (const e of CSS_EXCEPTIONS) {
      assert.equal(e.outer, e.inner + e.value, `${e.selector}: outer = inner + distance`);
      assert.equal(radius(files, e.file, e.selector), e.outer, `${e.selector}: outer radius`);
      if (e.innerFrom !== "round control") assert.equal(radius(files, e.innerFrom.file, e.innerFrom.selector), e.inner, `${e.selector}: inner radius`);
      else assert.equal(token(files, "--h")! / 2, e.inner, "a round control is --h across");
      const css = files.get(e.file)!;
      const rule = css.slice(css.indexOf(`\n${e.selector} {`));
      assert.match(rule.slice(0, rule.indexOf("}")), new RegExp(`${e.prop}: ${e.value}px`), `${e.selector} still uses it`);
    }
    // the iPhone's edge: the page margin plus the inset, both on the scale, together the 20
    const theme = files.get("ios/Jeff/Design/Theme.swift")!;
    for (const e of SWIFT_EXCEPTIONS) {
      const sum = e.expr.split("+").reduce((s, x) => s + Number(new RegExp(`static let ${x.slice(2)}: CGFloat = (\\d+)`).exec(theme)?.[1]), 0);
      assert.equal(sum, e.value, e.expr);
    }
  });
  test("the iPhone's constants have the web's values, the watch and the Live Activity the iPhone's", () => {
    const read = (f: string) => new Map([...files.get(f)!.matchAll(/static let (s\d+|(?:gap|pad)(?:[A-Z]\w*)?): CGFloat = (\d+)/g)].map((m) => [m[1], +m[2]]));
    const T = read("ios/Jeff/Design/Theme.swift");
    const web = (n: string) => (n === "pad" ? "--pad-col" : "--" + n.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()));
    assert.ok(T.size >= 19, "Theme.swift was read");
    for (const [n, v] of T) assert.equal(token(files, web(n)), v, `T.${n} = ${web(n)}`);
    for (const f of ["ios/JeffWatch/Views/WatchTheme.swift", "ios/JeffWatchWidget/JeffFace.swift", "ios/JeffLiveActivity/Space.swift"]) {
      const own = read(f);
      assert.ok(own.size, f);
      for (const [n, v] of own) assert.equal(T.get(n), v, `${f} ${n}`);
    }
  });
  test("the iPhone's measures that stay are the ones DESIGN.md names", () => {
    const theme = files.get("ios/Jeff/Design/Theme.swift")!;
    const rows = [...SPACING.matchAll(/^\| `T\.(\w+)` \| (\d+) \| .+ \|$/gm)].map((m) => [m[1], +m[2]] as const);
    for (const [n, v] of rows) assert.match(theme, new RegExp(`static let ${n}: CGFloat = ${v}\\b`), n);
    const left = new Set(scan(files).items.filter((i) => i.file.startsWith("ios/")).flatMap((i) => i.value.match(/T\.(?!inset|pad\b)\w+/g) ?? [i.value]));
    assert.deepEqual([...left].sort(), rows.map(([n]) => `T.${n}`).sort());
  });
  test("the web's values that stay are the ones DESIGN.md names, use by use", () => {
    const part = SPACING.slice(SPACING.indexOf("**What stays on the web.**"));
    const rows = [...part.matchAll(/^\| `([^|]+)` \| `([^|]+)` \| (`[^|]+`) \| .+ \|$/gm)].flatMap((m) => [...m[3].matchAll(/`([^`]+)`/g)].map((v) => `${m[1]} ${m[2]}: ${v[1]}`));
    const left = scan(files).items.filter((i) => i.file.startsWith("web/")).map((i) => `${i.sels.map((x) => x.replace(/^\.rd /, "").replace(/ style$/, "")).join(", ")} ${i.prop}: ${i.value}`);
    assert.deepEqual(left.sort(), rows.sort());
    assert.match(part, new RegExp(`^\\*\\*What stays on the web\\.\\*\\* ${left.length} values`));
  });
  test("the Markdown containers are the ones DESIGN.md names", () => {
    assert.deepEqual([...SPACING.slice(SPACING.indexOf("**2."), SPACING.indexOf("**3.")).matchAll(/`(\.[\w-]+)`/g)].map((m) => m[1]).sort(), [...MARKDOWN].sort());
  });
});

// ------------------------------------------------------------------ the check itself, on made-up files
const TOKENS = ["web/src/ui/tokens.css", files.get("web/src/ui/tokens.css")!] as const;
const THEME = ["ios/Jeff/Design/Theme.swift", "enum T {\n  static let pad: CGFloat = 16\n  static let inset: CGFloat = 4\n  static let s15: CGFloat = 6\n  static let gap: CGFloat = 8\n  static let gapOdd: CGFloat = 10\n  static let round: CGFloat = 8\n}\n"] as const;
const A = "web/src/ui/a.css";
const B = "web/src/ui/b.css";
const X = "web/src/ui/X.tsx";
const S = "ios/Jeff/Views/V.swift";
const app = (f: Record<string, string>): Files => new Map([TOKENS, THEME, ...Object.entries(f)]);
const found = (f: Record<string, string>) => scan(app(f)).items.map((i) => `${i.prop}: ${i.value} ${i.kind}`);
const fresh = (a: Record<string, string>, b: Record<string, string>) => compare(scan(app(a)), scan(app(b))).fresh.map((i) => `${i.file.split("/").pop()} ${i.sels.join(",")} ${i.prop}: ${i.value}`);
const css = (body: string) => found({ [A]: `.rd .x { ${body} }` });
const tsx = (style: string, before = "") => found({ [X]: `${before}\nexport function X({ on, n }: any) { return <div style={${style}} />; }` });
const swift = (body: string) => found({ [S]: `struct V: View {\n  var body: some View {\n    ${body}\n  }\n}` });

describe("what counts as a violation", () => {
  test("CSS: raw values, shorthands, logical properties", () => {
    assert.deepEqual(css("padding: 10px"), ["padding: 10px skala"]);
    assert.deepEqual(css("padding: 8px"), ["padding: 8px roh"]);
    assert.deepEqual(css("padding: 0 var(--s3) 14px var(--gap)"), ["padding: 14px skala"]);
    assert.deepEqual(css("margin-inline-start: -7px; padding-block: 3px; row-gap: 5px"), ["margin-inline-start: -7px skala", "padding-block: 3px skala", "row-gap: 5px skala"]);
    assert.deepEqual(css("gap: 0.5rem; padding: 1em"), ["gap: 0.5rem skala", "padding: 1em skala"]);
    assert.deepEqual(css("gap: 40px"), ["gap: 40px skala"]);
  });
  test("CSS: allowed", () => {
    assert.deepEqual(css("padding: var(--pad-row-y) var(--pad-row-x); gap: var(--gap-icon); margin: 0 auto; padding-left: 5%; padding-top: env(safe-area-inset-top)"), []);
    assert.deepEqual(css("margin: calc(-1 * var(--s2)); padding-inline: var(--page-l)"), []);
    assert.deepEqual(css("width: 10px; inset: 5px; scroll-margin: 7px"), []);
  });
  test("CSS: a margin that pushes siblings away, but not in Markdown", () => {
    assert.deepEqual(css("margin-top: var(--s2)"), ["margin-top: var(--s2) außen"]);
    assert.deepEqual(found({ [A]: ".rd .rd-jt p { margin: var(--s2) 0 }" }), []);
    assert.deepEqual(found({ [A]: ".rd .rd-jt { margin: var(--s2) 0 }" }), ["margin: var(--s2) außen"], "the container itself is a component");
    assert.deepEqual(found({ [A]: ".rd .rd-jt p { margin: 10px 0 }" }), ["margin: 10px skala"], "the scale holds in Markdown too");
  });
  test("CSS: not hidden in an own variable, calc(), a fallback, @media or nesting", () => {
    assert.deepEqual(found({ [A]: ".rd { --my: 10px } .rd .x { gap: var(--my) }" }), ["--my: 10px skala", "gap: var(--my) skala"]);
    assert.deepEqual(found({ [A]: ".rd { --my: 10px } .rd .x { width: var(--my) }" }), [], "not used as a distance");
    assert.deepEqual(css("padding: calc(var(--s1) * 2.5)"), ["padding: calc(var(--s1) * 2.5) skala"]);
    assert.deepEqual(css("padding: calc(var(--s2) + var(--s05))"), ["padding: calc(var(--s2) + var(--s05)) skala"]);
    assert.deepEqual(css("padding: max(10px, 1vw)"), ["padding: max(10px, 1vw) skala"]);
    assert.deepEqual(css("padding: var(--nope, 10px)"), ["padding: var(--nope, 10px) skala"]);
    assert.deepEqual(css("padding: var(--h)"), ["padding: var(--h) skala"], "a height is no distance");
    assert.deepEqual(css("@media (width < 1px) { gap: 10px } & b { gap: 14px }").sort(), ["gap: 10px skala", "gap: 14px skala"]);
    assert.deepEqual(found({ [A]: ".rd .x { --gap: 10px; gap: var(--gap) }" }).length > 0, true, "a role redefined in place");
  });
  test("TSX: inline styles in every form", () => {
    assert.deepEqual(tsx("{{ marginTop: 10, gap: 8, padding: \"6px 14px\" }}".slice(1, -1)), ["margin-top: 10px skala", "gap: 8px roh", "padding: 6px roh", "padding: 14px skala"]);
    assert.deepEqual(tsx("{ gap: on ? 10 : 'var(--gap)' }"), ["gap: 10px skala"]);
    assert.deepEqual(tsx("{ paddingLeft: n * 14 }"), ["padding-left: calc(… * 14px) skala"]);
    assert.deepEqual(tsx("{ paddingLeft: `${n}px`, gap: 'var(--gap)', width: 10 }"), [], "measured at run time");
    assert.deepEqual(tsx("{ padding: P }", "const P = 10;"), ["padding: 10px skala"]);
    assert.deepEqual(tsx("s", "const s: CSSProperties = { gap: 10 };"), ["gap: 10px skala"]);
    assert.deepEqual(tsx("{ ...s }", "const s = { gap: 10 };"), ["gap: 10px skala"]);
    assert.deepEqual(found({ [X]: "export function f(el: HTMLElement) { el.style.marginTop = '10px'; el.style.setProperty('padding-left', '14px'); }" }), ["margin-top: 10px skala", "padding-left: 14px skala"]);
    assert.deepEqual(found({ [X]: "export const X = () => <style>{`.x { gap: 10px }`}</style>;" }), ["gap: 10px skala"]);
  });
  test("Swift: spacing, padding, insets; ternaries, names, sums", () => {
    assert.deepEqual(swift("HStack(spacing: 10) { Text(\"a\").padding(.top, 14) }"), ["spacing: 10 skala", "padding(.top): 14 skala"]);
    assert.deepEqual(swift("Text(\"padding(10)\").padding(T.gap).padding(0).padding(.horizontal, T.pad).padding() // .padding(10)"), []);
    assert.deepEqual(swift("Text(\"\").padding(.leading, big ? 10 : T.gap)"), ["padding(.leading): 10 skala"]);
    assert.deepEqual(swift("let g: CGFloat = 10\n Text(\"\").padding(g)"), ["padding(): g skala"]);
    assert.deepEqual(swift("Text(\"\").padding(EdgeInsets(top: 5, leading: T.gap, bottom: 0, trailing: T.gap))"), ["EdgeInsets.top: 5 skala"]);
    assert.deepEqual(swift("Text(\"\").padding(.init(top: 5, leading: T.gap, bottom: 0, trailing: T.gap))"), ["EdgeInsets.top: 5 skala"]);
    assert.deepEqual(swift("Text(\"\").padding([.top, .leading], 8 + 2)"), ["padding([.top,.leading]): 8+2 skala"]);
    assert.deepEqual(swift("Text(\"\").padding(.leading, CGFloat(level) * 14)"), ["padding(.leading): CGFloat(level)*14 skala"]);
    assert.deepEqual(swift("Text(\"\").padding(.leading, T.pad + T.inset)"), [], "the registered content edge");
    assert.deepEqual(swift("Text(\"\").padding(.leading, 20)"), ["padding(.leading): 20 skala"], "the same number as a literal is not registered");
  });
  test("Swift: a number on the scale is a violation too, the token is not", () => {
    assert.deepEqual(swift("HStack(spacing: 8) { Text(\"\").padding(.top, 12) }"), ["spacing: 8 roh", "padding(.top): 12 roh"]);
    assert.deepEqual(swift("HStack(spacing: T.gap) { Text(\"\").padding(.top, -T.s15).padding(.leading, on ? T.gap : 0) }"), []);
    assert.deepEqual(swift("Text(\"\").padding(.leading, on ? T.gap : 4)"), ["padding(.leading): 4 roh"]);
    assert.deepEqual(swift("let g: CGFloat = 8\n Text(\"\").padding(g)"), ["padding(): g roh"], "behind a name of its own");
    assert.deepEqual(swift("Text(\"\").padding(.leading, CGFloat(level) * 24)"), ["padding(.leading): CGFloat(level)*24 roh"]);
    assert.deepEqual(swift("Text(\"\").padding(.leading, CGFloat(level) * T.gap)"), []);
    assert.deepEqual(swift("Text(\"\").padding(T.round)"), ["padding(): T.round roh"], "a size is no distance");
    assert.deepEqual(swift("Text(\"\").padding(T.gapOdd)"), ["padding(): T.gapOdd skala"], "a role's name does not hide a wrong value");
    for (const f of ["ios/JeffWatch/Views/V.swift", "ios/JeffWatchWidget/V.swift", "ios/JeffLiveActivity/V.swift"])
      assert.deepEqual(found({ [f]: "struct V: View { var body: some View { Text(a).padding(8).padding(10) } }" }), ["padding(): 8 roh", "padding(): 10 skala"], f);
  });
});

describe("new against old", () => {
  const old = { [A]: ".rd .x { padding: 10px; color: red }\n.rd .y { gap: 14px }" };
  test("a raw px value is red, on or off the scale", () => {
    assert.deepEqual(fresh(old, { [A]: old[A] + "\n.rd .z { gap: 10px }" }), ["a.css .rd .z gap: 10px"]);
    assert.deepEqual(fresh(old, { [A]: old[A] + "\n.rd .z { gap: 8px }" }), ["a.css .rd .z gap: 8px"]);
  });
  test("old ones stay, fewer is fine, a second one of the same is red", () => {
    assert.deepEqual(fresh(old, old), []);
    assert.deepEqual(fresh(old, { [A]: ".rd .x { padding: var(--s2); color: red }" }), []);
    assert.deepEqual(fresh(old, { [A]: old[A] + "\n.rd .x { padding: 10px }" }), ["a.css .rd .x padding: 10px"]);
  });
  test("an old one swapped for a new one is red: value, property, selector, file", () => {
    assert.deepEqual(fresh(old, { [A]: old[A].replace("10px", "14px") }), ["a.css .rd .x padding: 14px"]);
    assert.deepEqual(fresh(old, { [A]: old[A].replace("padding: 10px", "margin: 10px") }), ["a.css .rd .x margin: 10px"]);
    assert.deepEqual(fresh(old, { [A]: ".rd .y { gap: 14px }\n.rd .new { padding: 10px; width: 4px }" }), ["a.css .rd .new padding: 10px"]);
    assert.deepEqual(fresh(old, { [A]: ".rd .y { gap: 14px }", [B]: ".rd .new { padding: 10px }" }), ["b.css .rd .new padding: 10px"]);
    assert.deepEqual(fresh(old, { [A]: old[A].replace(".rd .y", ".rd .y, .rd .z") }), ["a.css .rd .y,.rd .z gap: 14px"], "one more selector on an old rule");
  });
  test("a free exception is none: no comment, no foreign selector, no other value", () => {
    for (const c of ["/* optisch */", "/* spacing-ignore */", "/* DESIGN.md exception */"]) assert.deepEqual(fresh(old, { [A]: old[A] + `\n${c}\n.rd .z { padding: 5px ${c}; }` }).length, 1);
    const shell = "web/src/ui/shell.css";
    assert.deepEqual(found({ [shell]: ".rd .tb-isl { padding: 5px }" }), [], "the registered one");
    assert.equal(found({ [shell]: ".rd .tb-isl { padding: 7px }" }).length, 1);
    assert.equal(found({ [shell]: ".rd .tb-isl { margin: 5px }" }).length, 1);
    assert.equal(found({ [shell]: ".rd .tb-isl, .rd .other { padding: 5px }" }).length, 1);
    assert.equal(found({ [A]: ".rd .tb-isl { padding: 5px }" }).length, 1);
  });
  test("a margin on its way to a token may stay a margin", () => {
    assert.deepEqual(fresh({ [A]: ".x { margin-top: 10px }" }, { [A]: ".x { margin-top: var(--s2) }" }), []);
    assert.deepEqual(fresh({ [A]: ".x { margin-top: var(--s2) }" }, { [A]: ".x { margin-top: 10px }" }), ["a.css .x margin-top: 10px"]);
  });
});

describe("renamed and moved is not new, and hides nothing", () => {
  const card = "display: flex; color: red; width: 4px; padding: 10px";
  const old = { [A]: `.rd .first { color: blue }\n.rd .card { ${card} }\n.rd .t { gap: 14px }\n.rd .last { color: red }` };
  test("a file renamed or a rule moved to another file", () => {
    assert.deepEqual(fresh(old, { [B]: old[A] }), []);
    assert.deepEqual(fresh(old, { [A]: ".rd .first { color: blue }\n.rd .t { gap: 14px }", [B]: `.rd .card { ${card} }` }), []);
  });
  test("… with a new violation in it: only that one is red", () => {
    assert.deepEqual(fresh(old, { [B]: old[A] + "\n.rd .z { gap: 10px }" }), ["b.css .rd .z gap: 10px"]);
    assert.deepEqual(fresh(old, { [B]: old[A].replace("padding: 10px", "padding: 10px 14px") }), ["b.css .rd .card padding: 14px"]);
    assert.deepEqual(fresh(old, { ...old, [B]: `.rd .card { ${card} }` }), ["b.css .rd .card padding: 10px"], "copied, not moved");
  });
  test("a selector renamed", () => {
    assert.deepEqual(fresh(old, { [A]: old[A].replace(".card", ".sheet") }), []);
    assert.deepEqual(fresh(old, { [A]: old[A].replace(".rd .t ", ".rd .title ") }), [], "a small rule, in the same spot");
    assert.deepEqual(fresh(old, { [B]: old[A].replace(".card", ".sheet") }), [], "with its file");
  });
  test("… with a new violation in it: only that one is red", () => {
    assert.deepEqual(fresh(old, { [A]: old[A].replace(".card", ".sheet").replace("padding: 10px", "padding: 10px; gap: 10px") }), ["a.css .rd .sheet gap: 10px"]);
    assert.deepEqual(fresh(old, { [A]: old[A].replace(".card", ".sheet").replace("padding: 10px", "padding: 14px") }), ["a.css .rd .sheet padding: 14px"]);
    assert.deepEqual(fresh(old, { [A]: old[A] + `\n.rd .sheet { ${card} }` }), ["a.css .rd .sheet padding: 10px"], "a copy under a new name: the old one is still there");
  });
  test("components in TSX and Swift: moved and renamed, new ones still red", () => {
    const x = (name: string, pad: number) => `export function ${name}() {\n  const a = useState(1);\n  const b = useState(2);\n  const c = useState(3);\n  return <div style={{ padding: ${pad} }}>{a}{b}{c}</div>;\n}`;
    assert.deepEqual(fresh({ [X]: x("Old", 10) }, { "web/src/ui/Y.tsx": x("Old", 10) }), []);
    assert.deepEqual(fresh({ [X]: x("Old", 10) }, { [X]: x("New", 10) }), []);
    assert.deepEqual(fresh({ [X]: x("Old", 10) }, { [X]: x("New", 14) }), ["X.tsx New <div> padding: 14px"]);
    const s = (name: string, pad: number) => `struct ${name}: View {\n  var body: some View {\n    Text(a)\n    Text(b)\n    Text(c)\n    Text(d).padding(${pad})\n  }\n}`;
    assert.deepEqual(fresh({ [S]: s("Old", 10) }, { "ios/Jeff/Design/N.swift": s("Old", 10) }), []);
    assert.deepEqual(fresh({ [S]: s("Old", 10) }, { [S]: s("New", 10) }), []);
    assert.deepEqual(fresh({ [S]: s("Old", 10) }, { [S]: s("New", 14) }), ["V.swift New.body padding(): 14"]);
  });
  test("Swift: a number that gets a name is the same violation, another number behind a name is a new one", () => {
    const v = (x: string, before = "") => ({ [S]: `struct V: View {\n  ${before}\n  var body: some View { Text(a).padding(${x}) }\n}` });
    assert.deepEqual(fresh(v("10"), v("T.gapOdd")), []);
    assert.deepEqual(fresh(v("14"), v("T.gapOdd")), ["V.swift V.body padding(): T.gapOdd"]);
    assert.deepEqual(fresh(v("T.gap"), v("8")), ["V.swift V.body padding(): 8"], "back to a number");
    assert.deepEqual(fresh(v("T.gap"), v("g", "let g: CGFloat = 8")), ["V.swift V.body padding(): g"]);
  });
});

describe("the state to compare with", () => {
  test("the gate stops when the live commit is not known, it never guesses", () => {
    for (const c of [undefined, "", "main", "0".repeat(40)]) assert.throws(() => liveCommit({ JEFF_GATE: "1", JEFF_LIVE_COMMIT: c }), /nicht zu ermitteln/);
  });
  test("elsewhere it may fall back, and says so", () => {
    // a repository of its own: which remotes this one has depends on the machine (mini1 has no origin)
    const dir = mkdtempSync(join(tmpdir(), "jeff-abstaende-"));
    try {
      const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
      for (const k of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE)$/.test(k)) delete env[k as keyof typeof env];
      const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: dir, env }).toString().trim();
      git("init", "-q");
      git("commit", "-q", "--allow-empty", "-m", "a");
      const sha = git("rev-parse", "HEAD");
      const none = { JEFF_DEPLOY_LOG: join(dir, "none") };
      assert.throws(() => liveCommit(none, dir), /Kein Vergleichsstand/, "nothing to compare with: red, not green");
      git("update-ref", "refs/remotes/origin/main", sha);
      assert.deepEqual(liveCommit(none, dir), { sha, from: "origin/main, NICHT der Live-Stand (den kennt nur die Deploy-Sperre)" });
      const log = join(dir, "deploys.log");
      writeFileSync(log, `2026-12-23 10:00:00 live ${sha}\n`);
      assert.deepEqual(liveCommit({ JEFF_DEPLOY_LOG: log }, dir), { sha, from: "live laut Protokoll auf dieser Maschine" });
      assert.throws(() => liveCommit({ ...none, JEFF_GATE: "1" }, dir), /nicht zu ermitteln/, "never in the gate");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

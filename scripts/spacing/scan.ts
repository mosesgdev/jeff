// Reads every distance out of the app's code, by syntax: CSS (postcss), inline styles in TSX (Vite's parser), Swift
// (a small lexer). A violation is one distance that breaks DESIGN.md "Spacing":
//   skala  not on 0/2/4/6/8/12/16/24/32 (40 and 64 only as --page-m / --page-l), or a unit that hides it (em, rem, …)
//   roh    on the scale, but written as a number instead of a token (web `var(--s2)`, iPhone `T.gap`, watch `W.s1`)
//   außen  a positive margin made of tokens: siblings are kept apart by the parent's gap
import postcss, { type AtRule, type Rule } from "postcss";
import { parseSync } from "vite";
import { CSS_EXCEPTIONS, MARKDOWN, SWIFT_EXCEPTIONS } from "./exceptions.ts";

export type Kind = "skala" | "roh" | "außen";
/** `sels`: the rule's selectors, or the function and element it stands in; `ctx`: @media and the like. */
/** One violation. `num`: its worked-out value (Swift), the same whether it is written as a number or a name. */
export type Item = { file: string; ctx: string; sels: string[]; prop: string; value: string; kind: Kind; num?: number; line: number };
/** A rule or function as a whole, to recognise it after a rename. `at`: its place in the file, `n`: how many selectors a rule lists. */
export type Unit = { file: string; ctx: string; key: string; body: string[]; at: number; n?: number };
export type Scan = { items: Item[]; units: Unit[] };
export type Files = Map<string, string>;

export const SCALE = [0, 2, 4, 6, 8, 12, 16, 24, 32];
const onScale = (n: number) => SCALE.includes(Math.abs(Math.round(n * 1000) / 1000));
const TOKENS = "web/src/ui/tokens.css";
const TOKEN = /^--(s\d+|page-[ml]|(gap|pad)(-[\w-]+)?)$/;
const PROP = /^(margin|padding)(-(top|right|bottom|left|block|inline)(-(start|end))?)?$|^(grid-)?(row-|column-)?gap$/;

/** Where the iPhone's measures are set: Theme.swift, and its mirrors for the two targets it is not built into. */
export const SWIFT_THEMES = [["ios/Jeff/Design/Theme.swift", "T"], ["ios/JeffWatch/Views/WatchTheme.swift", "W"], ["ios/JeffLiveActivity/Space.swift", "L"]] as const;
/** What the check reads. Out: Elyx, vendored code, tests, the Mac launcher (its own design). */
export const inScope = (f: string) => (/^web\/src\/.*\.(css|tsx?)$/.test(f) && !/\.(test|d)\.ts$/.test(f) && !/^web\/src\/(elyx|vendor)\//.test(f) && !/(^|\/)(legacy|restyle)\.css$/.test(f)) || (/^ios\/.*\.swift$/.test(f) && !/Tests\/|^ios\/Packages\//.test(f));

// ------------------------------------------------------------------ CSS values
type Vars = Map<string, { file: string; value: string }[]>;
type Val = { px: number | null; raw: number[]; unit: boolean; dim: boolean; dyn: boolean; vars: string[] };

/** Splits at top level (not inside parentheses or strings). */
function split(s: string, sep: RegExp): string[] {
  const out: string[] = [];
  let d = 0;
  let q = "";
  let cur = "";
  for (const c of s) {
    if (q) q = c === q ? "" : q;
    else if (c === '"' || c === "'") q = c;
    else if (c === "(") d++;
    else if (c === ")") d--;
    if (!d && !q && c !== ")" && sep.test(c)) (out.push(cur), (cur = ""));
    else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

/** One length: px where it can be worked out, the px literals written in it, and what else it is made of. */
function evalCss(src: string, vars: Vars, depth = 0): Val {
  const v: Val = { px: null, raw: [], unit: false, dim: false, dyn: false, vars: [] };
  const toks = src.match(/--[\w-]+|[a-z][\w-]*\(|(\d*\.)?\d+([a-z%]+)?|[-+*/(),]|[a-z][\w-]*/gi) ?? [];
  let i = 0;
  const none = () => ((v.dyn = true), null);
  const atom = (div: boolean): number | null => {
    const t = toks[i++];
    if (t === undefined) return none();
    if (t === "-") return ((n) => (n === null ? null : -n))(atom(div));
    if (t === "+") return atom(div);
    if (t === "(") return group();
    const num = /^((?:\d*\.)?\d+)([a-z%]*)$/i.exec(t);
    if (num) {
      const n = +num[1];
      if (num[2] === "px") return (v.raw.push(n), n);
      if (!num[2]) return n;
      if (/^(%|d?s?l?v(w|h|min|max|i|b)|cq(w|h|i|b|min|max)|fr)$/.test(num[2])) return none();
      if (n === 0) return 0;
      return ((v.unit = true), none());
    }
    if (t === "var(") {
      const name = toks[i++];
      v.vars.push(name);
      let fall: number | null = null;
      if (toks[i] === ",") (i++, (fall = list("min(")));
      i++; // )
      const defs = vars.get(name) ?? [];
      const inTokens = defs.some((d) => d.file === TOKENS);
      if (!defs.length) return fall !== null ? fall : none();
      if (inTokens && !TOKEN.test(name)) v.dim = true;
      if (depth > 6) return none();
      const px = defs.map((d) => evalCss(d.value, vars, depth + 1).px);
      return px.every((x) => x !== null && x === px[0]) ? px[0] : none();
    }
    if (/\($/.test(t)) {
      if (/^(calc|min|max|clamp|round)\($/.test(t)) return ((r) => (i++, r))(list(t));
      for (let d = 1; d && i < toks.length; i++) d += /\($/.test(toks[i]) ? 1 : toks[i] === ")" ? -1 : 0;
      return none();
    }
    return none();
  };
  const group = () => ((r) => (i++, r))(sum());
  const list = (fn: string): number | null => {
    const xs = [sum()];
    while (toks[i] === ",") (i++, xs.push(sum()));
    if (xs.some((x) => x === null)) return null;
    const n = xs as number[];
    return fn === "max(" ? Math.max(...n) : fn === "clamp(" ? Math.max(n[0], Math.min(n[1], n[2])) : fn === "calc(" ? n[0] : Math.min(...n);
  };
  const prod = (): number | null => {
    let a = atom(false);
    while (toks[i] === "*" || toks[i] === "/") {
      const op = toks[i++];
      const b = atom(op === "/");
      a = a === null || b === null ? null : op === "*" ? a * b : a / b;
    }
    return a;
  };
  const sum = (): number | null => {
    let a = prod();
    while (toks[i] === "+" || toks[i] === "-") {
      const op = toks[i++];
      const b = prod();
      a = a === null || b === null ? null : op === "+" ? a + b : a - b;
    }
    return a;
  };
  v.px = sum();
  return v;
}

const KEYWORD = /^(auto|normal|inherit|initial|unset|revert|revert-layer|none)$/;
/** One component of a spacing value: which rule it breaks, or null. */
function judge(part: string, prop: string, vars: Vars): Kind | null {
  if (KEYWORD.test(part)) return null;
  const v = evalCss(part, vars);
  if (v.unit) return "skala";
  if (v.raw.some((n) => !onScale(n))) return "skala";
  // Worked out: the result counts, however it is put together (calc(var(--s1) * 2.5) is a 10). A calc with a height,
  // radius or column in it centres or lines up something: there only the literals count.
  const calc = /[(]/.test(part) && !/^var\(--[\w-]+\)$/.test(part);
  if (v.px !== null && !(calc && v.dim) && !onScale(v.px) && !/^var\(--page-[ml]\)$/.test(part)) return "skala";
  if (v.raw.some((n) => n !== 0)) return "roh";
  if (/^margin/.test(prop) && !(v.px !== null && v.px <= 0) && !/^-|calc\(\s*-|\*\s*-1/.test(part)) return "außen";
  return null;
}
const parts = (value: string) => split(value.replace(/!important/gi, "").trim(), /[\s/]/);
const tidy = (s: string) => s.replace(/\s+/g, " ").replace(/\s*([,>+~()])\s*/g, "$1").trim();
const selectors = (s: string) => split(s, /,/).map(tidy);

type Css = { file: string; rules: { ctx: string; sels: string[]; body: string[]; at: number; decls: { prop: string; value: string; line: number }[] }[] };
function readCss(file: string, text: string): Css {
  const rules: Css["rules"] = [];
  postcss.parse(text, { from: file }).walkRules((r: Rule) => {
    const ctx: string[] = [];
    let sels = selectors(r.selector);
    for (let p = r.parent; p && p.type !== "root"; p = p.parent as typeof p) {
      if (p.type === "atrule") ctx.unshift(tidy(`@${(p as AtRule).name} ${(p as AtRule).params}`));
      else if (p.type === "rule") sels = selectors((p as Rule).selector).flatMap((a) => sels.map((b) => (b.includes("&") ? b.replaceAll("&", a) : `${a} ${b}`)));
    }
    const decls: Css["rules"][number]["decls"] = [];
    const add = (n: { nodes?: unknown[] }) => {
      for (const d of (n.nodes ?? []) as { type: string; prop: string; value: string; name: string; source?: { start?: { line: number } } }[]) if (d.type === "decl") decls.push({ prop: d.prop.startsWith("--") ? d.prop : d.prop.toLowerCase(), value: d.value.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\s+/g, " ").trim(), line: d.source?.start?.line ?? 0 });
    };
    add(r);
    // declarations inside a nested @media belong to this rule, in that context
    r.each((n) => {
      if (n.type !== "atrule") return;
      const inner = [...decls.splice(0)];
      add(n);
      if (decls.length) rules.push({ ctx: [...ctx, tidy(`@${n.name} ${n.params}`)].join(" "), sels, body: decls.map((d) => `${d.prop}:${d.value}`), at: rules.length, decls: [...decls] });
      decls.splice(0, decls.length, ...inner);
    });
    rules.push({ ctx: ctx.join(" "), sels, body: decls.map((d) => `${d.prop}:${d.value}`), at: rules.length, decls });
  });
  return { file, rules };
}

// ------------------------------------------------------------------ TSX
type Node = { type: string; start: number; end: number; [k: string]: unknown };
const isNode = (x: unknown): x is Node => !!x && typeof x === "object" && typeof (x as Node).type === "string";
const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
type Found = { prop: string; css: string; at: number; sel: string; def: boolean };
type Tsx = { file: string; found: Found[]; units: Unit[]; text: string; sheets: Css[] };

function readTsx(file: string, text: string): Tsx {
  const { program, errors } = parseSync(file, text, { lang: file.endsWith("x") ? "tsx" : "ts" } as never) as unknown as { program: Node; errors: { message: string }[] };
  if (errors.length) throw new Error(`${file}: ${errors[0].message}`);
  const found: Found[] = [];
  const units: Unit[] = [];
  const sheets: Css[] = [];
  const consts = new Map<string, Node[]>();
  const each = (n: Node, f: (c: Node) => void) => {
    for (const k in n) {
      const v = n[k];
      if (Array.isArray(v)) v.forEach((c) => isNode(c) && f(c));
      else if (isNode(v)) f(v);
    }
  };
  const nameOf = (n: unknown): string => (!isNode(n) ? "" : n.type === "JSXMemberExpression" ? `${nameOf(n.object)}.${nameOf(n.property)}` : String(n.name ?? n.value ?? ""));
  (function collect(n: Node) {
    if (n.type === "VariableDeclarator" && isNode(n.init)) consts.set(nameOf(n.id), [...(consts.get(nameOf(n.id)) ?? []), n.init]);
    each(n, collect);
  })(program);

  /** An expression as CSS: every value it can take (a condition gives both). Runtime values become a dynamic var. */
  const DYN = "var(--ts-dynamic)";
  const values = (n: Node, depth = 0): string[] => {
    const again = (x: unknown) => (isNode(x) && depth < 8 ? values(x, depth + 1) : [DYN]);
    const px = (x: string) => (/^-?[\d.]+$/.test(x) ? x + "px" : x);
    switch (n.type) {
      case "Literal": return typeof n.value === "number" ? [`${n.value}px`] : typeof n.value === "string" ? [n.value] : [];
      case "ParenthesizedExpression": case "TSAsExpression": case "TSNonNullExpression": case "TSSatisfiesExpression": return again(n.expression);
      case "UnaryExpression": return n.operator === "-" ? again(n.argument).map((x) => (/^[\d.]+px$/.test(x) ? `-${x}` : `calc(-1 * ${x})`)) : [DYN];
      case "ConditionalExpression": return [...again(n.consequent), ...again(n.alternate)];
      case "LogicalExpression": return [...(n.operator === "&&" ? [] : again(n.left)), ...again(n.right)];
      case "Identifier": {
        if (n.name === "undefined") return [];
        const d = consts.get(String(n.name));
        return d?.length === 1 && ["Literal", "UnaryExpression", "TemplateLiteral", "ConditionalExpression", "BinaryExpression"].includes(d[0].type) ? again(d[0]) : [DYN];
      }
      case "TemplateLiteral": {
        const q = n.quasis as { value: { cooked: string } }[];
        const e = n.expressions as Node[];
        return [q.map((x, i) => x.value.cooked + (i < e.length ? (/^(px|[a-z%])/.test(q[i + 1].value.cooked) ? bare(e[i], depth) : again(e[i])[0] ?? DYN) : "")).join("").replace(/(var\(--ts-dynamic\)|calc\([^;]*?\))(px|r?em|%)/g, "$1")];
      }
      case "BinaryExpression": {
        if (!["+", "-", "*", "/"].includes(String(n.operator))) return [DYN];
        const plain = (x: string) => (n.operator === "*" || n.operator === "/" ? x.replace(/^(-?[\d.]+)px$/, "$1") : x);
        const l = again(n.left);
        const r = again(n.right);
        // `depth * 14`: the literal is the distance, the other side counts it
        const out = l.flatMap((a) => r.map((b) => (n.operator === "*" && /^-?[\d.]+px$/.test(a) && /^-?[\d.]+px$/.test(b) ? `calc(${a} * ${plain(b)})` : n.operator === "/" ? `calc(${a} / ${plain(b)})` : `calc(${a} ${n.operator} ${b})`)));
        return out;
      }
      case "CallExpression": {
        const m = /^Math\.(min|max)$/.exec(text.slice((n.callee as Node).start, (n.callee as Node).end));
        return m ? [`${m[1]}(${(n.arguments as Node[]).map((a) => again(a)[0] ?? DYN).join(", ")})`] : [DYN];
      }
      default: return [DYN];
    }
    function bare(x: Node, d: number) {
      const v = values(x, d + 1)[0] ?? DYN;
      return v.replace(/^(-?[\d.]+)px$/, "$1");
    }
  };
  const put = (prop: string, v: unknown, sel: string) => {
    if (!isNode(v)) return;
    const p = prop.startsWith("--") ? prop : kebab(prop);
    const def = p.startsWith("--");
    if (def || PROP.test(p)) for (const css of values(v)) found.push({ prop: p, css, at: v.start, sel, def });
  };
  const styles = (n: unknown, sel: string, seen = new Set<Node>()): void => {
    if (!isNode(n) || seen.has(n)) return;
    seen.add(n);
    if (n.type === "ObjectExpression") {
      for (const p of n.properties as Node[]) p.type === "SpreadElement" ? styles(p.argument, sel, seen) : put(nameOf(p.key), p.value, sel);
    } else if (n.type === "Identifier") for (const d of consts.get(String(n.name)) ?? []) styles(d, sel, seen);
    else if (["ConditionalExpression", "LogicalExpression", "TSAsExpression", "TSSatisfiesExpression", "ParenthesizedExpression", "JSXExpressionContainer", "CallExpression", "ArrowFunctionExpression"].includes(n.type)) each(n, (c) => styles(c, sel, seen));
  };
  let unit = 0;
  (function walk(n: Node, fn: string, tag: string) {
    const named = n.type === "FunctionDeclaration" ? nameOf(n.id) : n.type === "VariableDeclarator" && isNode(n.init) && /Function|CallExpression/.test(n.init.type) ? nameOf(n.id) : n.type === "ClassDeclaration" ? nameOf(n.id) : "";
    // the outermost named function (a component) is the place; helpers inside it belong to it
    if (named && !fn) {
      fn = named;
      units.push({ file, ctx: "", key: named, body: text.slice(n.start, n.end).split("\n").map((l) => l.trim()).filter((l) => l.length > 3).map((l) => l.replaceAll(named, "§")), at: unit++ });
    }
    // a style sheet written as a string (`<style>`, an injected sheet)
    const sheet = n.type === "TemplateLiteral" ? (n.quasis as { value: { cooked: string } }[]).map((q) => q.value.cooked).join("var(--ts-dynamic)") : n.type === "Literal" && typeof n.value === "string" ? n.value : "";
    if (/\{[^{}]*(margin|padding|gap)[\w-]*\s*:/.test(sheet)) {
      try {
        const at = text.slice(0, n.start).split("\n").length - 1;
        const s = readCss(file, sheet);
        for (const r of s.rules) for (const d of r.decls) d.line += at;
        sheets.push(s);
      } catch {
        /* text with braces, not CSS */
      }
    }
    if (n.type === "JSXOpeningElement") tag = nameOf(n.name);
    if (n.type === "JSXAttribute" && nameOf(n.name).toLowerCase().endsWith("style")) styles(n.value, `${fn} <${tag}>`);
    const T = n.type === "VariableDeclarator" && isNode(n.id) && isNode(n.id.typeAnnotation) ? text.slice(n.id.typeAnnotation.start, n.id.typeAnnotation.end) : (n.type === "TSAsExpression" || n.type === "TSSatisfiesExpression") && isNode(n.typeAnnotation) ? text.slice(n.typeAnnotation.start, n.typeAnnotation.end) : "";
    if (/CSSProperties/.test(T)) styles(n.init ?? n.expression, `${fn} style`);
    if (n.type === "AssignmentExpression" && isNode(n.left) && n.left.type === "MemberExpression" && isNode(n.left.object) && /(^|\.)style!?$/.test(text.slice(n.left.object.start, n.left.object.end))) put(nameOf(n.left.property), n.right, `${fn} style`);
    if (n.type === "CallExpression" && isNode(n.callee) && n.callee.type === "MemberExpression" && nameOf(n.callee.property) === "setProperty") {
      const [k, v] = n.arguments as Node[];
      if (k?.type === "Literal") put(String(k.value), v, `${fn} style`);
    }
    each(n, (c) => walk(c, fn, tag));
  })(program, "", "");
  const uniq = new Map(found.map((f) => [`${f.at}|${f.prop}|${f.css}`, f]));
  return { file, found: [...uniq.values()], units, text, sheets };
}

// ------------------------------------------------------------------ Swift
type Tok = { t: string; at: number };
function swiftTokens(src: string): Tok[] {
  const out: Tok[] = [];
  const re = /\/\/[^\n]*|"""[\s\S]*?"""|"(?:\\\([^)]*\)|\\.|[^"\\\n])*"|\d[\d_]*(?:\.\d+)?|[A-Za-z_]\w*|\.\.[.<]|[-+*/]=|&&|\|\||[=!<>]=|\?\?|->|\S/g;
  // block comments nest in Swift
  let clean = "";
  for (let i = 0, d = 0; i < src.length; i++) {
    const two = src.slice(i, i + 2);
    if (!d && two === "//") { const e = src.indexOf("\n", i); const s = src.slice(i, e < 0 ? undefined : e); clean += " ".repeat(s.length); i += s.length - 1; }
    else if (!d && src[i] === '"') { const m = (src.startsWith('"""', i) ? /"""[\s\S]*?"""/y : /"(?:\\\([^)]*\)|\\.|[^"\\\n])*"/y); m.lastIndex = i; const s = m.exec(src)?.[0] ?? '"'; clean += s; i += s.length - 1; }
    else if (two === "/*") (d++, (clean += "  "), i++);
    else if (d && two === "*/") (d--, (clean += "  "), i++);
    else clean += d && src[i] !== "\n" ? " " : src[i];
  }
  for (const m of clean.matchAll(re)) out.push({ t: m[0], at: m.index });
  return out;
}
type Consts = Map<string, number>;
const NUM = /^\d[\d_]*(\.\d+)?$/;
/** `let x: CGFloat = 16`, `static let pad = 16`: names with one plain number. */
function swiftConsts(toks: Tok[], prefix = ""): Consts {
  const m: Consts = new Map();
  toks.forEach((k, i) => {
    if (k.t !== "let") return;
    let j = i + 2;
    if (toks[j]?.t === ":") j += 2;
    if (toks[j]?.t !== "=") return;
    const neg = toks[j + 1]?.t === "-";
    const n = toks[j + 1 + +neg]?.t ?? "";
    const next = toks[j + 2 + +neg]?.t ?? "";
    if (NUM.test(n) && !/^([-+*/?.]|\.\.[.<])$/.test(next)) m.set(prefix + toks[i + 1].t, neg ? -+n : +n);
  });
  return m;
}
/** The names a distance may be written with: the scale and the roles in Theme.swift, mirrored where that file is not built. */
const SWIFT_TOKEN = /^[TWL]\.(s\d+|inset|headFade|(gap|pad)([A-Z]\w*)?)$/;
/** One expression: what breaks the rules in it (a ternary has two values), worked out, or its literals when a runtime value is in it. */
function swiftBad(toks: string[], consts: Consts): { value: string; kind: Kind; num?: number }[] {
  const text = toks.join("");
  if (SWIFT_EXCEPTIONS.some((e) => e.expr === text && consts.size && e.value === text.split("+").reduce((s, x) => s + (consts.get(x) ?? NaN), 0))) return [];
  let d = 0;
  const q = toks.findIndex((t) => ((d += "([".includes(t) ? 1 : ")]".includes(t) ? -1 : 0), t === "?" && !d));
  if (q > 0) {
    let k = 0;
    const c = toks.findIndex((t, i) => i > q && ((k += t === "?" ? 1 : 0), (d += "([".includes(t) ? 1 : ")]".includes(t) ? -1 : 0), t === ":" && !d && k-- === 0));
    if (c > 0) return [...swiftBad(toks.slice(q + 1, c), consts), ...swiftBad(toks.slice(c + 1), consts)];
  }
  if (toks[0] === "(" && toks.at(-1) === ")") {
    let k = 0;
    if (toks.findIndex((t) => ((k += t === "(" ? 1 : t === ")" ? -1 : 0), !k)) === toks.length - 1) return swiftBad(toks.slice(1, -1), consts);
  }
  // names to numbers: T.pad, Self.gap, gap, CGFloat(…)
  let js = "";
  let dyn = false;
  const lits: number[] = [];
  let raw = false; // a number written out, here or behind a name that is no token
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (NUM.test(t)) {
      const n = +t.replaceAll("_", "");
      js += n;
      if (toks[i - 1] !== "/" && !(n === 1 || n === 2 ? toks[i - 1] === "*" || toks[i + 1] === "*" : false)) (lits.push(n), (raw ||= n !== 0));
    } else if (/^[-+*/()]$/.test(t)) js += t;
    else if (/^[A-Za-z_]/.test(t)) {
      let name = t;
      while (toks[i + 1] === "." && /^[A-Za-z_]/.test(toks[i + 2] ?? "")) ((name += "." + toks[i + 2]), (i += 2));
      if (name === "CGFloat" && toks[i + 1] === "(") continue;
      const v = consts.get(name) ?? consts.get(name.replace(/^(Self|self)\./, ""));
      if (v === undefined) (dyn = true), (js += "0");
      else (js += `(${v})`), (raw ||= v !== 0 && !SWIFT_TOKEN.test(name));
    } else dyn = true;
  }
  if (!dyn) {
    const n = Number(new Function(`"use strict";try{return (${js || 0})}catch{return NaN}`)());
    return Number.isNaN(n) || !onScale(n) ? [{ value: text, kind: "skala", num: n }] : raw ? [{ value: text, kind: "roh", num: n }] : [];
  }
  return lits.some((n) => !onScale(n)) ? [{ value: text, kind: "skala" }] : raw ? [{ value: text, kind: "roh" }] : [];
}
const CALLS = new Set(["padding", "contentMargins", "safeAreaPadding", "listRowSpacing", "listSectionSpacing", "EdgeInsets", "NSDirectionalEdgeInsets", "UIEdgeInsets"]);
function readSwift(file: string, text: string, theme: Consts): Scan {
  const toks = swiftTokens(text);
  const consts: Consts = new Map([...theme, ...swiftConsts(toks)]);
  const items: Item[] = [];
  const units: Unit[] = [];
  const starts = [0, ...[...text.matchAll(/\n/g)].map((m) => m.index + 1)];
  const line = (at: number) => { let a = 0; let b = starts.length; while (b - a > 1) { const m = (a + b) >> 1; starts[m] <= at ? (a = m) : (b = m); } return a + 1; };
  const stack: { name: string; from: number; type: boolean }[] = [];
  let pending: { name: string; type: boolean } | null = null;
  const place = () => stack.filter((s) => s.name).map((s) => s.name).slice(0, 3).join(".") || "(Datei)";
  const args = (open: number) => {
    const out: { label: string; toks: Tok[] }[] = [];
    let d = 0;
    let cur: Tok[] = [];
    let i = open;
    for (; i < toks.length; i++) {
      const t = toks[i].t;
      if ("([{".includes(t)) { if (d++) cur.push(toks[i]); continue; }
      if (")]}".includes(t)) { if (!--d) break; cur.push(toks[i]); continue; }
      if (t === "," && d === 1) (out.push({ label: "", toks: cur }), (cur = []));
      else cur.push(toks[i]);
    }
    if (cur.length) out.push({ label: "", toks: cur });
    return out.map((a) => (/^[a-z]\w*$/i.test(a.toks[0]?.t ?? "") && a.toks[1]?.t === ":" ? { label: a.toks[0].t, toks: a.toks.slice(2) } : a));
  };
  const add = (prop: string, ex: Tok[]) => {
    if (!ex.length) return;
    for (const bad of swiftBad(ex.map((x) => x.t), consts)) items.push({ file, ctx: "", sels: [place()], prop, ...bad, line: line(ex[0].at) });
  };
  toks.forEach((k, i) => {
    const { t } = k;
    const prev = toks[i - 1]?.t;
    const next = toks[i + 1]?.t;
    if (/^(struct|class|enum|extension|protocol|actor)$/.test(t) && /^[A-Za-z_]/.test(next ?? "") && next !== "func" && next !== "var" && prev !== ".") pending = { name: next!, type: true };
    else if ((t === "func" || t === "var") && prev !== ".") pending = { name: next!, type: false };
    else if (t === "init" && next === "(" && prev !== ".") pending = { name: "init", type: false };
    else if (t === "{") { stack.push({ name: pending?.name ?? "", from: i, type: pending?.type ?? false }); pending = null; }
    else if (t === "}") {
      const s = stack.at(-1);
      if (s?.name && !stack.slice(0, -1).some((x) => x.name && !x.type)) {
        const key = place();
        units.push({ file, ctx: "", key, body: text.slice(toks[s.from].at, k.at).split("\n").map((l) => l.trim()).filter((l) => l.length > 3), at: units.length });
      }
      stack.pop();
    } else if (t === "=" || t === "\n") { if (pending && !pending.type) pending = null; }
    if (CALLS.has(t) && next === "(" && prev !== "func") {
      const a = args(i + 1);
      if (/EdgeInsets$/.test(t)) for (const x of a) add(`${t}.${x.label}`, x.toks);
      else {
        const edge = a.length > 1 && /^[.[]/.test(a[0].toks[0]?.t ?? "") ? a[0].toks.map((x) => x.t).join("") : "";
        const v = edge ? a[1] : a[0];
        const first = v?.toks.map((x) => x.t) ?? [];
        // .padding(.horizontal) and .padding(EdgeInsets(…)): no number of its own here
        if (v && first[0] !== "." && first[0] !== "[" && !/EdgeInsets$/.test(first[0] ?? "")) add(`${t}(${edge})`, v.toks);
      }
    }
    // `.init(top: …, leading: …)` where an EdgeInsets is expected
    if (t === "init" && prev === "." && next === "(") for (const x of args(i + 1)) if (/^(top|leading|bottom|trailing|left|right)$/.test(x.label)) add(`EdgeInsets.${x.label}`, x.toks);
    if ((t === "spacing" || t === "minLength" || t === "horizontalSpacing" || t === "verticalSpacing") && next === ":" && (prev === "(" || prev === ",")) {
      const ex: Tok[] = [];
      for (let d = 0, j = i + 2; j < toks.length; j++) {
        const x = toks[j].t;
        if (!d && (x === "," || x === ")")) break;
        d += "([{".includes(x) ? 1 : ")]}".includes(x) ? -1 : 0;
        ex.push(toks[j]);
      }
      // a parameter with a default, `spacing: CGFloat = 6`: the default counts
      const eq = ex.findIndex((x) => x.t === "=");
      add(t, eq >= 0 ? ex.slice(eq + 1) : ex);
    }
  });
  return { items, units };
}

// ------------------------------------------------------------------ all of it
export function scan(files: Files): Scan {
  const css: Css[] = [];
  const tsx: Tsx[] = [];
  const out: Scan = { items: [], units: [] };
  const theme = new Map<string, number>();
  for (const [f, name] of SWIFT_THEMES) for (const [k, v] of swiftConsts(swiftTokens(files.get(f) ?? ""), name + ".")) theme.set(k, v);
  for (const [f, text] of files) {
    if (!inScope(f)) continue;
    if (f.endsWith(".css")) css.push(readCss(f, text));
    else if (/\.tsx?$/.test(f)) {
      const t = readTsx(f, text);
      tsx.push(t);
      css.push(...t.sheets);
    }
    else {
      const s = readSwift(f, text, theme);
      out.items.push(...s.items);
      out.units.push(...s.units);
    }
  }
  const vars: Vars = new Map();
  const def = (name: string, file: string, value: string) => vars.set(name, [...(vars.get(name) ?? []), { file, value }]);
  for (const c of css) for (const r of c.rules) for (const d of r.decls) if (d.prop.startsWith("--")) def(d.prop, c.file, d.value);
  for (const t of tsx) for (const f of t.found) if (f.def) def(f.prop, t.file, f.css);

  // The own variables that end up in a distance: their definitions are read like one.
  const used = new Set<string>();
  const use = (value: string) => {
    for (const m of value.matchAll(/var\(\s*(--[\w-]+)/g)) if (!used.has(m[1])) (used.add(m[1]), (vars.get(m[1]) ?? []).forEach((d) => use(d.value)));
  };
  for (const c of css) for (const r of c.rules) for (const d of r.decls) if (PROP.test(d.prop)) use(d.value);
  for (const t of tsx) for (const f of t.found) if (!f.def) use(f.css);

  const counts = (prop: string) => PROP.test(prop) || used.has(prop);
  for (const c of css) {
    for (const r of c.rules) {
      out.units.push({ file: c.file, ctx: r.ctx, key: r.sels.join(","), body: r.body, at: r.at, n: r.sels.length });
      if (c.file === TOKENS) continue; // the source itself: spacing.test.ts pins its values
      const md = r.sels.every((s) => MARKDOWN.some((m) => new RegExp(`\\${m}(?![\\w-])[^ >]*[ >]`).test(s)));
      for (const d of r.decls) {
        if (!counts(d.prop)) continue;
        for (const p of parts(d.value)) {
          const kind = judge(p, d.prop, vars);
          if (!kind || (kind === "außen" && md)) continue;
          if (CSS_EXCEPTIONS.some((e) => e.file === c.file && !r.ctx && r.sels.length === 1 && tidy(e.selector) === r.sels[0] && e.prop === d.prop && p === `${e.value}px`)) continue;
          out.items.push({ file: c.file, ctx: r.ctx, sels: r.sels, prop: d.prop, value: p, kind, line: d.line });
        }
      }
    }
  }
  for (const t of tsx) {
    out.units.push(...t.units);
    for (const f of t.found) {
      if (!counts(f.prop)) continue;
      for (const p of parts(f.css)) {
        const kind = judge(p, f.prop, vars);
        if (kind) out.items.push({ file: t.file, ctx: "", sels: [f.sel], prop: f.prop, value: p.replaceAll("var(--ts-dynamic)", "…"), kind, line: t.text.slice(0, f.at).split("\n").length });
      }
    }
  }
  return out;
}
/** A rule's border radius in px, for the exceptions' radius rule. */
export function radius(files: Files, file: string, selector: string): number | null {
  const all: Vars = new Map();
  for (const f of [TOKENS, file]) for (const r of readCss(f, files.get(f) ?? "").rules.slice(0)) for (const d of r.decls) if (d.prop.startsWith("--") && !all.has(d.prop)) all.set(d.prop, [{ file: f, value: d.value }]);
  const want = selectors(selector).join(",");
  let v: number | null = null;
  for (const r of readCss(file, files.get(file) ?? "").rules) if (r.sels.join(",") === want) for (const d of r.decls) if (d.prop === "border-radius") v = evalCss(d.value, all).px;
  return v;
}
/** A token's px, through the roles. */
export function token(files: Files, name: string): number | null {
  const vars: Vars = new Map();
  for (const d of readCss(TOKENS, files.get(TOKENS) ?? "").rules[0].decls) if (d.prop.startsWith("--")) vars.set(d.prop, [{ file: TOKENS, value: d.value }]);
  return vars.has(name) ? evalCss(`var(${name})`, vars).px : null;
}

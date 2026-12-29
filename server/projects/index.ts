// Projekte inside a Bereich (Alex, 8 Dec): a project is a folder in the Bereich's vault folder with a context.md,
// ~/vaults/mosesgdev/projekte/<bereich>/<projekt>/context.md (context.md holds the project's notes). Jeff keeps no
// list of its own: the folders are the list. "+" in the Bereich makes the folder through the /ops write path.
//   GET  /api/projects?area=<id>         the Bereich's projects
//   POST /api/projects { area, name }    a new project folder with its context.md (one commit in /ops)
//   POST /api/projects/close  { area, id }  closes it: `status: abgeschlossen` + `closed: <YYYY-MM-DD>` in its
//   POST /api/projects/reopen { area, id }  context.md's front matter (one commit); reopening removes both.
//   POST /api/projects/settings { area, id, coordinator?, parallel? }  the project's settings (Alex, 22 Dec):
//        `koordinator: an` and `koordinator-sessions: <1-5>` in the same front matter (one commit, other lines kept).
//        Turning the coordinator off while tasks wait needs `waiting: "start" | "drop"` (else 409 with the list).
// Abschließen (Alex, 10 Dec): the folder stays where it is, so paths, sessions and meetings keep pointing at it. A
// closed project leaves the Bereich's list (it sits folded under "Abgeschlossen"), the project pickers and the
// meeting auto-assignment; its sessions, meetings and documents stay as they are.
//   GET  /api/documents?area=&project=   files in the Bereich's (or the project's) folder that are not notes
//   GET  /api/vault/file?path=           one of those files, read-only
// A session's project lives on the session (data/sessions.json, `project`), a meeting's in data/meetings.json.
import { createReadStream, existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, extname, join, relative, sep } from "node:path";
import { config } from "../core/config.ts";
import { HttpError, need, route } from "../core/http.ts";
import { publish } from "../core/live.ts";
import { VAULTS, vaultOf } from "../context/index.ts";
import { addToOps, editInOps, frontMatter } from "../ops/index.ts";
import { brief, factsIn, goalLine, pageTemplate, parsePage, readPage, type Brief, type Fact } from "./page.ts";

export type Project = {
  /** The folder's name, unique inside its Bereich. */
  id: string;
  area: string;
  name: string;
  /** The folder, relative to ~/vaults (what /api/vault/note and the side column take). */
  path: string;
  /** Other names the project goes by (front matter `aliases`): meeting titles match them too. */
  aliases: string[];
  /** People who belong to it (front matter `teilnehmer` or `people`): their meetings land here. */
  people: string[];
  updated: number;
  /** When it was closed (front matter `status: abgeschlossen`, `closed: <day>`), else null: open. */
  closed: number | null;
  /** The first line of its context.md's "## Ziel", else null (server/projects/page.ts). */
  goal: string | null;
  /** Koordinator (Alex, 22 Dec; front matter `koordinator: an`): one standing Hermes conversation takes tasks and
   *  hands them to sessions (server/projects/coordinator.ts). Off by default: then all stays as before. */
  coordinator: boolean;
  /** How many of the coordinator's sessions run at once (front matter `koordinator-sessions`, 1–5, default 3). */
  parallel: number;
};

/** The default and the range of "Sessions gleichzeitig". */
export const PARALLEL_DEFAULT = 3;
export const parallelOf = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(5, n) : PARALLEL_DEFAULT;
};
const isOn = (v: string | undefined) => /^(an|ja|true|on|1)$/i.test((v ?? "").trim());

/** Folders inside a Bereich's folder that are never projects. */
const NOT_PROJECTS = new Set(["memory", "claude-memory", "archive", "archiv", "_archiv", "logs", "log", "daily", "inbox", "_inbox", "attachments", "assets"]);

/** "[a, b]", "a, b" or "a" → ["a", "b"]. */
export const listOf = (v: string | undefined) =>
  (v ?? "")
    .replace(/^\[|\]$/g, "")
    .split(",")
    .map((x) => x.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);

/** A project's name: front matter title/name, else the first heading, else the folder. */
export function nameOf(folder: string, text: string) {
  const fm = frontMatter(text);
  const head = text.replace(/^---\n[\s\S]*?\n---\n?/, "").match(/^#\s+(.+)$/m)?.[1]?.trim();
  return fm.title || fm.name || head || folder;
}

const cache = new Map<string, { at: number; list: Project[] }>();

/** The projects of one Bereich (newest change first). No vault folder: none. */
export function projectsOf(area: string): Project[] {
  if (!area) return [];
  const hit = cache.get(area);
  if (hit && Date.now() - hit.at < 15_000) return hit.list;
  const dir = vaultOf(area).dir;
  const out: Project[] = [];
  if (dir) {
    const root = join(VAULTS(), dir);
    let names: string[] = [];
    try {
      names = readdirSync(root);
    } catch {
      /* gone */
    }
    for (const n of names) {
      if (n.startsWith(".") || n.startsWith("_") || NOT_PROJECTS.has(n.toLowerCase())) continue;
      const ctx = join(root, n, "context.md");
      try {
        if (!statSync(join(root, n)).isDirectory() || !existsSync(ctx)) continue;
        const text = readFileSync(ctx, "utf8");
        const fm = frontMatter(text);
        out.push({ id: n, area, name: nameOf(n, text), path: join(dir, n), aliases: listOf(fm.aliases), people: listOf(fm.teilnehmer ?? fm.people), updated: latest(join(root, n)), closed: closedOf(fm, ctx), goal: goalLine(parsePage(text)), coordinator: isOn(fm.koordinator), parallel: parallelOf(fm["koordinator-sessions"]) });
      } catch {
        /* unreadable: left out */
      }
    }
  }
  out.sort((a, b) => a.name.localeCompare(b.name, "de"));
  cache.set(area, { at: Date.now(), list: out });
  return out;
}

/** Every Bereich's projects (meetings are matched against all of them). */
export const allProjects = () => config().areas.flatMap((a) => projectsOf(a.id));

export const projectOf = (area: string | null | undefined, id: string | null | undefined) => (area && id ? (projectsOf(area).find((p) => p.id === id) ?? null) : null);

/** The project of a coordinating session while its coordinator is switched on and the project open, else null. */
export function activeProjectOf(s: { coordinator?: string; area: string | null } | undefined): Project | null {
  if (!s?.coordinator || !s.area) return null;
  const p = projectOf(s.area, s.coordinator);
  return p && p.coordinator && !p.closed ? p : null;
}

/** Closed: `status: abgeschlossen`; when, from `closed:` (else the file's own time). */
function closedOf(fm: Record<string, string>, file: string): number | null {
  if ((fm.status ?? "").toLowerCase() !== "abgeschlossen") return null;
  const t = Date.parse(fm.closed ?? "");
  if (Number.isFinite(t)) return t;
  try {
    return statSync(file).mtimeMs;
  } catch {
    return Date.now();
  }
}

/** The context.md with the project closed on `day` (YYYY-MM-DD) or, with null, open again: sets or removes
 *  `status: abgeschlossen` and `closed:` in the front matter and leaves every other line as it was. */
export function withClosed(text: string, day: string | null): string {
  const m = text.match(/^---\n(?:([\s\S]*?)\n)?---(?:\n|$)/);
  const drop = (l: string) => /^closed:/.test(l) || /^status:\s*["']?abgeschlossen["']?\s*$/i.test(l);
  const lines = m && m[1] ? m[1].split("\n") : [];
  const keep = lines.filter((l) => !drop(l) && !(day && /^status:/.test(l)));
  const body = m ? text.slice(m[0].length) : text;
  const next = day ? [...keep, "status: abgeschlossen", `closed: ${day}`] : keep;
  if (!next.length) return body.replace(/^\n/, "");
  return `---\n${next.join("\n")}\n---\n${m ? body : `\n${body}`}`;
}

/** The context.md with front matter keys set (a value) or removed (null). A key that is there keeps its line's
 *  place; a new one goes at the end; every other line stays exactly as it was. */
export function withFront(text: string, set: Record<string, string | null>): string {
  const m = text.match(/^---\n(?:([\s\S]*?)\n)?---(?:\n|$)/);
  const lines = m && m[1] ? m[1].split("\n") : [];
  const keyOf = (l: string) => l.match(/^([A-Za-z_][\w-]*):/)?.[1];
  const done = new Set<string>();
  const out: string[] = [];
  for (const l of lines) {
    const k = keyOf(l);
    if (k && k in set) {
      if (done.has(k)) continue;
      done.add(k);
      if (set[k] !== null) out.push(`${k}: ${set[k]}`);
    } else out.push(l);
  }
  for (const [k, v] of Object.entries(set)) if (!done.has(k) && v !== null) out.push(`${k}: ${v}`);
  const body = m ? text.slice(m[0].length) : text;
  if (!out.length) return m ? body.replace(/^\n/, "") : text;
  return `---\n${out.join("\n")}\n---\n${m ? body : `\n${body}`}`;
}

/** The project's settings (Einstellungen): the coordinator on or off and how many of its sessions run at once.
 *  One commit in /ops through the same write path as closing; the answer comes once committed here, the push follows. */
export async function setSettings(area: string, id: string, o: { coordinator?: boolean; parallel?: number }): Promise<Project> {
  const a = config().areas.find((x) => x.id === area);
  if (!a) throw new HttpError(400, "Diesen Bereich gibt es nicht.");
  const p = projectsOf(area).find((x) => x.id === id);
  if (!p) throw new HttpError(404, "Das Projekt gibt es in dem Bereich nicht.");
  if (!p.path.startsWith("mosesgdev/")) throw new HttpError(400, `Der Ordner von ${a.label} liegt nicht in /ops.`);
  const set: Record<string, string | null> = {};
  if (o.coordinator !== undefined) set.koordinator = o.coordinator ? "an" : null;
  if (o.parallel !== undefined) set["koordinator-sessions"] = parallelOf(o.parallel) === PARALLEL_DEFAULT ? null : String(parallelOf(o.parallel));
  if (!Object.keys(set).length) return p;
  const rel = `${p.path.slice("mosesgdev/".length)}/context.md`;
  const what = o.coordinator !== undefined ? `Koordinator ${o.coordinator ? "an" : "aus"}` : `${parallelOf(o.parallel)} Sessions gleichzeitig`;
  await editInOps(rel, (t) => withFront(t, set), `${basename(vaultOf(area).dir ?? a.id)}: Projekt ${p.name}: ${what}`, `Alex in Jeff (Projekt-Einstellungen)`, { pushLater: true });
  cache.delete(area);
  publish({ t: "projects.changed", area });
  return projectsOf(area).find((x) => x.id === id)!;
}

/** Closes a project (a day) or opens it again (null): one commit in /ops, then everyone gets the new list. */
export async function setClosed(area: string, id: string, closed: boolean): Promise<Project> {
  const a = config().areas.find((x) => x.id === area);
  if (!a) throw new HttpError(400, "Diesen Bereich gibt es nicht.");
  const p = projectsOf(area).find((x) => x.id === id);
  if (!p) throw new HttpError(404, "Das Projekt gibt es in dem Bereich nicht.");
  if (!p.path.startsWith("mosesgdev/")) throw new HttpError(400, `Der Ordner von ${a.label} liegt nicht in /ops.`);
  const day = new Date().toISOString().slice(0, 10);
  const rel = `${p.path.slice("mosesgdev/".length)}/context.md`;
  await editInOps(rel, (t) => withClosed(t, closed ? day : null), `${basename(vaultOf(area).dir ?? a.id)}: Projekt ${p.name} ${closed ? "abgeschlossen" : "wieder geöffnet"}`, `Alex in Jeff (Projekt ${closed ? "abschließen" : "wieder öffnen"})`);
  cache.delete(area);
  publish({ t: "projects.changed", area });
  return projectsOf(area).find((x) => x.id === id)!;
}

/** When anything in the folder last changed (two levels, enough for "recently active"). */
function latest(dir: string, depth = 0): number {
  let t = 0;
  try {
    for (const n of readdirSync(dir)) {
      if (n.startsWith(".")) continue;
      const st = statSync(join(dir, n));
      t = Math.max(t, st.mtimeMs);
      if (st.isDirectory() && depth < 1) t = Math.max(t, latest(join(dir, n), depth + 1));
    }
  } catch {
    /* gone */
  }
  return t;
}

/** A folder name for a new project: lower case, a-z 0-9 and dashes. */
export const folderOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");

export async function createProject(area: string, name: string): Promise<Project> {
  const a = config().areas.find((x) => x.id === area);
  if (!a) throw new HttpError(400, "Diesen Bereich gibt es nicht.");
  const v = vaultOf(area);
  if (!v.dir) throw new HttpError(400, `Für ${a.label} gibt es in /ops noch keinen Ordner (${v.want}).`);
  if (!v.dir.startsWith("mosesgdev/")) throw new HttpError(400, `Der Ordner von ${a.label} liegt nicht in /ops.`);
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 80);
  const folder = folderOf(clean);
  if (folder.length < 2) throw new HttpError(400, "Der Name ist zu kurz.");
  if (NOT_PROJECTS.has(folder) || existsSync(join(VAULTS(), v.dir, folder))) throw new HttpError(409, `Einen Ordner ${folder} gibt es in ${a.label} schon.`);
  const day = new Date().toISOString().slice(0, 10);
  // Ziel, Stand and Regeln, empty (page.ts): a new session in the project gets them once filled in.
  const text = pageTemplate(clean, day);
  await addToOps([{ rel: `${v.dir.slice("mosesgdev/".length)}/${folder}/context.md`, text }], `${basename(v.dir)}: Projekt ${clean} angelegt`, "Alex in Jeff (Projekt +)");
  cache.delete(area);
  publish({ t: "projects.changed", area });
  return projectsOf(area).find((p) => p.id === folder)!;
}

// ---- Projektkontext: Ziel, Stand, Regeln (context.md) and the facts filed for a project (page.ts) ----

/** The Bereich's memory folder (relative to ~/vaults), where its facts live; null without one. */
export function memoryDirOf(area: string): string | null {
  const dir = vaultOf(area).dir;
  if (!area || !dir) return null;
  for (const sub of ["memory", "claude-memory"]) if (existsSync(join(VAULTS(), dir, sub))) return join(dir, sub);
  return null;
}

/** Every fact of a Bereich, each with its project (front matter `project:`) or null (the Bereich's own). */
export function factsOf(area: string): Fact[] {
  try {
    const m = memoryDirOf(area);
    return m ? factsIn(VAULTS(), m) : [];
  } catch {
    return [];
  }
}

/** A project's page: Ziel, Stand, Regeln (or its beginning), whether it is still the empty template, its path. */
export function pageOf(area: string, id: string) {
  const p = projectOf(area, id);
  if (!p) return null;
  const path = join(p.path, "context.md");
  return { project: p, path, page: readPage(VAULTS(), path) ?? parsePage("") };
}

/** What a Bereich is, from its own context.md (its Ziel, else its beginning), else null: for sorting a session into
 *  one (server/projects/triage.ts). */
export function areaPage(area: string): string | null {
  const dir = vaultOf(area).dir;
  const page = dir ? readPage(VAULTS(), join(dir, "context.md")) : null;
  return page?.goal ?? page?.intro ?? null;
}

/** The block a new session in this project gets once, with its first message (PRODUCT.md "Projektkontext beim
 *  Start"). null without a project, for an empty template, or when the vault cannot be read: then nothing is
 *  attached. Never throws: a session start must never fail on the vault. */
export function projectBrief(area: string | null | undefined, id: string | null | undefined): Brief | null {
  if (!area || !id) return null;
  try {
    const x = pageOf(area, id);
    if (!x || x.page.empty) return null;
    const a = config().areas.find((y) => y.id === area);
    const facts = factsOf(area).filter((f) => f.project?.toLowerCase() === id.toLowerCase());
    return brief({ name: x.project.name, area: a?.label ?? area, page: x.page, pagePath: x.path, facts, memoryDir: memoryDirOf(area) });
  } catch (e) {
    console.warn(`[projects] context for ${area}/${id}: ${(e as Error).message}`);
    return null;
  }
}

// ---- Dokumente: files in the folder that are not notes ----

export type Doc = { path: string; /** the full path (a dragged document names it to the agent) */ file: string; name: string; updated: number; size: number; project: string | null };
const SKIP_DIRS = new Set(["memory", "claude-memory", "node_modules", "logs", "log", ".git", ".obsidian", ".trash"]);

/** Files under a Bereich's folder (or one project's) that are not Markdown notes, newest first. */
export function documentsOf(area: string, project?: string | null): Doc[] {
  const dir = vaultOf(area).dir;
  if (!dir) return [];
  const base = project ? join(dir, project) : dir;
  const out: Doc[] = [];
  const walk = (rel: string, depth: number) => {
    let names: string[] = [];
    try {
      names = readdirSync(join(VAULTS(), rel));
    } catch {
      return;
    }
    for (const n of names) {
      if (n.startsWith(".") || n === "AGENTS.md" || n === "CLAUDE.md") continue;
      const r = join(rel, n);
      let st;
      try {
        st = statSync(join(VAULTS(), r));
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (depth < 3 && !SKIP_DIRS.has(n.toLowerCase())) walk(r, depth + 1);
      } else if (!/\.md$/i.test(n)) {
        const inside = relative(dir, r).split(sep);
        out.push({ path: r, file: join(VAULTS(), r), name: n, updated: st.mtimeMs, size: st.size, project: project ?? (inside.length > 1 && existsSync(join(VAULTS(), dir, inside[0], "context.md")) ? inside[0] : null) });
      }
    }
  };
  walk(base, 1);
  return out.sort((a, b) => b.updated - a.updated).slice(0, 200);
}

const TYPES: Record<string, string> = { ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8", ".csv": "text/csv; charset=utf-8", ".json": "application/json", ".html": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".markdown": "text/markdown; charset=utf-8", ".yaml": "text/plain; charset=utf-8", ".yml": "text/plain; charset=utf-8", ".log": "text/plain; charset=utf-8", ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm" };

export function projectRoutes() {
  route("GET", "/api/projects", (req) => {
    const area = req.query.get("area") ?? "";
    const v = vaultOf(area);
    return { projects: projectsOf(area), vault: v.dir, vaultWant: v.want };
  });
  route("POST", "/api/projects", async (req) => {
    const b = await req.body();
    return createProject(need(b.area, "area"), need(b.name, "name"));
  });
  route("POST", "/api/projects/close", async (req) => {
    const b = await req.body();
    return setClosed(need(b.area, "area"), need(b.id, "id"), true);
  });
  route("POST", "/api/projects/reopen", async (req) => {
    const b = await req.body();
    return setClosed(need(b.area, "area"), need(b.id, "id"), false);
  });
  /** The project's context (its own view, right column): Ziel, Stand, Regeln, the page's path and its facts. */
  route("GET", "/api/projects/page", (req) => {
    const area = req.query.get("area") ?? "";
    const id = req.query.get("id") ?? "";
    const x = pageOf(area, id);
    if (!x) throw new HttpError(404, "Das Projekt gibt es in dem Bereich nicht.");
    const { goal, state, rules, intro, empty } = x.page;
    return { path: x.path, goal, state, rules, intro: intro ? intro.slice(0, 1200) : null, empty, facts: factsOf(area).filter((f) => f.project?.toLowerCase() === id.toLowerCase()) };
  });
  /** A Bereich's facts with their project (null = the Bereich's own): "Gemerkt im Bereich" and a project's "Gemerkt". */
  route("GET", "/api/facts", (req) => ({ facts: factsOf(req.query.get("area") ?? "") }));
  route("GET", "/api/documents", (req) => ({ documents: documentsOf(req.query.get("area") ?? "", req.query.get("project") || null) }));
  route("GET", "/api/vault/file", (req, res) => {
    const rel = req.query.get("path") ?? "";
    if (!rel || rel.startsWith("/") || rel.split(/[\\/]/).includes("..")) throw new HttpError(400, "bad path");
    const root = realpathSync(VAULTS());
    let f: string;
    try {
      f = realpathSync(join(root, rel));
    } catch {
      throw new HttpError(404, "Die Datei gibt es nicht mehr.");
    }
    if (!f.startsWith(root + sep) || !statSync(f).isFile()) throw new HttpError(400, "outside the vaults");
    const type = TYPES[extname(f).toLowerCase()] ?? "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": statSync(f).size,
      // Inline for the document viewer; `download=1` (its arrow) or an unknown type saves it.
      "Content-Disposition": `${type === "application/octet-stream" || req.query.has("download") ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(basename(f))}`,
      "X-Content-Type-Options": "nosniff",
      // A PDF's viewer does not run in a sandboxed document; everything else stays sandboxed.
      ...(type === "application/pdf" ? {} : { "Content-Security-Policy": "sandbox" }),
    });
    createReadStream(f).pipe(res);
  });
}

// Projekte inside a Bereich (Alex, 8 Dec): a project is a folder in the Bereich's vault folder with a context.md,
// ~/vaults/mosesgdev/projekte/<bereich>/<projekt>/context.md (context.md holds the project's notes). Jeff keeps no
// list of its own: the folders are the list. "+" in the Bereich makes the folder through the /ops write path.
//   GET  /api/projects?area=<id>         the Bereich's projects
//   POST /api/projects { area, name }    a new project folder with its context.md (one commit in /ops)
//   GET  /api/documents?area=&project=   files in the Bereich's (or the project's) folder that are not notes
//   GET  /api/vault/file?path=           one of those files, read-only
// A session's project lives on the session (data/sessions.json, `project`), a meeting's in data/meetings.json.
import { createReadStream, existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, extname, join, relative, sep } from "node:path";
import { config } from "../core/config.ts";
import { HttpError, need, route } from "../core/http.ts";
import { publish } from "../core/live.ts";
import { VAULTS, vaultOf } from "../context/index.ts";
import { addToOps, frontMatter } from "../ops/index.ts";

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
};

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
        out.push({ id: n, area, name: nameOf(n, text), path: join(dir, n), aliases: listOf(fm.aliases), people: listOf(fm.teilnehmer ?? fm.people), updated: latest(join(root, n)) });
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

async function create(area: string, name: string): Promise<Project> {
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
  const text = `---\ntitle: ${clean}\ncreated: ${day}\n---\n\n# ${clean}\n\nNotizen zum Projekt.\n`;
  await addToOps([{ rel: `${v.dir.slice("mosesgdev/".length)}/${folder}/context.md`, text }], `${basename(v.dir)}: Projekt ${clean} angelegt`, "Alex in Jeff (Projekt +)");
  cache.delete(area);
  publish({ t: "projects.changed", area });
  return projectsOf(area).find((p) => p.id === folder)!;
}

// ---- Dokumente: files in the folder that are not notes ----

export type Doc = { path: string; name: string; updated: number; size: number; project: string | null };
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
        out.push({ path: r, name: n, updated: st.mtimeMs, size: st.size, project: project ?? (inside.length > 1 && existsSync(join(VAULTS(), dir, inside[0], "context.md")) ? inside[0] : null) });
      }
    }
  };
  walk(base, 1);
  return out.sort((a, b) => b.updated - a.updated).slice(0, 200);
}

const TYPES: Record<string, string> = { ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8", ".csv": "text/csv; charset=utf-8", ".json": "application/json", ".html": "text/plain; charset=utf-8" };

export function projectRoutes() {
  route("GET", "/api/projects", (req) => {
    const area = req.query.get("area") ?? "";
    const v = vaultOf(area);
    return { projects: projectsOf(area), vault: v.dir, vaultWant: v.want };
  });
  route("POST", "/api/projects", async (req) => {
    const b = await req.body();
    return create(need(b.area, "area"), need(b.name, "name"));
  });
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
      "Content-Disposition": `${type === "application/octet-stream" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(basename(f))}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox",
    });
    createReadStream(f).pipe(res);
  });
}

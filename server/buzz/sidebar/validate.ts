// Buzz Desktop's check for a sidebar record before it signs one (src-tauri/src/identity.rs,
// validate_sidebar_payload and valid_compact_workspace_id; Block Buzz commit a3811ada2c63, Apache License 2.0,
// see NOTICE). Ported from Rust to TypeScript; the check of a legacy record's `meta` registers against its
// projection is left to sidebar-registers.ts (which parses `meta` strictly when it edits).
// Jeff runs it on every record it reads and on every record it would write: a shape this does not accept is
// one Jeff does not understand, and then it writes nothing.
const invalid = (why: string) => new Error(`ungültige Sidebar-Daten (${why})`);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const u16 = (s: string) => s.length; // JS string length counts UTF-16 units, like encode_utf16().count()
const text = (v: unknown, max: number) => typeof v === "string" && !!v.trim() && u16(v) <= max;
const HOMES = new Set(["pages", "starred", "solo", "channels", "forums", "dms"]);
const WORKSPACE_KEYS = new Set(["version", "sections", "assignments", "filings", "sectionOrder", "legacyTemplates", "removedSections", "unfiled", "packedUnfiled", "unifiedOnly", "legacyImportClosed"]);

function b64NoPad(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]*$/.test(s) || s.length % 4 === 1) return null;
  const buf = Buffer.from(s, "base64");
  return buf.toString("base64").replace(/=+$/, "") === s ? new Uint8Array(buf) : null;
}

export function validCompactWorkspaceId(row: string): boolean {
  if (row.startsWith("~~")) return u16(row.slice(2)) < 256;
  if (row.startsWith("~")) return row.length === 44 && b64NoPad(row.slice(1))?.length === 32;
  return row !== "__proto__" && !!row.trim() && u16(row) <= 256 && !/^[0-9a-f]{64}$/.test(row);
}

export function validateSidebarPayload(coordinateIn: string, data: unknown): void {
  if (!isObj(data) || data.version !== 1) throw invalid("version");
  const workspaceChoices = coordinateIn === "channel-workspace-sort" || coordinateIn === "channel-workspace-filter";
  const choiceLimit = workspaceChoices ? 205 : 104;
  const coordinate = coordinateIn === "channel-workspace-sort" ? "channel-sort" : coordinateIn === "channel-workspace-filter" ? "channel-filter" : coordinateIn;
  if (coordinate === "channel-sections" || coordinate === "channel-workspaces") {
    const workspaces = coordinate === "channel-workspaces";
    const sections = data.sections;
    if (!Array.isArray(sections)) throw invalid("sections");
    const [sectionLimit, assignmentLimit] = workspaces ? [200, 2000] : [100, 1000];
    if (sections.length > sectionLimit) throw invalid("sections");
    if (workspaces) {
      const unknown = Object.keys(data).filter((k) => !WORKSPACE_KEYS.has(k));
      if (unknown.length) throw invalid(`unbekannte Felder: ${unknown.join(", ")}`);
      const order = data.sectionOrder;
      if (!Array.isArray(order) || order.length > sectionLimit + 6) throw invalid("sectionOrder");
      const keys = new Set<string>();
      for (const k of order) {
        if (typeof k !== "string" || keys.has(k)) throw invalid("sectionOrder");
        keys.add(k);
        if (!HOMES.has(k) && !(k.startsWith("group:") && !!k.slice(6).trim() && u16(k.slice(6)) <= 256)) throw invalid("sectionOrder");
      }
      for (const key of ["removedSections", "unfiled"]) {
        if (data[key] === undefined) continue;
        const list = data[key];
        if (!Array.isArray(list)) throw invalid(key);
        const seen = new Set<string>();
        for (const id of list) {
          if (!text(id, 256) || id === "__proto__" || seen.has(id)) throw invalid(key);
          seen.add(id);
        }
      }
      if (data.legacyImportClosed !== undefined && (data.legacyImportClosed !== true || ["removedSections", "unfiled", "packedUnfiled", "unifiedOnly"].some((k) => k in data))) throw invalid("legacyImportClosed");
      if (data.packedUnfiled !== undefined) {
        if (!("filings" in data) || "unfiled" in data || !Array.isArray(data.packedUnfiled)) throw invalid("packedUnfiled");
        const seen = new Set<string>();
        for (const id of data.packedUnfiled) {
          if (typeof id !== "string" || !validCompactWorkspaceId(id) || seen.has(id)) throw invalid("packedUnfiled");
          seen.add(id);
        }
      }
      if (data.legacyTemplates !== undefined) {
        const t = data.legacyTemplates;
        if (!isObj(t) || Object.keys(t).length > sectionLimit) throw invalid("legacyTemplates");
        for (const [id, tpl] of Object.entries(t)) if (!id.trim() || u16(id) > 256 || typeof tpl !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(tpl)) throw invalid("legacyTemplates");
      }
    }
    const ids = new Set<string>();
    for (const s of sections) {
      if (!isObj(s) || !text(s.id, 256) || ids.has(s.id as string) || !text(s.name, 256) || typeof s.order !== "number" || !Number.isFinite(s.order) || (s.icon !== undefined && !text(s.icon, 128))) throw invalid("section");
      ids.add(s.id as string);
    }
    let count: number;
    if (workspaces && "filings" in data) {
      const filings = data.filings;
      if (!isObj(filings) || "assignments" in data) throw invalid("filings");
      const conv = new Set<string>();
      for (const [ws, rows] of Object.entries(filings)) {
        if (!Array.isArray(rows) || !rows.length || !ids.has(ws)) throw invalid("filings");
        for (const row of rows) {
          if (typeof row !== "string" || !validCompactWorkspaceId(row) || conv.has(row)) throw invalid("filings");
          conv.add(row);
          if (conv.size > assignmentLimit) throw invalid("filings");
        }
      }
      count = conv.size;
    } else {
      const a = data.assignments;
      if (!isObj(a) || Object.keys(a).length > assignmentLimit) throw invalid("assignments");
      for (const [id, s] of Object.entries(a)) if (!id.trim() || u16(id) > 256 || !text(s, 256)) throw invalid("assignments");
      count = Object.keys(a).length;
    }
    if (workspaces && data.unifiedOnly !== undefined) {
      const n = sections.length + count;
      const b = typeof data.unifiedOnly === "string" ? b64NoPad(data.unifiedOnly) : null;
      if (!b || b.length !== Math.ceil(n / 8) || (n % 8 !== 0 && b.length && b[b.length - 1] >> n % 8 !== 0)) throw invalid("unifiedOnly");
    }
  } else if (coordinate === "channel-stars" || coordinate === "channel-mutes") {
    const ch = data.channels;
    if (!isObj(ch) || Object.keys(ch).length > 500) throw invalid("channels");
    const field = coordinate === "channel-stars" ? "starred" : "muted";
    for (const [id, e] of Object.entries(ch)) if (!id.trim() || u16(id) > 256 || !isObj(e) || typeof e[field] !== "boolean" || typeof e.updatedAt !== "number" || !Number.isFinite(e.updatedAt) || e.updatedAt < 0) throw invalid("channels");
  } else if (coordinate === "channel-sort" || coordinate === "channel-filter") {
    const groups = data.groups;
    if (!isObj(groups)) throw invalid("groups");
    if (coordinate === "channel-filter")
      for (const f of ["activeWindowSeconds", "unreadsWindowSeconds"]) {
        if (data[f] === undefined) continue;
        const w = data[f];
        if (!isObj(w) || Object.keys(w).length > choiceLimit) throw invalid(f);
        for (const [g, v] of Object.entries(w)) if (!g.trim() || u16(g) > 264 || !Number.isSafeInteger(v) || (v as number) < 86400 || (v as number) > 31536000 || (v as number) % 86400 !== 0) throw invalid(f);
      }
    if (Object.keys(groups).length > choiceLimit) throw invalid("groups");
    for (const [g, m] of Object.entries(groups)) if (u16(g) > 264 || typeof m !== "string" || (coordinate === "channel-filter" && !["all", "unreads", "active"].includes(m))) throw invalid("groups");
    if (coordinate === "channel-sort" && data.pluginSort !== undefined) {
      const g = isObj(data.pluginSort) ? data.pluginSort.g : undefined;
      if (!isObj(g) || Object.keys(g).length > choiceLimit) throw invalid("pluginSort");
    }
  } else throw invalid(`Eintrag ${coordinateIn}`);
}

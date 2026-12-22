// Bereich settings set in the app (right-click a Bereich in the rail → "Einstellungen …"): display name,
// colour and logo. They live on this machine in data/areas.json and data/area-logos/, on top of the config
// file: the config says what a Bereich is (id, Buzz channel, repo, vault), these only change how it looks.
// The config's own label stays the key for the vault folder, so a renamed Bereich keeps its notes.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { config, dataPath, type Area } from "../core/config.ts";
import { HttpError, route } from "../core/http.ts";
import { publish } from "../core/live.ts";
import { JsonFile } from "../core/state.ts";
import { join } from "node:path";
import { isOpaqueSquare } from "./opaque.ts";

/** `focus`: a side project whose focus time Heute protects first every day (Dreierrunde, 21 Dec). */
type Look = { label?: string; color?: string; logo?: { ext: string; v: number }; focus?: boolean };
const store = new JsonFile<Record<string, Look>>("areas.json", {});

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml", gif: "image/gif" };
const EXT_OF: Record<string, string> = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [v, k]));
const MAX_LOGO = 2 * 1024 * 1024;
const logoFile = (id: string, ext: string) => dataPath("area-logos", `${id}.${ext}`);

const areaById = (id: string): Area => {
  const a = config().areas.find((x) => x.id === id);
  if (!a) throw new HttpError(404, "Diesen Bereich gibt es nicht.");
  return a;
};

// Whether a logo is an app icon (opaque and square), read from the file once per file version.
const fullCache = new Map<string, boolean>();
const PUBLIC = join(import.meta.dirname, "..", "..", "web", "public");
function logoFull(file: string | null, ext: string, key: string): boolean {
  if (!file) return false;
  const hit = fullCache.get(key);
  if (hit !== undefined) return hit;
  let full = false;
  try {
    if (existsSync(file)) full = isOpaqueSquare(readFileSync(file), ext);
  } catch {
    full = false;
  }
  fullCache.set(key, full);
  return full;
}
function configLogoFull(logo: string | undefined): boolean {
  const m = logo?.match(/^\/([\w./-]+)\.(png|jpe?g)$/i);
  if (!m || m[1].includes("..")) return false;
  const ext = m[2].toLowerCase() === "png" ? "png" : "jpg";
  return logoFull(join(PUBLIC, `${m[1]}.${m[2]}`), ext, `cfg:${logo}`);
}

/** The Bereiche as the app shows them: the config plus what was set in the app. */
export function areasForApp() {
  return config().areas.map(({ id, label, logo, buzz, t3, color }) => {
    const l = store.value[id] ?? {};
    return {
      id,
      label: l.label || label,
      configLabel: label,
      color: l.color ?? color ?? null,
      // An uploaded logo wins; else the config's (a path under web/public), else none: the colour block.
      logo: l.logo ? `/api/areas/${encodeURIComponent(id)}/logo?v=${l.logo.v}` : (logo ?? null),
      customLogo: !!l.logo,
      // An app icon (opaque, square): shown edge to edge with the tile's corners, not on the white plate.
      logoFull: l.logo ? logoFull(logoFile(id, l.logo.ext), l.logo.ext, `${id}:${l.logo.ext}:${l.logo.v}`) : configLogoFull(logo),
      focus: !!l.focus,
      buzz: buzz ?? null,
      repo: t3 ? t3.folder.replace(/\/$/, "").split("/").pop()! : null,
    };
  });
}

const changed = () => (store.flush(), publish({ t: "config.changed" }));

export function areaRoutes() {
  // Name, colour, focus (a side project Heute protects focus time for). null or "" resets a value to the config's.
  route("PATCH", "/api/areas/:id", async (req) => {
    const a = areaById(req.params.id);
    const b = (await req.body()) as { label?: string | null; color?: string | null; focus?: boolean | null };
    if (b.color && !/^#[0-9a-f]{6}$/i.test(b.color)) throw new HttpError(400, "Farbe als #rrggbb.");
    store.update((v) => {
      const l = (v[a.id] ??= {});
      if ("label" in b) {
        const s = typeof b.label === "string" ? b.label.trim().slice(0, 40) : "";
        if (s && s !== a.label) l.label = s;
        else delete l.label;
      }
      if ("color" in b) {
        if (b.color) l.color = b.color.toLowerCase();
        else delete l.color;
      }
      if ("focus" in b) {
        if (b.focus === true) l.focus = true;
        else delete l.focus;
      }
      if (!Object.keys(l).length) delete v[a.id];
    });
    changed();
    return areasForApp().find((x) => x.id === a.id);
  });

  // Logo upload as a data URL (PNG, JPEG, WebP, GIF or SVG, at most 2 MB).
  route("PUT", "/api/areas/:id/logo", async (req) => {
    const a = areaById(req.params.id);
    const { data } = (await req.body()) as { data?: string };
    const m = typeof data === "string" ? data.match(/^data:([\w/+.-]+);base64,(.+)$/s) : null;
    const ext = m ? EXT_OF[m[1]] : undefined;
    if (!m || !ext) throw new HttpError(400, "Das Logo muss ein PNG, JPEG, WebP, GIF oder SVG sein.");
    const buf = Buffer.from(m[2], "base64");
    if (!buf.length) throw new HttpError(400, "Die Datei ist leer.");
    if (buf.length > MAX_LOGO) throw new HttpError(413, "Das Logo darf höchstens 2 MB groß sein.");
    const old = store.value[a.id]?.logo;
    const file = logoFile(a.id, ext);
    writeFileSync(`${file}.tmp`, buf, { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
    if (old && old.ext !== ext) rmSync(logoFile(a.id, old.ext), { force: true });
    store.update((v) => ((v[a.id] ??= {}).logo = { ext, v: Date.now() }));
    changed();
    return areasForApp().find((x) => x.id === a.id);
  });

  route("DELETE", "/api/areas/:id/logo", (req) => {
    const a = areaById(req.params.id);
    const old = store.value[a.id]?.logo;
    if (old) rmSync(logoFile(a.id, old.ext), { force: true });
    store.update((v) => {
      if (!v[a.id]) return;
      delete v[a.id].logo;
      if (!Object.keys(v[a.id]).length) delete v[a.id];
      });
      changed();
      return areasForApp().find((x) => x.id === a.id);
  });

  route("GET", "/api/areas/:id/logo", (req, res) => {
    const l = store.value[req.params.id]?.logo;
    const file = l && logoFile(req.params.id, l.ext);
    if (!l || !file || !existsSync(file)) throw new HttpError(404, "Kein Logo.");
    res.writeHead(200, {
      "Content-Type": TYPES[l.ext],
      // The URL carries the version, so a new upload is a new URL.
      "Cache-Control": "private, max-age=31536000, immutable",
      // An SVG opened on its own must not run anything in the app's origin.
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(readFileSync(file));
  });
}

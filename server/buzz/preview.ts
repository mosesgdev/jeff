// Link preview cards for Buzz messages, read on the server (never in the page). Which links may be read
// follows Buzz Desktop's rules (bundled/link-previews/safety.ts `previewable`, Apache 2.0, see NOTICE):
// HTTPS on port 443 to a public-looking name, no credentials, no IP literal, no local suffix, checked
// again on every redirect. On top, Jeff resolves the name itself and refuses private, loopback,
// link-local and shared addresses, and connects to exactly the address it checked (no DNS rebinding).
// Limits: 5 s per request, 5 redirects, 512 KB of HTML, 400 KB for the picture; results kept 1 h,
// failures 5 min.
import { request } from "node:https";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const MAX_URL = 2048;
const LOCAL_SUFFIXES = ["localhost", "local", "lan", "home", "internal", "intranet", "corp", "arpa", "localdomain", "test", "invalid", "example", "onion", "svc", "consul", "ts.net"];
const TIMEOUT = 5000;
const MAX_HTML = 512 * 1024;
const MAX_IMAGE = 400 * 1024;

export type Preview = { url: string; domain: string; title: string; siteName?: string; image?: string };

/** Buzz's previewable(): may this link (or a hop it redirects to) be read at all. */
export function previewable(href: string): URL | null {
  if (href.length > MAX_URL) return null;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (url.port && url.port !== "443") return null;
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (!/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/.test(host)) return null;
  if (/^\d+$/.test(host.split(".").pop() ?? "") || /^0x/i.test(host)) return null;
  if (LOCAL_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`))) return null;
  return url;
}

/** Addresses a preview may connect to: public unicast only. */
export function publicAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 192 && b === 0) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    return true;
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x === "::" || x === "::1") return false;
    const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
    if (m) return publicAddress(m[1]);
    if (/^f[cd]/.test(x) || /^fe[89ab]/.test(x) || /^ff/.test(x) || x.startsWith("64:ff9b") || x.startsWith("2001:db8")) return false;
    return true;
  }
  return false;
}

type Got = { status: number; type: string; body: Buffer; location?: string };

/** One GET to a checked address; follows nothing itself. */
async function getOnce(url: URL, max: number, accept: string): Promise<Got> {
  const addrs = await lookup(url.hostname, { all: true });
  const addr = addrs.find((a) => publicAddress(a.address));
  if (!addr || addrs.some((a) => !publicAddress(a.address))) throw new Error("not a public address");
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: addr.address,
        family: addr.family,
        servername: url.hostname,
        port: 443,
        path: url.pathname + url.search,
        method: "GET",
        headers: { Host: url.host, Accept: accept, "User-Agent": "Mozilla/5.0 (compatible; JeffLinkPreview/1.0)", "Accept-Language": "de,en;q=0.8" },
        timeout: TIMEOUT,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > max) {
            chunks.push(c.subarray(0, Math.max(0, max - (size - c.length))));
            res.destroy();
            return;
          }
          chunks.push(c);
        });
        const done = () => resolve({ status: res.statusCode ?? 0, type: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks), location: res.headers.location });
        res.on("end", done);
        res.on("close", done);
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
}

async function get(href: string, max: number, accept: string): Promise<Got & { url: URL }> {
  let url = previewable(href);
  for (let hop = 0; url && hop <= 5; hop++) {
    const r = await getOnce(url, max, accept);
    if (r.status >= 300 && r.status < 400 && r.location) {
      url = previewable(new URL(r.location, url).href);
      continue;
    }
    return { ...r, url };
  }
  throw new Error("not previewable");
}

const decode = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** og:/twitter: meta and <title> from the head of a page. */
export function parseHead(html: string): { title?: string; siteName?: string; image?: string } {
  const head = html.slice(0, MAX_HTML);
  const meta = new Map<string, string>();
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const key = /\b(?:property|name)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    const val = /\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i.exec(tag);
    if (key && val && !meta.has(key)) meta.set(key, decode(val[1] ?? val[2] ?? ""));
  }
  const title = meta.get("og:title") || meta.get("twitter:title") || decode(/<title[^>]*>([^<]*)<\/title>/i.exec(head)?.[1] ?? "");
  return { title: title || undefined, siteName: meta.get("og:site_name") || undefined, image: meta.get("og:image") || meta.get("twitter:image") || undefined };
}

export const domainOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/\.+$/, "").replace(/^www\./, "");
  } catch {
    return url;
  }
};

const cache = new Map<string, { at: number; ok: boolean; v: Preview | null }>();
const inflight = new Map<string, Promise<Preview | null>>();

/** The card for a link, or null (not previewable, no title, failed). */
export function preview(href: string): Promise<Preview | null> {
  const hit = cache.get(href);
  if (hit && Date.now() - hit.at < (hit.ok ? 3600_000 : 300_000)) return Promise.resolve(hit.v);
  const run = inflight.get(href) ?? load(href).then(
    (v) => (cache.set(href, { at: Date.now(), ok: true, v }), v),
    () => (cache.set(href, { at: Date.now(), ok: false, v: null }), null),
  );
  inflight.set(href, run);
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return run.finally(() => inflight.delete(href));
}

async function load(href: string): Promise<Preview | null> {
  if (!previewable(href)) return null;
  const page = await get(href, MAX_HTML, "text/html,application/xhtml+xml");
  if (page.status !== 200 || !/html/i.test(page.type)) return null;
  const head = parseHead(page.body.toString("utf8"));
  const domain = domainOf(page.url.href);
  // A page whose only title is its own address adds nothing the link doesn't say.
  if (!head.title || head.title.toLowerCase() === domain.toLowerCase()) return null;
  let image: string | undefined;
  if (head.image) {
    try {
      const img = await get(new URL(head.image, page.url).href, MAX_IMAGE, "image/*");
      if (img.status === 200 && /^image\/(png|jpe?g|gif|webp|avif)/i.test(img.type) && img.body.length && img.body.length < MAX_IMAGE) image = `data:${img.type.split(";")[0]};base64,${img.body.toString("base64")}`;
    } catch {
      /* the card shows the globe */
    }
  }
  return { url: href, domain, title: head.title.slice(0, 200), siteName: head.siteName && head.siteName.toLowerCase() !== domain.toLowerCase() ? head.siteName.slice(0, 80) : undefined, image };
}

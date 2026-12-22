// Links in Buzz messages as Buzz Desktop shows them (Block Buzz commit a3811ada2c63, Apache 2.0, see NOTICE):
//  - a small one-colour mark before every link, by host (bundled/links/InlineLink.tsx `linkKind`, the
//    service host list ported verbatim): GitHub, Figma, Slack, Zoom, Teams … else the globe;
//  - a raw URL (label = address) over 45 characters shows its first 34, "…", its last 10. The hidden middle
//    stays in the text, so selecting and copying gives the full address; the full address is the tooltip;
//  - a page card under the bubble only for plain web links (bundled/link-previews/safety.ts `wantsCard`):
//    not a known service, not a file, at most 5 per message. Jeff's server reads the page (server/buzz/preview.ts).
import { useEffect, useState, type ClipboardEvent as RClipboardEvent, type ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { GlobeIcon } from "@hugeicons/core-free-icons";
import { ONEDRIVE, TABLER } from "./buzzLinkIcons.ts";
import { get } from "../../lib/api.ts";
import { BUZZ_MEDIA } from "../../lib/buzz.ts";

// Match actual host boundaries, never a service name found in a path or query (Buzz's serviceHosts).
const serviceHosts = {
  github: ["github.com"],
  figma: ["figma.com"],
  notion: ["notion.so", "notion.site"],
  slack: ["slack.com"],
  dropbox: ["dropbox.com", "dropboxusercontent.com", "db.tt"],
  onedrive: ["onedrive.live.com", "1drv.ms"],
  gitlab: ["gitlab.com"],
  youtube: ["youtube.com", "youtu.be"],
  loom: ["loom.com"],
  zoom: ["zoom.us", "zoom.com"],
  teams: ["teams.microsoft.com", "teams.live.com", "teams.cloud.microsoft"],
} as const;
type Kind = keyof typeof serviceHosts | "web" | "drive" | "document" | "spreadsheet" | "presentation";

export function linkKind(href: string): Kind | null {
  try {
    const url = new URL(href);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (/^[a-z0-9-]+-my\.sharepoint\.com$/.test(url.hostname)) return "onedrive";
    if (url.hostname === "drive.google.com") return "drive";
    if (url.hostname === "docs.google.com") {
      const product = url.pathname.split("/")[1];
      return product === "document" ? "document" : product === "spreadsheets" ? "spreadsheet" : product === "presentation" ? "presentation" : "drive";
    }
    for (const kind of Object.keys(serviceHosts) as (keyof typeof serviceHosts)[]) if (serviceHosts[kind].some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`))) return kind;
    return "web";
  } catch {
    return null;
  }
}

/** Buzz's link mark: the same Tabler outline (or its OneDrive mark), 1em, stroke 2, in the text colour. */
function LinkMark({ kind }: { kind: string }) {
  if (kind === "onedrive")
    return (
      <svg className="bz-lico" viewBox="0 0 256 256" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth={16} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <g transform="translate(128 128) scale(1.08) translate(-128 -128)">
          {ONEDRIVE.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
      </svg>
    );
  const paths = TABLER[kind] ?? TABLER.web;
  return (
    <svg className="bz-lico" viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** Buzz's LinkLabel: shorten only raw destinations over 45 characters to 34 + … + 10 (by code points). */
export function splitLabel(label: string): [string, string, string] | null {
  const ch = Array.from(label);
  if (ch.length <= 45) return null;
  return [ch.slice(0, 34).join(""), ch.slice(34, -10).join(""), ch.slice(-10).join("")];
}

export function BuzzLink({ href, children, label }: { href: string; children: ReactNode; label: string }) {
  const kind = linkKind(href);
  const raw = label === href || label === href.replace(/\/$/, "");
  const parts = raw ? splitLabel(label) : null;
  return (
    <a className="bz-a" href={href} target="_blank" rel="noreferrer" title={href} data-link-kind={kind ?? undefined}>
      {kind && <LinkMark kind={kind} />}
      {parts ? (
        <>
          {parts[0]}
          <span className="bz-lmid">{parts[1]}</span>
          <span className="bz-lell" aria-hidden="true">
            …
          </span>
          {parts[2]}
        </>
      ) : (
        children
      )}
    </a>
  );
}

/** Copy handler for a bubble: a selection that holds a cut link gets the full address in place of "…". */
export function copyWhole(e: RClipboardEvent) {
  const sel = getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const frag = sel.getRangeAt(0).cloneContents();
  if (!frag.querySelector(".bz-lmid, .bz-lell")) return;
  frag.querySelectorAll(".bz-lell").forEach((x) => x.remove());
  frag.querySelectorAll(".bz-lmid").forEach((x) => x.replaceWith(x.textContent ?? ""));
  for (const b of frag.querySelectorAll("p, li, br")) b.append("\n");
  e.clipboardData.setData("text/plain", (frag.textContent ?? "").replace(/\n+$/, ""));
  e.preventDefault();
}

// ---------------------------------------------------------------- page cards
const MAX_URL = 2048;
const LOCAL = ["localhost", "local", "lan", "home", "internal", "intranet", "corp", "arpa", "localdomain", "test", "invalid", "example", "onion", "svc", "consul", "ts.net"];
const FILES = new Set("jpg jpeg png gif webp avif heic svg bmp ico tif tiff mp4 mov webm m4v avi mkv mp3 m4a wav ogg flac aac pdf doc docx xls xlsx ppt pptx csv txt rtf key numbers pages zip gz tgz bz2 xz 7z rar tar dmg pkg exe msi apk ipa deb rpm iso json xml yaml yml wasm bin".split(" "));

/** Buzz's wantsCard(): a plain https web page (no service, no file, public-looking name on 443). */
export function wantsCard(href: string): boolean {
  if (href.length > MAX_URL || BUZZ_MEDIA.test(href) || linkKind(href) !== "web") return false;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (!/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/.test(host) || /^\d+$/.test(host.split(".").pop() ?? "") || /^0x/i.test(host)) return false;
  if (LOCAL.some((s) => host === s || host.endsWith(`.${s}`))) return false;
  const name = url.pathname.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return !(dot > 0 && FILES.has(name.slice(dot + 1).toLowerCase()));
}

/** The links of a message's text (markdown targets and bare URLs), in order, once each. */
export function linksOf(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\]\(<?(https?:\/\/[^\s)>]+)>?\)|(https?:\/\/[^\s<>()\]]+[^\s<>()\].,;:!?'"])/g)) {
    const u = m[1] ?? m[2];
    // "<url>" asks for no card (Buzz link-forms angleLinkEdit, the composer's ×).
    if (m[2] && text[m.index! - 1] === "<" && text[m.index! + m[0].length] === ">") continue;
    if (u && !out.includes(u)) out.push(u);
  }
  return out;
}

type Preview = { url: string; domain: string; title: string; siteName?: string; image?: string };
const cache = new Map<string, Promise<Preview | null>>();
const load = (u: string) => {
  let p = cache.get(u);
  if (!p) cache.set(u, (p = get<{ preview: Preview | null }>(`/api/buzz/preview?u=${encodeURIComponent(u)}`).then((r) => r.preview, () => null)));
  return p;
};

export function Card({ href }: { href: string }) {
  const [p, setP] = useState<Preview | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    load(href).then((v) => live && setP(v));
    return () => void (live = false);
  }, [href]);
  if (!p) return null;
  return (
    <a className="bz-card-l" href={href} target="_blank" rel="noreferrer" title={href}>
      <span className="bz-card-t">{p.image ? <img src={p.image} alt="" /> : <HugeiconsIcon icon={GlobeIcon} size={20} strokeWidth={1.6} color="currentColor" aria-hidden="true" />}</span>
      <span className="bz-card-x">
        <span className="bz-card-h">{p.title}</span>
        <span className="bz-card-s">
          {p.siteName && <>{p.siteName} · </>}
          {p.domain}
        </span>
      </span>
    </a>
  );
}

/** Page cards for a message: Buzz shows at most 5. */
/** The row under the bubble (Buzz PreviewRail): files and voice notes first, then the page cards. */
export function LinkCards({ text, files }: { text: string; files?: ReactNode }) {
  const links = linksOf(text).filter(wantsCard).slice(0, 5);
  if (!links.length && !files) return null;
  return (
    <div className="bz-cards-l">
      {files}
      {links.map((u) => (
        <Card key={u} href={u} />
      ))}
    </div>
  );
}

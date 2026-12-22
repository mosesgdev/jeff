// Markdown for Buzz messages, with the files people attach. Buzz Desktop writes an attachment as
// `![name](<relay media URL>)` (pictures and videos) or `[name](<relay media URL>)` (other files).
// The relay refuses anonymous reads, so every relay file goes through Jeff's server (buzzMediaSrc).
// What it shows, by file type (the URL's extension, else the name's):
//   picture (png, jpeg, gif, webp, avif) → inline, click opens the lightbox (ZoomImg, as in sessions)
//   video (mp4, mov, webm, m4v)          → a player
//   audio (mp3, m4a, ogg, wav, opus)     → a player
//   anything else (pdf, html, zip …)     → a file card; pdf opens, the rest downloads (never rendered)
import { createContext, memo, useContext, type ReactNode } from "react";
import type { Components } from "streamdown/core";
import { Markdown, withPlain } from "../../lib/sd.ts";
import { BUZZ_MEDIA, buzzMediaSrc, type BuzzPerson } from "../../lib/buzz.ts";
import { BuzzLink } from "./BuzzLinks.tsx";
import { BuzzFace } from "./BuzzFace.tsx";
import { ZoomImg } from "../views/chat/Rich.tsx";
import { Icon, cx } from "../ui.tsx";

type Kind = "image" | "video" | "audio" | "file";
const extOf = (s: string) => /\.([a-z0-9]{1,8})$/i.exec(s.split(/[?#]/)[0])?.[1]?.toLowerCase() ?? "";
export function kindOf(url: string, name: string): Kind {
  const e = extOf(url) || extOf(name);
  if (/^(png|jpe?g|gif|webp|avif)$/.test(e)) return "image";
  if (/^(mp4|m4v|mov|webm)$/.test(e)) return "video";
  if (/^(mp3|m4a|ogg|wav|opus)$/.test(e)) return "audio";
  return "file";
}

const text = (n: ReactNode): string =>
  n == null || typeof n === "boolean" ? "" : typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(text).join("") : typeof n === "object" && "props" in n ? text((n.props as { children?: ReactNode }).children) : "";

/** A short file name for the card: the attachment's own name, else the URL's last segment, shortened. */
export function nameOf(url: string, label: string) {
  if (label && label !== url && !/^https?:\/\//.test(label)) return label;
  const last = url.split("/").pop() ?? url;
  return /^[0-9a-f]{64}\./i.test(last) ? `Datei.${extOf(last)}` : last;
}

function FileCard({ url, name }: { url: string; name: string }) {
  const ext = extOf(url) || extOf(name);
  const opens = ext === "pdf";
  return (
    <a className="rd-rc mo-file" href={buzzMediaSrc(url, { name, download: !opens })} target={opens ? "_blank" : undefined} rel="noreferrer" download={opens ? undefined : name} title={name}>
      <Icon name="doc" />
      <span className="rd-col rd-sp">
        <span className="rd-tr mo-fname">{name}</span>
        <span className="rd-i3 mo-fmeta">{ext ? ext.toUpperCase() : "Datei"}</span>
      </span>
      <Icon name={opens ? "ext" : "download"} size={14} />
    </a>
  );
}

export function BuzzMedia({ url, label }: { url: string; label: string }) {
  const name = nameOf(url, label);
  const kind = kindOf(url, name);
  const src = buzzMediaSrc(url, { name });
  if (kind === "image") return <ZoomImg className="mo-mimg" src={src} alt={name} />;
  if (kind === "video") return <video className="mo-mvid" src={src} controls playsInline preload="metadata" aria-label={name} />;
  if (kind === "audio") return <audio className="mo-maud" src={src} controls preload="metadata" aria-label={name} />;
  return <FileCard url={url} name={name} />;
}

// Mentions (Buzz features/messages/ReferenceText.tsx): a chip with the person's face and name, never the "@".
// Only people named in the message's p tags become chips, and only where the text says "@" + their name:
// names are resolved from the tags, never guessed from the text. A mention of Alex is highlighted.
const MENTION = "https://mention.invalid/";
const NO_KEYS: readonly string[] = [];
const Who = createContext<{ people: Record<string, BuzzPerson>; me: string | null }>({ people: {}, me: null });
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "@Name" → a mention link for each p-tagged person whose name the text spells out. Code spans stay as they are. */
export function markMentions(t: string, mentions: readonly string[], people: Record<string, BuzzPerson>, quiet: readonly string[] = []): string {
  const named = [...new Set(mentions)].map((pk) => ({ pk, name: people[pk]?.name?.trim() })).filter((x): x is { pk: string; name: string } => !!x.name).sort((a, b) => b.name.length - a.name.length);
  if (!named.length) return t;
  return t
    .split(/(```[\s\S]*?```|`[^`\n]*`)/)
    .map((part, i) => (i % 2 ? part : named.reduce((acc, { pk, name }) => acc.replace(new RegExp(`(^|[^\\p{L}\\p{N}_\\]\\[])@${esc(name)}(?![\\p{L}\\p{N}_])`, "gu"), (_, pre) => `${pre}[${name.replace(/[\[\]]/g, "")}](${MENTION}${pk}${quiet.includes(pk) ? "?quiet" : ""})`), part)))
    .join("");
}

/** A mention chip; `quiet`: named without being notified (Buzz "@.", dashed). */
function Mention({ pk, quiet, children }: { pk: string; quiet?: boolean; children: ReactNode }) {
  const { people, me } = useContext(Who);
  const p = people[pk];
  return (
    <span className={cx("bz-at", pk === me && !quiet && "me", p?.bot && "bot", quiet && "quiet")} data-tip={quiet ? `${p?.name ?? ""} · nicht benachrichtigt` : p?.name}>
      <BuzzFace name={p?.name ?? text(children)} picture={p?.picture} bot={p?.bot} size={20} />
      {p?.name ?? children}
    </span>
  );
}

// Channel links (Buzz ChannelCompletion: "[#name](buzz://channel/<id>)"): a "#name" chip that opens the channel.
// The buzz: scheme is swapped for a stand-in before Markdown (which keeps only web links) and read back here.
const CHANNEL = "https://channel.invalid/";
/** Which channel an id names and how to open it; Buzz.tsx provides it for the communities Alex reads. */
export const BuzzChannels = createContext<{ name: (id: string) => string | undefined; open: (id: string) => void; /** "#name" or a DM's names, for message links */ place?: (id: string) => string | undefined; /** a Buzz message link: the message in its channel, its thread over it */ message?: (ch: string, id: string, root: string | null) => void } | null>(null);

/** Buzz's link to one message (message-copy.ts, buzz-links.ts): https://<relay>/open/message?channel=…&id=…[&thread=…]. */
export function messageLink(href: string): { ch: string; id: string; root: string | null } | null {
  try {
    const u = new URL(href);
    if (u.protocol !== "https:" || u.pathname !== "/open/message") return null;
    const ch = u.searchParams.get("channel"), id = u.searchParams.get("id"), root = u.searchParams.get("thread");
    return ch && id && /^[0-9a-f]{64}$/.test(id) && (!root || /^[0-9a-f]{64}$/.test(root)) ? { ch, id, root: root || null } : null;
  } catch {
    return null;
  }
}

/** A message link in Jeff: a chip with the channel's name that opens the message here (Buzz use-message-opening.ts);
 *  a channel Jeff does not see stays the plain link. */
function MessageRef({ to, href, children }: { to: { ch: string; id: string; root: string | null }; href: string; children: ReactNode }) {
  const chans = useContext(BuzzChannels);
  const name = chans?.place?.(to.ch);
  if (!name || !chans?.message)
    return (
      <BuzzLink href={href} label={text(children)}>
        {children}
      </BuzzLink>
    );
  const label = `${name} · ${to.root && to.root !== to.id ? "Antwort im Thread" : "Nachricht"}`;
  return (
    <button type="button" className="bz-chref msg" onClick={() => chans.message!(to.ch, to.id, to.root)} data-tip="Nachricht öffnen">
      <Icon name="talk" size={12} />
      {label}
    </button>
  );
}

// Community emoji (NIP-30): ":code:" whose picture the message or the community knows, drawn as the picture.
const EMOJI = "https://emoji.invalid/";
const Glyphs = createContext<Record<string, string>>({});
export function markEmoji(t: string, glyphs: Record<string, string>): string {
  if (!Object.keys(glyphs).length || !t.includes(":")) return t;
  return t
    .split(/(```[\s\S]*?```|`[^`\n]*`)/)
    .map((part, i) => (i % 2 ? part : part.replace(/(^|[^\w:\/])(:([a-z0-9_-]{1,64}):)(?![\w:])/gi, (all, pre, tok, code) => (glyphs[code.toLowerCase()] ? `${pre}[${tok}](${EMOJI}${code.toLowerCase()})` : all))))
    .join("");
}
function CustomEmojiImg({ code }: { code: string }) {
  const url = useContext(Glyphs)[code];
  return url ? <img className="bz-cemo" src={buzzMediaSrc(url)} alt={`:${code}:`} title={`:${code}:`} draggable={false} /> : <>{`:${code}:`}</>;
}
export const markChannels = (t: string) => t.replace(/\]\(buzz:\/\/channel\/([^)\s]+)\)/g, (_, id) => `](${CHANNEL}${id})`);

function ChannelRef({ id, children }: { id: string; children: ReactNode }) {
  const chans = useContext(BuzzChannels);
  const name = chans?.name(id);
  const label = name ? `#${name}` : text(children);
  return name ? (
    <button type="button" className="bz-chref" onClick={() => chans!.open(id)} data-tip={`${label} öffnen`}>
      {label}
    </button>
  ) : (
    <span className="bz-chref off" data-tip="Kanal nicht sichtbar">
      {label}
    </span>
  );
}

const MD: Components = withPlain({
  img: ({ src, alt }) => (typeof src === "string" ? <BuzzMedia url={src} label={alt ?? ""} /> : null),
  a: ({ href, children }) => {
    if (href?.startsWith(MENTION)) return <Mention pk={href.slice(MENTION.length).replace(/\?quiet$/, "")} quiet={href.endsWith("?quiet")}>{children}</Mention>;
    if (href?.startsWith(EMOJI)) return <CustomEmojiImg code={href.slice(EMOJI.length)} />;
    const to = href ? messageLink(href) : null;
    if (to && href) return <MessageRef to={to} href={href}>{children}</MessageRef>;
    if (href?.startsWith(CHANNEL)) return <ChannelRef id={decodeURIComponent(href.slice(CHANNEL.length))}>{children}</ChannelRef>;
    if (href && BUZZ_MEDIA.test(href)) return <BuzzMedia url={href} label={text(children)} />;
    if (!href) return <>{children}</>;
    return (
      <BuzzLink href={href} label={text(children)}>
        {children}
      </BuzzLink>
    );
  },
});

export const BuzzMd = memo(function BuzzMd({ text: t, mentions = [], quiet = NO_KEYS, people = {}, me = null, glyphs = NO_GLYPHS }: { text: string; mentions?: readonly string[]; /** named without notifying (["mention", pk]) */ quiet?: readonly string[]; people?: Record<string, BuzzPerson>; me?: string | null; glyphs?: Record<string, string> }) {
  return (
    <Who.Provider value={{ people, me }}>
      <Glyphs.Provider value={glyphs}>
        <Markdown text={markEmoji(markChannels(markMentions(t, [...mentions, ...quiet], people, quiet)), glyphs)} components={MD} />
      </Glyphs.Provider>
    </Who.Provider>
  );
});
const NO_GLYPHS: Record<string, string> = {};

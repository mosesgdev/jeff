// Markdown for Buzz messages, with the files people attach. Buzz Desktop writes an attachment as
// `![name](<relay media URL>)` (pictures and videos) or `[name](<relay media URL>)` (other files).
// The relay refuses anonymous reads, so every relay file goes through Jeff's server (buzzMediaSrc).
// What it shows, by file type (the URL's extension, else the name's):
//   picture (png, jpeg, gif, webp, avif) → inline, click opens the lightbox (ZoomImg, as in sessions)
//   video (mp4, mov, webm, m4v)          → a player
//   audio (mp3, m4a, ogg, wav, opus)     → a player
//   anything else (pdf, html, zip …)     → a file card; pdf opens, the rest downloads (never rendered)
import { memo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { BUZZ_MEDIA, buzzMediaSrc } from "../../lib/buzz.ts";
import { ZoomImg } from "../views/chat/Rich.tsx";
import { Icon } from "../ui.tsx";

type Kind = "image" | "video" | "audio" | "file";
const extOf = (s: string) => /\.([a-z0-9]{1,8})$/i.exec(s.split(/[?#]/)[0])?.[1]?.toLowerCase() ?? "";
function kindOf(url: string, name: string): Kind {
  const e = extOf(url) || extOf(name);
  if (/^(png|jpe?g|gif|webp|avif)$/.test(e)) return "image";
  if (/^(mp4|m4v|mov|webm)$/.test(e)) return "video";
  if (/^(mp3|m4a|ogg|wav|opus)$/.test(e)) return "audio";
  return "file";
}

const text = (n: ReactNode): string =>
  n == null || typeof n === "boolean" ? "" : typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(text).join("") : typeof n === "object" && "props" in n ? text((n.props as { children?: ReactNode }).children) : "";

/** A short file name for the card: the attachment's own name, else the URL's last segment, shortened. */
function nameOf(url: string, label: string) {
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

const MD: Components = {
  img: ({ src, alt }) => (typeof src === "string" ? <BuzzMedia url={src} label={alt ?? ""} /> : null),
  a: ({ href, children }) => {
    if (href && BUZZ_MEDIA.test(href)) return <BuzzMedia url={href} label={text(children)} />;
    return (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  },
};
const PLUGINS = [remarkGfm];

export const BuzzMd = memo(function BuzzMd({ text: t }: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={PLUGINS} components={MD}>
      {t}
    </ReactMarkdown>
  );
});

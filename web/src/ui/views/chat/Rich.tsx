// Jeff's answers: Markdown plus a few line directives the app note asks for (server/hermes/note.ts):
//   ::view{name="buzz" channel="…" thread="…" from="…" text="…"}   a Buzz message or thread
//   ::view{name="mail" from="…" text="…"}                            a mail
//   ::browser{url="https://…" title="…"}                             a web page
//   ::artifact{url="https://claude.ai/artifact/…" title="…"}         a Claude artifact: a card (Artifact.tsx)
//   MEDIA:/abs/path                                                  a file Hermes made (Hermes' convention)
// Directives become rows under the text, like sources; MEDIA files and artifacts show where they stand.
// A line that is only a claude.ai artifact link is a card too (lib/answer.ts).
import { createContext, memo, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { mediaUrl } from "../../../lib/hermes.ts";
import { sessionRefs } from "../../../lib/preview.ts";
import { Icon, Logo } from "../../ui.tsx";
import { shownUrl, splitAnswer, type Block } from "../../../lib/answer.ts";
import { ArtifactCard } from "./Artifact.tsx";

/** Where a row leads; the page around the chat decides how to get there. */
export type Jump = { to: "buzz"; channel: string; thread?: string } | { to: "session"; id: string } | { to: "mail"; from?: string; text?: string } | { to: "url"; url: string; title?: string } | { to: "browser" };
export const JumpContext = createContext<((j: Jump) => void) | null>(null);

/** How a Markdown image's src is fetched: a T3 session's local paths (/Users/…) come from its machine. */
export const MediaSrcContext = createContext<((src: string) => string) | null>(null);

type Attrs = Record<string, string>;
// The parsing lives in lib/answer.ts (plain TS, tested with node --test).
export { answerText, parseAttrs, splitAnswer } from "../../../lib/answer.ts";

/* ---------- small parts ---------- */

export function CopyButton({ text, label = "Kopieren", tip }: { text: () => string; label?: string; tip?: string }) {
  const [done, setDone] = useState(false);
  const t = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(t.current), []);
  return (
    <button
      type="button"
      className={"rd-cpy" + (done ? " done" : "")}
      data-tip={tip}
      onClick={(e) => {
        e.stopPropagation();
        navigator.clipboard
          .writeText(text())
          .then(() => {
            setDone(true);
            window.clearTimeout(t.current);
            t.current = window.setTimeout(() => setDone(false), 1400);
          })
          .catch(() => {});
      }}
    >
      <Icon name={done ? "check" : "files"} size={13} />
      <span>{done ? "Kopiert" : label}</span>
    </button>
  );
}

/** A picture that opens large on click; Esc or a click outside closes it. */
export function ZoomImg({ src, alt = "", className, onError }: { src: string; alt?: string; className?: string; onError?: () => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setOpen(false));
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [open]);
  return (
    <>
      <img className={"rd-zimg " + (className ?? "")} src={src} alt={alt} loading="lazy" onError={onError} onClick={() => setOpen(true)} />
      {open &&
        createPortal(
          <div className="rd rd-lbox" onClick={() => setOpen(false)}>
            <img src={src} alt={alt} onClick={(e) => e.stopPropagation()} />
          </div>,
          document.body,
        )}
    </>
  );
}

const nodeText = (n: ReactNode): string =>
  n == null || typeof n === "boolean" ? "" : typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(nodeText).join("") : typeof n === "object" && "props" in n ? nodeText((n.props as { children?: ReactNode }).children) : "";

/** Where a draft card's "Übernehmen" puts the text (Fokus: the item's draft). Without it, only Kopieren. */
export const DraftContext = createContext<((text: string) => void) | null>(null);
const PROSE = new Set(["", "text", "txt", "plain", "plaintext", "markdown", "md"]);

/** A block without a programming language is text for people (a draft, a reply): wrapped, in the body
 *  font, never scrolling sideways. */
function DraftBlock({ text }: { text: string }) {
  const use = useContext(DraftContext);
  return (
    <div className="rd-draftc">
      <div className="rd-draftc-t">{text}</div>
      <div className="rd-draftc-f">
        <CopyButton text={() => text} tip="Text kopieren" />
        {use && (
          <button type="button" className="rd-cpy" onClick={() => use(text)} data-tip="Als Entwurf links übernehmen">
            <Icon name="check" size={13} />
            <span>Übernehmen</span>
          </button>
        )}
      </div>
    </div>
  );
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const child = Array.isArray(children) ? children[0] : children;
  const cls = (child && typeof child === "object" && "props" in child ? (child.props as { className?: string }).className : "") ?? "";
  const lang = /language-([\w+#.-]+)/.exec(cls)?.[1] ?? "";
  if (PROSE.has(lang.toLowerCase())) return <DraftBlock text={nodeText(children).replace(/\n$/, "")} />;
  return (
    <div className="rd-code">
      <div className="rd-code-h">
        <span>{lang || "Text"}</span>
        <CopyButton text={() => nodeText(children).replace(/\n$/, "")} tip="Code kopieren" />
      </div>
      <pre>{children}</pre>
    </div>
  );
}

/** A reference to another session: a chip with its title that opens it. */
function SessionChip({ id, children }: { id: string; children: ReactNode }) {
  const jump = useContext(JumpContext);
  return (
    <button type="button" className="rd-seschip" onClick={() => jump?.({ to: "session", id })} disabled={!jump} title="Session öffnen">
      {children}
    </button>
  );
}

const MD: Components = {
  a: ({ href, children }) =>
    href?.startsWith("#ses:") ? (
      <SessionChip id={decodeURIComponent(href.slice(5))}>{children}</SessionChip>
    ) : (
      <a href={href} target="_blank" rel="noreferrer">
        {/* An artifact link written out shows without its share token. */}
        {href && nodeText(children) === href ? shownUrl(href) : children}
      </a>
    ),
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  img: ({ src, alt }) => (typeof src === "string" ? <MdMedia src={src} alt={alt ?? ""} /> : null),
};

const VIDEO = /\.(mp4|mov|webm)$/i;
/** An image or video in Markdown; a path on another machine goes through MediaSrcContext. */
function MdMedia({ src, alt }: { src: string; alt: string }) {
  const resolve = useContext(MediaSrcContext);
  const [bad, setBad] = useState(false);
  const url = src.startsWith("/") && resolve ? resolve(src) : src;
  if (bad)
    return (
      <span className="rd-mbad" title={src}>
        <Icon name="doc" size={13} />
        {alt || src.split("/").pop()} · nicht erreichbar
      </span>
    );
  if (VIDEO.test(src)) return <video className="rd-zimg rd-mimg rd-mvid" src={url} controls preload="metadata" onError={() => setBad(true)} />;
  return <ZoomImg className="rd-mimg" src={url} alt={alt} onError={() => setBad(true)} />;
}
const PLUGINS = [remarkGfm];

export const Md = memo(function Md({ text }: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={PLUGINS} components={MD}>
      {text}
    </ReactMarkdown>
  );
});

const IMG = /\.(png|jpe?g|gif|webp|svg)$/i;
function MediaFile({ path }: { path: string }) {
  const name = path.split("/").pop() ?? path;
  if (IMG.test(path)) return <ZoomImg className="rd-mimg" src={mediaUrl(path)} alt={name} />;
  return (
    <a className="rd-rc" href={mediaUrl(path, true)} title={path}>
      <Icon name="doc" />
      <span className="rd-col rd-sp">
        <span className="rd-tr" style={{ fontSize: 14 }}>
          {name}
        </span>
        <span className="rd-i3" style={{ fontSize: 12 }}>
          Datei von Jeff
        </span>
      </span>
      <Icon name="download" size={14} />
    </a>
  );
}

const host = (u: string) => {
  try {
    return new URL(u).host.replace(/^www\./, "");
  } catch {
    return u;
  }
};

/** A directive as a row: what it is (logo), one line of what it says, where it leads. */
function Row({ kind, a }: { kind: "view" | "browser"; a: Attrs }) {
  const jump = useContext(JumpContext);
  let logo: ReactNode = <Icon name="web" />;
  let head = "";
  let line = "";
  let to: Jump | null = null;
  if (kind === "browser") {
    head = a.title || host(a.url);
    line = host(a.url);
    to = { to: "url", url: a.url, title: a.title };
  } else if (a.name === "buzz") {
    logo = <Logo k="buzz" grey />;
    head = [a.channel && `#${a.channel.replace(/^#/, "")}`, a.from].filter(Boolean).join(" · ") || "Buzz";
    line = a.text ?? "";
    to = a.channel ? { to: "buzz", channel: a.channel.replace(/^#/, ""), thread: a.thread } : null;
  } else if (a.name === "mail") {
    logo = <Logo k="gmail" grey />;
    head = a.from || "Mail";
    line = a.text ?? "";
    to = { to: "mail", from: a.from, text: a.text };
  } else {
    head = a.name;
    line = a.text ?? "";
  }
  const body = (
    <>
      {logo}
      <span className="rd-col rd-sp">
        <span className="rd-tr" style={{ fontSize: 14 }}>
          {head}
        </span>
        {line && (
          <span className="rd-tr rd-i2" style={{ fontSize: 12.5 }}>
            {line}
          </span>
        )}
      </span>
      {to && <Icon name={kind === "browser" ? "ext" : "right"} size={14} />}
    </>
  );
  if (!to) return <div className="rd-rc">{body}</div>;
  return (
    <button type="button" className="rd-rc" onClick={() => (jump ? jump(to!) : to!.to === "url" && window.open(to!.url, "_blank", "noreferrer"))}>
      {body}
    </button>
  );
}

/** One answer: text and files in order, then the rows (sources) together at the end. */
export const Rich = memo(function Rich({ text: raw }: { text: string }) {
  const text = sessionRefs(raw, (title, id) => (id ? `[${title.replace(/[[\]]/g, "")}](#ses:${encodeURIComponent(id)})` : `„${title}“`));
  const blocks = splitAnswer(text);
  const rows = blocks.filter((b): b is Extract<Block, { k: "row" }> => b.k === "row");
  return (
    <div className="rd-jt md">
      {blocks.map((b, i) => (b.k === "md" ? <Md key={i} text={b.text} /> : b.k === "media" ? <MediaFile key={i} path={b.path} /> : b.k === "artifact" ? <ArtifactCard key={i} a={b.a} /> : null))}
      {rows.length > 0 && (
        <div className="rd-col rd-rows">
          {rows.map((r, i) => (
            <Row key={i} kind={r.kind} a={r.a} />
          ))}
        </div>
      )}
    </div>
  );
});

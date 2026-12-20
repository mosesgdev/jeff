// Jeff's answers: Markdown plus a few line directives the app note asks for (server/hermes/note.ts):
//   ::view{name="buzz" channel="…" thread="…" from="…" text="…"}   a Buzz message or thread
//   ::view{name="mail" from="…" text="…"}                            a mail
//   ::browser{url="https://…" title="…"}                             a web page
//   MEDIA:/abs/path                                                  a file Hermes made (Hermes' convention)
// Directives become rows under the text, like sources; MEDIA files show where they stand.
import { createContext, memo, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { mediaUrl } from "../../../lib/hermes.ts";
import { sessionRefs } from "../../../lib/preview.ts";
import { shellCommand } from "../../../lib/shellcmd.ts";
import { Icon, Logo } from "../../ui.tsx";

/** Where a row leads; the page around the chat decides how to get there. */
export type Jump = { to: "buzz"; channel: string; thread?: string } | { to: "session"; id: string } | { to: "mail"; from?: string; text?: string } | { to: "url"; url: string; title?: string } | { to: "browser" };
export const JumpContext = createContext<((j: Jump) => void) | null>(null);

/** How a local path (/Users/…) in an answer is fetched: a T3 session's from its machine, a Hermes session's
 *  through /api/media with the session (so files outside Hermes' cache it names are served too). */
export const MediaSrcContext = createContext<((src: string, download?: boolean) => string) | null>(null);

/** A file to read in the viewer (DocView.tsx): its path, the inline and the download URL. */
export type DocRef = { path: string; src: string; download: string };
/** Opens a file in the document viewer of the page around it (the pane beside a session, else over the page). */
export const DocContext = createContext<((d: DocRef) => void) | null>(null);

/** Play on shell blocks: runs a command in the session's terminal pane, visibly; `where` says on which machine
 *  and in which folder (GET /api/term/where). Without it (iPhone, Fokus, side questions) there is no Play. */
export type RunTarget = { run: (cmd: string) => void; where: () => Promise<{ machine: string; cwd: string | null }> };
export const RunContext = createContext<RunTarget | null>(null);

type Attrs = Record<string, string>;
/** key="value" pairs; a value may hold anything but a double quote. */
export function parseAttrs(s: string): Attrs {
  const out: Attrs = {};
  for (const m of s.matchAll(/([a-zA-Z_][\w-]*)\s*=\s*"([^"]*)"/g)) out[m[1].toLowerCase()] = m[2];
  return out;
}

const DIRECTIVE = /^\s*::(view|browser)\{(.*)\}\s*$/;
const MEDIA = /^\s*MEDIA:\s*(\/\S.*?)\s*$/;
type Block = { k: "md"; text: string } | { k: "media"; path: string } | { k: "row"; kind: "view" | "browser"; a: Attrs };

/** Splits an answer into Markdown, MEDIA files and directive rows. Code fences are left alone. */
export function splitAnswer(text: string): Block[] {
  const out: Block[] = [];
  let buf: string[] = [];
  let fence = false;
  const flush = () => (buf.join("").trim() && out.push({ k: "md", text: buf.join("\n") }), (buf = []));
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) fence = !fence;
    const d = !fence && line.match(DIRECTIVE);
    const m = !fence && !d && line.match(MEDIA);
    if (d) {
      const a = parseAttrs(d[2]);
      if (d[1] === "browser" ? /^https?:\/\//.test(a.url ?? "") : a.name) (flush(), out.push({ k: "row", kind: d[1] as "view" | "browser", a }));
      else buf.push(line);
    } else if (m) flush(), out.push({ k: "media", path: m[1] });
    else buf.push(line);
  }
  flush();
  return out;
}

/** Plain text of an answer, without directive lines (for copying). */
export const answerText = (text: string) =>
  splitAnswer(text)
    .map((b) => (b.k === "md" ? b.text : b.k === "media" ? b.path : ""))
    .filter(Boolean)
    .join("\n\n")
    .trim();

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

/** ▶ beside Kopieren: types the command into the session's terminal and runs it there. ✓ for a moment, and a
 *  second click in that moment does nothing (no double run). */
function PlayButton({ cmd, target }: { cmd: string; target: RunTarget }) {
  const [done, setDone] = useState(false);
  const [tip, setTip] = useState("Im Terminal der Session ausführen");
  const t = useRef<number>(undefined);
  useEffect(() => {
    let on = true;
    target.where().then((w) => on && setTip(`Ausführen auf ${w.machine}${w.cwd ? " · " + w.cwd : " · Arbeitsordner der Session"}`), () => {});
    return () => void ((on = false), window.clearTimeout(t.current));
  }, [target]);
  return (
    <button
      type="button"
      className={"rd-cpy" + (done ? " done" : "")}
      data-tip={tip}
      aria-label={tip}
      onClick={(e) => {
        e.stopPropagation();
        if (done) return;
        setDone(true);
        target.run(cmd);
        t.current = window.setTimeout(() => setDone(false), 1400);
      }}
    >
      <Icon name={done ? "check" : "play"} size={13} />
      <span>{done ? "Läuft" : "Ausführen"}</span>
    </button>
  );
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const target = useContext(RunContext);
  const child = Array.isArray(children) ? children[0] : children;
  const cls = (child && typeof child === "object" && "props" in child ? (child.props as { className?: string }).className : "") ?? "";
  const lang = /language-([\w+#.-]+)/.exec(cls)?.[1] ?? "";
  const text = nodeText(children).replace(/\n$/, "");
  const cmd = shellCommand(lang, text);
  if (PROSE.has(lang.toLowerCase()) && !cmd) return <DraftBlock text={text} />;
  return (
    <div className="rd-code">
      <div className="rd-code-h">
        <span>{lang || (cmd ? "Befehl" : "Text")}</span>
        <span className="rd-code-acts">
          {cmd && target && <PlayButton cmd={cmd} target={target} />}
          <CopyButton text={() => text} tip="Code kopieren" />
        </span>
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

export const MD: Components = {
  a: ({ href, children }) =>
    href?.startsWith("#ses:") ? (
      <SessionChip id={decodeURIComponent(href.slice(5))}>{children}</SessionChip>
    ) : (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    ),
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  img: ({ src, alt }) => (typeof src === "string" ? <MdMedia src={src} alt={alt ?? ""} /> : null),
};

const VIDEO = /\.(mp4|mov|webm)$/i;
/** A file the chat cannot load (moved, deleted, not allowed): its name, the path on hover. */
function Unreachable({ path, name }: { path: string; name: string }) {
  return (
    <span className="rd-mbad" title={path}>
      <Icon name="doc" size={13} />
      {name} · nicht erreichbar
    </span>
  );
}
/** An image or video in Markdown; a path on another machine goes through MediaSrcContext. */
function MdMedia({ src, alt }: { src: string; alt: string }) {
  const resolve = useContext(MediaSrcContext);
  const [bad, setBad] = useState(false);
  const url = src.startsWith("/") && resolve ? resolve(src) : src;
  if (bad) return <Unreachable path={src} name={alt || src.split("/").pop() || src} />;
  if (VIDEO.test(src)) return <video className="rd-zimg rd-mimg rd-mvid" src={url} controls preload="metadata" onError={() => setBad(true)} />;
  return <ZoomImg className="rd-mimg" src={url} alt={alt} onError={() => setBad(true)} />;
}
export const PLUGINS = [remarkGfm];

export const Md = memo(function Md({ text }: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={PLUGINS} components={MD}>
      {text}
    </ReactMarkdown>
  );
});

const IMG = /\.(png|jpe?g|gif|webp|svg)$/i;
/** A MEDIA file: a picture inline, a video as a player, anything else as a download row. One that does not
 *  load (gone, or a place the server does not serve) becomes the same "nicht erreichbar" line as in MdMedia. */
function MediaFile({ path }: { path: string }) {
  const resolve = useContext(MediaSrcContext);
  const openDoc = useContext(DocContext);
  const name = path.split("/").pop() ?? path;
  const url = (download = false) => (resolve ? resolve(path, download) : mediaUrl(path, download));
  const [bad, setBad] = useState(false);
  const plain = !IMG.test(path) && !VIDEO.test(path);
  // A download row cannot fail visibly by itself: ask for its first byte once.
  useEffect(() => {
    if (!plain) return;
    const c = new AbortController();
    fetch(url(), { headers: { Range: "bytes=0-0" }, signal: c.signal })
      .then((r) => (void r.body?.cancel(), !r.ok && setBad(true)))
      .catch(() => !c.signal.aborted && setBad(true));
    return () => c.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, plain, resolve]);
  if (bad) return <Unreachable path={path} name={name} />;
  if (IMG.test(path)) return <ZoomImg className="rd-mimg" src={url()} alt={name} onError={() => setBad(true)} />;
  if (VIDEO.test(path)) return <video className="rd-zimg rd-mimg rd-mvid" src={url()} controls preload="metadata" onError={() => setBad(true)} />;
  // The card reads the file in Jeff (the viewer); only the arrow downloads.
  const read = () => (openDoc ? openDoc({ path, src: url(), download: url(true) }) : window.open(url(), "_blank", "noreferrer"));
  return (
    <div className="rd-rc rd-mfile">
      <button type="button" className="rd-mfile-open" onClick={read} title={path}>
        <Icon name="doc" />
        <span className="rd-col rd-sp">
          <span className="rd-tr" style={{ fontSize: 14 }}>
            {name}
          </span>
          <span className="rd-i3" style={{ fontSize: 12 }}>
            Datei von Jeff
          </span>
        </span>
      </button>
      <a className="rd-ib rd-mfile-dl" href={url(true)} download={name} aria-label={`${name} herunterladen`} data-tip="Herunterladen">
        <Icon name="download" size={14} />
      </a>
    </div>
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
      {blocks.map((b, i) => (b.k === "md" ? <Md key={i} text={b.text} /> : b.k === "media" ? <MediaFile key={i} path={b.path} /> : null))}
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

// Jeff's answers: Markdown plus a few line directives the app note asks for (server/hermes/note.ts):
//   ::view{name="buzz" channel="…" thread="…" from="…" text="…"}   a Buzz message or thread
//   ::view{name="mail" from="…" text="…"}                            a mail
//   ::browser{url="https://…" title="…"}                             a web page
//   ::artifact{url="https://claude.ai/artifact/…" title="…"}         a Claude artifact (chat/Artifact.tsx)
//   ::preview{file="/abs/x.html"}                                    an HTML widget (chat/Widget.tsx)
//   MEDIA:/abs/path                                                  a file Hermes made (Hermes' convention)
// ::view and ::browser rows go under the text, like sources; MEDIA files, artifact cards, widgets and the quiet
// line of any other directive show where they stand (lib/answer.ts). No directive line is ever shown raw.
import { createContext, memo, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useIsCodeFenceIncomplete, type Components } from "streamdown/core";
import type { CodeHighlighterPlugin, HighlightResult } from "@streamdown/code";
import { CODE_LIGHT, CODE_DARK } from "../../../lib/codeTheme.ts";
import { Markdown, withPlain } from "../../../lib/sd.ts";
import { mediaUrl } from "../../../lib/hermes.ts";
import { dragProps, fileRefOf, hostOfSrc, linkRef, sessionRef, type DragRef } from "../../../lib/drag.ts";
import { sessionNow } from "../../../lib/sessions.ts";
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

import { answerText, holdPartial, parseAttrs, shownUrl, splitAnswer, type Attrs, type Block } from "../../../lib/answer.ts";
import { ArtifactCard } from "./Artifact.tsx";
import { Widget } from "./Widget.tsx";
export { answerText, parseAttrs, splitAnswer };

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

/** A picture that opens large on click; Esc or a click outside closes it. `drag`: the file it is, for dragging it
 *  into the message (without it the browser drags the picture itself, which attaches it). */
export function ZoomImg({ src, alt = "", className, drag, onError }: { src: string; alt?: string; className?: string; drag?: DragRef; onError?: () => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setOpen(false));
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [open]);
  return (
    <>
      <img className={"rd-zimg " + (className ?? "")} src={src} alt={alt} loading="lazy" onError={onError} onClick={() => setOpen(true)} {...(drag ? dragProps(drag) : {})} />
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

/* Syntax colours: Shiki through Streamdown's code plugin, loaded with the first code block (not in the main
   bundle), each language on first use. The themes are Jeff's tokens (lib/codeTheme.ts). */
let shiki: Promise<CodeHighlighterPlugin> | null = null;
const loadShiki = () => (shiki ??= import("@streamdown/code").then((m) => m.createCodePlugin({ themes: [CODE_LIGHT as never, CODE_DARK as never] })));

/** Coloured lines for a code block, or null until Shiki has them. While the block streams the last result
 *  stays up and the new tail shows plain beside it, so nothing flickers between token updates. */
function useHighlight(code: string, lang: string, partial: boolean) {
  const [hl, setHl] = useState<{ code: string; tokens: HighlightResult["tokens"] } | null>(null);
  useEffect(() => {
    if (!lang) return;
    let on = true;
    loadShiki()
      .then((p) => {
        if (!on || !p.supportsLanguage(lang as never)) return;
        const done = (r: HighlightResult) => on && setHl({ code, tokens: r.tokens });
        const r = p.highlight({ code, language: lang as never, themes: p.getThemes(), isIncomplete: partial }, done);
        if (r) done(r);
      })
      .catch(() => {});
    return () => void (on = false);
  }, [code, lang, partial]);
  return hl && code.startsWith(hl.code) ? hl : null;
}

function Highlighted({ code, lang, partial }: { code: string; lang: string; partial: boolean }) {
  const hl = useHighlight(code, lang, partial);
  if (!hl) return <code>{code}</code>;
  return (
    <code className="rd-code-hl">
      {hl.tokens.map((line, i) => (
        <span key={i}>
          {i > 0 && "\n"}
          {line.map((t, j) => (
            <span key={j} style={(t.htmlStyle as React.CSSProperties) ?? (t.color ? { color: t.color } : undefined)}>
              {t.content}
            </span>
          ))}
        </span>
      ))}
      {code.slice(hl.code.length)}
    </code>
  );
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const target = useContext(RunContext);
  const partial = useIsCodeFenceIncomplete();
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
          {cmd && target && !partial && <PlayButton cmd={cmd} target={target} />}
          <CopyButton text={() => text} tip="Code kopieren" />
        </span>
      </div>
      <pre>
        <Highlighted code={text} lang={lang.toLowerCase()} partial={partial} />
      </pre>
    </div>
  );
}

/** A reference to another session: a chip with its title that opens it. */
function SessionChip({ id, children }: { id: string; children: ReactNode }) {
  const jump = useContext(JumpContext);
  const s = sessionNow(id);
  return (
    <button type="button" className="rd-seschip" {...(s ? dragProps(sessionRef(s, s.title)) : {})} onClick={() => jump?.({ to: "session", id })} disabled={!jump} title="Session öffnen">
      {children}
    </button>
  );
}

export const MD: Components = withPlain({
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
});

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
  return <ZoomImg className="rd-mimg" src={url} alt={alt} drag={src.startsWith("/") && resolve ? fileRefOf(src, hostOfSrc(url), url) : undefined} onError={() => setBad(true)} />;
}
export const Md = memo(function Md({ text, streaming = false }: { text: string; streaming?: boolean }) {
  return <Markdown text={text} streaming={streaming} components={MD} />;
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
  const drag = fileRefOf(path, hostOfSrc(url()), url(), name);
  if (IMG.test(path)) return <ZoomImg drag={drag} className="rd-mimg" src={url()} alt={name} onError={() => setBad(true)} />;
  if (VIDEO.test(path)) return <video className="rd-zimg rd-mimg rd-mvid" src={url()} controls preload="metadata" onError={() => setBad(true)} />;
  // The card reads the file in Jeff (the viewer); only the arrow downloads.
  const read = () => (openDoc ? openDoc({ path, src: url(), download: url(true) }) : window.open(url(), "_blank", "noreferrer"));
  return (
    <div className="rd-rc rd-mfile">
      <button type="button" className="rd-mfile-open" {...dragProps(drag)} onClick={read} title={path}>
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
    line = host(shownUrl(a.url));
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
  const link = to.to === "url" ? linkRef(to.url, to.title || head) : null;
  return (
    <button type="button" className="rd-rc" {...(link ? dragProps(link) : {})} data-link={to.to === "url" ? "" : undefined} onClick={() => (jump ? jump(to!) : to!.to === "url" && window.open(to!.url, "_blank", "noreferrer"))}>
      {body}
    </button>
  );
}

/** One answer: text and files in order, then the rows (sources) together at the end. */
/** Streaming-Weichmaske (after Diri's stream soft mask): while an answer streams, the last ~80px of text before its
 *  end fade out, so new words come in soft instead of in chunks. Only the last line carries the mask; everything
 *  above and below it stays plain, and the mask is gone once the answer is complete. Measured after each render
 *  (layout is done by then: reading the end's position costs no extra layout), set as three CSS variables. */
/** The last non-blank text node, searched from the end (a long answer is not walked from its start every frame). */
function lastText(node: Node): Text | null {
  for (let c = node.lastChild; c; c = c.previousSibling) {
    if (c.nodeType === Node.TEXT_NODE && c.nodeValue?.trim()) return c as Text;
    if (c.nodeType === Node.ELEMENT_NODE) {
      const t = lastText(c);
      if (t) return t;
    }
  }
  return null;
}
function useSoftEnd(on: boolean) {
  const box = useRef<HTMLDivElement>(null);
  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(pause.current), []);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    clearTimeout(pause.current);
    if (!on) return void el.classList.remove("soft");
    // The text pauses (a tool runs, the model thinks): the last words do not stay half see-through.
    pause.current = setTimeout(() => el.classList.remove("soft"), 400);
    // The last character of text: inside code or a table the mask would cut a cell, so there it stays off.
    const last = lastText(el);
    const end = last?.nodeValue?.trimEnd().length ?? 0;
    if (!last || !end || last.parentElement?.closest("pre, table")) return void el.classList.remove("soft");
    const r = document.createRange();
    r.setStart(last, end - 1);
    r.setEnd(last, end);
    const c = r.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    if (!c.height) return void el.classList.remove("soft");
    el.style.setProperty("--sx", `${Math.round(c.right - b.left)}px`);
    el.style.setProperty("--sy", `${Math.round(c.top - b.top)}px`);
    el.style.setProperty("--sh", `${Math.ceil(c.height)}px`);
    el.classList.add("soft");
  });
  return box;
}

export const Rich = memo(function Rich({ text: raw, streaming = false }: { text: string; streaming?: boolean }) {
  const text = sessionRefs(raw, (title, id) => (id ? `[${title.replace(/[[\]]/g, "")}](#ses:${encodeURIComponent(id)})` : `„${title}“`));
  const blocks = splitAnswer(streaming ? holdPartial(text) : text);
  const rows = blocks.filter((b): b is Extract<Block, { k: "row" }> => b.k === "row");
  const box = useSoftEnd(streaming);
  return (
    <div className="rd-jt md" ref={box}>
      {blocks.map((b, i) =>
        b.k === "md" ? (
          <Md key={i} text={b.text} streaming={streaming && i === blocks.length - 1} />
        ) : b.k === "media" ? (
          <MediaFile key={i} path={b.path} />
        ) : b.k === "artifact" ? (
          <ArtifactCard key={i} a={b.a} />
        ) : b.k === "preview" ? (
          <Widget key={b.file + i} file={b.file} ok={b.ok} streaming={streaming} />
        ) : b.k === "note" ? (
          <p key={i} className="rd-dnote">
            {b.text}
          </p>
        ) : null,
      )}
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

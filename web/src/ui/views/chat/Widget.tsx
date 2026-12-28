// `::preview{file="/abs/x.html"}`: an HTML widget living in the chat where the line stands (lib/widget.ts has the
// contract and its reasons). The file comes through the session's own file route (MediaSrcContext: /api/media with
// the session, which serves it only when an answer of this session names exactly this path; a T3 session's from its
// machine), as text, into an iframe with sandbox="allow-scripts" and srcdoc: an opaque origin that reaches nothing
// of Jeff's. Width follows the chat column (at most 960px), height follows the content live (up to 1200px).
// When a turn of the session ends the file is read again, so a widget Hermes rewrote shows its new state.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ackMessage, checkSend, frameDoc, newToken, sizeOf, themeMessage, THEME_TOKENS, WIDGET_MAX_BYTES, WIDGET_START_H, type SendAck, type ThemeBridge } from "../../../lib/widget.ts";
import { onLive } from "../../../lib/live.ts";
import { Icon } from "../../ui.tsx";
import { MediaSrcContext } from "./Rich.tsx";

/** Sends a widget's text as a turn in the session shown (Session.tsx). Without it (Eingang, Fokus) a widget shows
 *  but its buttons send nothing (the widget hears "undelivered"). */
export const WidgetSendContext = createContext<((text: string) => Promise<unknown>) | null>(null);
/** Changes when a turn of the session ends: widgets read their file again. */
export const ChatEpochContext = createContext<string | number>(0);

/** Jeff's tokens as the widget's five names, the app font and the scheme, read where the widget sits. */
function bridgeAt(el: Element | null): ThemeBridge {
  const cs = el ? getComputedStyle(el) : null;
  const vars: Record<string, string> = {};
  for (const [name, token] of Object.entries(THEME_TOKENS)) {
    const v = cs?.getPropertyValue(token).trim();
    if (v) vars[name] = v;
  }
  return { vars, font: cs?.getPropertyValue("--f-ui").trim() || cs?.fontFamily || "", scheme: el?.closest(".rd.dark") ? "dark" : "light" };
}

/** Calls `on` whenever Jeff's theme may have changed (the .rd root's class, the system scheme). */
function useThemeChange(el: React.RefObject<Element | null>, on: () => void) {
  const cb = useRef(on);
  cb.current = on;
  useEffect(() => {
    const fire = () => cb.current();
    const mo = new MutationObserver(fire);
    for (let n = el.current?.closest(".rd") ?? null; n; n = n.parentElement?.closest(".rd") ?? null) mo.observe(n, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    const mq = matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", fire);
    return () => (mo.disconnect(), mq.removeEventListener("change", fire));
  }, [el]);
}

/** The last height of each widget file: opened again (another session and back) it starts there, nothing below moves. */
const heights = new Map<string, number>();

/** The frame itself: the document, live size, theme swaps and the send gate. Exported for the browser test. */
export function WidgetFrame({ html, title, file, onSend }: { html: string; title: string; file?: string; onSend: ((text: string) => Promise<unknown>) | null }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const token = useMemo(newToken, []);
  const [height, setHeight] = useState(() => heights.get(file ?? "") ?? WIDGET_START_H);
  // The calm ground stays until the widget tells its size; that first size is taken at once, later ones ease.
  const [ready, setReady] = useState(false);
  const [ease, setEase] = useState(false);
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => setEase(true), 50);
    return () => clearTimeout(t);
  }, [ready]);
  // The frame's own scheme on the element too: with two different schemes Chromium paints the frame opaque.
  const [scheme, setScheme] = useState<"light" | "dark">("light");
  // The theme the document has: the one it was built with, then the last one sent in (the widget keeps its state).
  const theme = useRef<ThemeBridge | null>(null);
  // The document is set once per file state, already with Jeff's real tokens: they are read where the widget sits, so
  // the box renders first and the frame comes with its srcdoc before anything paints. A second srcdoc while the first
  // still loads aborts that load, and a Mac app from before 28 Dec took any aborted frame for a dead page and left
  // the session (app/keepview.cjs). So a rewritten file waits until the frame has loaded, too.
  const [doc, setDoc] = useState<string | null>(null);
  const busy = useRef(false);
  const shown = useRef<string | null>(null);
  const wanted = useRef(html);
  wanted.current = html;
  const build = () => {
    if (busy.current || shown.current === wanted.current) return;
    const t = bridgeAt(box.current);
    theme.current = t;
    shown.current = wanted.current;
    busy.current = true;
    setScheme(t.scheme);
    setDoc(frameDoc(wanted.current, token, t));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(build, [html]);
  const swapTheme = () => {
    // (a frame still loading does not listen yet: onLoad catches up)
    if (busy.current || !theme.current) return;
    const t = bridgeAt(box.current);
    if (JSON.stringify(t) === JSON.stringify(theme.current)) return;
    theme.current = t;
    setScheme(t.scheme);
    frame.current?.contentWindow?.postMessage(themeMessage(token, t), "*");
  };
  useThemeChange(box, swapTheme);
  const onLoad = () => {
    busy.current = false;
    setReady(true);
    swapTheme();
    build();
  };
  const send = useRef(onSend);
  send.current = onSend;
  useEffect(() => {
    let last = 0;
    const on = (e: MessageEvent) => {
      const win = frame.current?.contentWindow;
      if (!win || e.source !== win) return;
      const size = sizeOf(e.data, token);
      if (size) {
        if (file) heights.set(file, size.height);
        setHeight((h) => (Math.abs(h - size.height) > 2 ? size.height : h));
        return setReady(true);
      }
      // A real click into this frame: it holds the focus and the page has user activation (propagated from the
      // frame). A widget that posts by itself on load has neither.
      const clicked = document.activeElement === frame.current && !!navigator.userActivation?.isActive;
      const r = checkSend(e.data, token, { fromFrame: true, clicked, now: Date.now(), last });
      if (!r) return;
      let ack: SendAck = r.ack;
      if (ack.ok) {
        if (send.current) {
          last = Date.now();
          void send.current(r.text).catch(() => {});
        } else ack = { ok: false, error: "undelivered" };
      }
      if (r.id != null) win.postMessage(ackMessage(token, r.id, ack), "*");
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [token, file]);
  return (
    <div className={"rd-wdg" + (ready ? "" : " rd-wdg-wait") + (ease ? " is-ease" : "")} ref={box} style={{ height }} aria-busy={!ready}>
      {doc !== null && <iframe ref={frame} className="rd-wdg-f" title={title} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={doc} onLoad={onLoad} style={{ colorScheme: scheme }} />}
    </div>
  );
}

type Load = { k: "wait" } | { k: "bad" } | { k: "ok"; html: string };

/** A ::preview line: the widget, or "Name · nicht erreichbar" (relative path, missing, too large, not served). */
export function Widget({ file, ok, streaming = false }: { file: string; ok: boolean; streaming?: boolean }) {
  const resolve = useContext(MediaSrcContext);
  const onSend = useContext(WidgetSendContext);
  const epoch = useContext(ChatEpochContext);
  const [load, setLoad] = useState<Load>(ok ? { k: "wait" } : { k: "bad" });
  const name = file.split("/").pop() || "Widget";
  // The server was away while the file was read (a deploy): once it is back, a widget that failed tries again.
  const [again, setAgain] = useState(0);
  const bad = load.k === "bad" && ok;
  useEffect(() => (bad ? onLive("live.open", () => setAgain((n) => n + 1)) : undefined), [bad]);
  useEffect(() => {
    // Mid-turn the file is often half written: read it when the answer stands.
    if (!ok || !resolve || streaming) return;
    const c = new AbortController();
    fetch(resolve(file), { cache: "no-store", signal: c.signal })
      .then(async (r) => {
        const len = Number(r.headers.get("content-length") ?? 0);
        if (!r.ok || len > WIDGET_MAX_BYTES) throw new Error("nicht erreichbar");
        const text = await r.text();
        if (!text.trim() || text.length > WIDGET_MAX_BYTES) throw new Error("nicht erreichbar");
        setLoad((l) => (l.k === "ok" && l.html === text ? l : { k: "ok", html: text }));
      })
      .catch(() => !c.signal.aborted && setLoad((l) => (l.k === "ok" ? l : { k: "bad" })));
    return () => c.abort();
  }, [file, ok, resolve, streaming, epoch, again]);
  // A compact place without the session's files (Eingang card, Fokus): the widget lives in the session.
  if (ok && !resolve)
    return (
      <span className="rd-mbad rd-wdg-bad" title={file}>
        <Icon name="grid" size={13} />
        <span className="rd-tr">{name} · Widget in der Session</span>
      </span>
    );
  if (load.k === "bad")
    return (
      <span className="rd-mbad rd-wdg-bad" title={file}>
        <Icon name="doc" size={13} />
        <span className="rd-tr">{name} · nicht erreichbar</span>
      </span>
    );
  if (load.k === "wait") return <div className="rd-wdg rd-wdg-wait" style={{ height: heights.get(file) ?? WIDGET_START_H }} role="status" aria-label={`${name} lädt`} />;
  return <WidgetFrame html={load.html} title={name} file={file} onSend={onSend} />;
}

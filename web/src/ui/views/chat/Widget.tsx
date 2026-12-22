// `::preview{file="/abs/x.html"}`: an HTML widget living in the chat where the line stands (lib/widget.ts has the
// contract and its reasons). The file comes through the session's own file route (MediaSrcContext: /api/media with
// the session, which serves it only when an answer of this session names exactly this path; a T3 session's from its
// machine), as text, into an iframe with sandbox="allow-scripts" and srcdoc: an opaque origin that reaches nothing
// of Jeff's. Width follows the chat column (at most 960px), height follows the content live (up to 1200px).
// When a turn of the session ends the file is read again, so a widget Hermes rewrote shows its new state.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ackMessage, checkSend, frameDoc, newToken, sizeOf, themeMessage, THEME_TOKENS, WIDGET_MAX_BYTES, WIDGET_START_H, type SendAck, type ThemeBridge } from "../../../lib/widget.ts";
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

/** The frame itself: the document, live size, theme swaps and the send gate. Exported for the browser test. */
export function WidgetFrame({ html, title, onSend }: { html: string; title: string; onSend: ((text: string) => Promise<unknown>) | null }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const token = useMemo(newToken, []);
  const [height, setHeight] = useState(WIDGET_START_H);
  // The frame's own scheme on the element too: with two different schemes Chromium paints the frame opaque.
  const [scheme, setScheme] = useState<"light" | "dark">("light");
  // The theme at the moment the document is built; later changes go in as messages (the widget keeps its state).
  const theme = useRef<ThemeBridge | null>(null);
  const doc = useMemo(() => {
    theme.current ??= bridgeAt(box.current);
    return frameDoc(html, token, theme.current);
  }, [html, token]);
  useLayoutEffect(() => {
    // The first render had no box to read from: build again with the real tokens before the frame paints.
    const t = bridgeAt(box.current);
    setScheme(t.scheme);
    if (JSON.stringify(t) !== JSON.stringify(theme.current)) {
      theme.current = t;
      frame.current?.setAttribute("srcdoc", frameDoc(html, token, t));
    }
  }, [html, token]);
  useThemeChange(box, () => {
    const t = bridgeAt(box.current);
    if (JSON.stringify(t) === JSON.stringify(theme.current)) return;
    theme.current = t;
    setScheme(t.scheme);
    frame.current?.contentWindow?.postMessage(themeMessage(token, t), "*");
  });
  const send = useRef(onSend);
  send.current = onSend;
  useEffect(() => {
    let last = 0;
    const on = (e: MessageEvent) => {
      const win = frame.current?.contentWindow;
      if (!win || e.source !== win) return;
      const size = sizeOf(e.data, token);
      if (size) return void setHeight((h) => (Math.abs(h - size.height) > 2 ? size.height : h));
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
  }, [token]);
  return (
    <div className="rd-wdg" ref={box} style={{ height }}>
      <iframe ref={frame} className="rd-wdg-f" title={title} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={doc} style={{ colorScheme: scheme }} />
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
  }, [file, ok, resolve, streaming, epoch]);
  // A compact place without the session's files (Eingang card, Fokus): the widget lives in the session.
  if (ok && !resolve)
    return (
      <span className="rd-mbad rd-wdg-bad" title={file}>
        <Icon name="grid" size={13} />
        {name} · Widget in der Session
      </span>
    );
  if (load.k === "bad")
    return (
      <span className="rd-mbad rd-wdg-bad" title={file}>
        <Icon name="doc" size={13} />
        {name} · nicht erreichbar
      </span>
    );
  if (load.k === "wait") return <div className="rd-wdg rd-wdg-wait" style={{ height: WIDGET_START_H }} aria-label={`${name} lädt`} />;
  return <WidgetFrame html={load.html} title={name} onSend={onSend} />;
}

// `::preview{file="/abs/x.html"}`: an HTML widget living in the chat (Hermes' convention, its desktop renderer is
// apps/desktop/src/components/assistant-ui/inline-preview-directive.tsx). Pure parts here, so node's tests and the
// iPhone (ios/Jeff/Design/Widget.swift builds the same document) share one contract:
//   - The document goes into an iframe as srcdoc with sandbox="allow-scripts" and never allow-same-origin: an opaque
//     origin, no access to Jeff's origin, its API, storage or cookies. A CSP inside the document also forbids every
//     request (connect-src 'none', no images or frames from anywhere but data:/blob:); scripts may come inline or
//     from the three public CDNs widgets use for charts.
//   - A theme prelude first, before the file's own styles: Jeff's tokens under the names Hermes' prompt teaches
//     (--foreground, --muted-foreground, --accent, --border, --card), the app font, no margins, a transparent
//     background. The parent sends a new prelude when the theme changes; the frame swaps it in place (no reload).
//   - The frame reports its content height (and width) by postMessage, tagged with a per-mount token.
//   - data-hermes-send="…" and window.hermes.send("…") ask the parent to send the text as a turn in this session.
//     The frame only asks after a real click (isTrusted, user activation); the parent checks again (the message
//     comes from this frame's window, the frame holds the focus, the page has user activation) and caps the length.

export const WIDGET_MIN_H = 40;
export const WIDGET_MAX_H = 1200;
export const WIDGET_START_H = 160;
export const WIDGET_MAX_W = 960;
/** A widget file larger than this is not loaded (shown as "nicht erreichbar"). */
export const WIDGET_MAX_BYTES = 2 * 1024 * 1024;
/** A sent text is a sentence, not a payload; longer is refused (never cut). */
export const SEND_MAX = 500;
/** One send per widget per second at most. */
export const SEND_GAP_MS = 1000;

const SIZE = "jeff-widget-size";
const SEND = "jeff-widget-send";
const ACK = "jeff-widget-ack";
const THEME = "jeff-widget-theme";

/** Where Jeff's tokens go: the names a widget writes against → Jeff's token (web/src/ui/tokens.css). */
export const THEME_TOKENS: Record<string, string> = {
  "--foreground": "--ink",
  "--muted-foreground": "--ink2",
  "--accent": "--prim",
  "--border": "--hair",
  "--card": "--stage",
};

/** Everything a widget may load: inline script and style, the chart CDNs, pictures and fonts as data:/blob:. */
export const WIDGET_CSP =
  "default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";

export type ThemeBridge = { vars: Record<string, string>; font: string; scheme: "light" | "dark" };

/** The prelude's CSS: tokens, colour scheme, the app font, no margins, transparent ground. */
export function themeCss(t: ThemeBridge): string {
  const vars = Object.entries(t.vars)
    .filter(([k, v]) => /^--[\w-]+$/.test(k) && !/[<>{};]/.test(v))
    .map(([k, v]) => `${k}:${v}`)
    .join(";");
  const font = t.font && !/[<>{};]/.test(t.font) ? `font-family:${t.font};` : "";
  return `:root{color-scheme:${t.scheme};${vars}}html,body{margin:0;padding:0;background:transparent;color:var(--foreground,inherit);${font}}`;
}

/** The script that lives in the frame: size reports, theme swaps from the parent, and hermes.send. */
export function frameScript(token: string): string {
  const T = JSON.stringify(token);
  return `<script>(function(){var t=${T},lastH=0,lastW=0,n=0,w={};
function post(){var d=document.documentElement,b=document.body;var h=b?Math.ceil(Math.max(b.scrollHeight,b.getBoundingClientRect().bottom+(window.scrollY||0))):(d?d.scrollHeight:0);var wd=0;
if(b){var L=1e9,R=0,k=b.children;for(var i=0;i<k.length;i++){var r=k[i].getBoundingClientRect();if(!r.width&&!r.height)continue;if(r.left<L)L=r.left;if(r.right>R)R=r.right}if(R>L)wd=Math.ceil(R-L)}
if(Math.abs(h-lastH)>1||Math.abs(wd-lastW)>1){lastH=h;lastW=wd;parent.postMessage({type:"${SIZE}",token:t,height:h,width:wd},"*")}}
var ro=typeof ResizeObserver==="function"?new ResizeObserver(post):null;ro&&ro.observe(document.documentElement);
function body(){ro&&document.body&&ro.observe(document.body);post()}
document.body?body():addEventListener("DOMContentLoaded",body);addEventListener("load",post);
addEventListener("message",function(e){var m=e.data;if(e.source!==parent||!m||m.token!==t)return;
if(m.type==="${THEME}"&&typeof m.css==="string"){var s=document.getElementById("jeff-theme");if(s)s.textContent=m.css}
if(m.type==="${ACK}"&&w[m.id]){var r=w[m.id];delete w[m.id];r(m.ack)}});
function activated(){var u=navigator.userActivation;return !u||u.isActive}
function send(p){if(typeof p!=="string"||!p.trim())return Promise.resolve({ok:false,error:"invalid"});
if(!activated())return Promise.resolve({ok:false,error:"no-click"});
var id=++n;return new Promise(function(res){var k=setTimeout(function(){if(w[id]){delete w[id];res({ok:false,error:"undelivered"})}},5000);
w[id]=function(a){clearTimeout(k);res(a)};parent.postMessage({type:"${SEND}",token:t,id:id,text:p},"*")})}
window.hermes={send:send,maxLength:${SEND_MAX}};
addEventListener("click",function(e){if(!e.isTrusted)return;var el=e.target&&e.target.closest?e.target.closest("[data-hermes-send]"):null;if(el)send(el.getAttribute("data-hermes-send")||"")},true)})()</script>`;
}

/** The srcdoc: CSP, theme prelude and the frame script at the very start of the head (the file's own styles win,
 *  and its scripts find window.hermes). A doctype stays first (otherwise the page would render in quirks mode). */
export function frameDoc(html: string, token: string, theme: ThemeBridge): string {
  const head = `<meta http-equiv="Content-Security-Policy" content="${WIDGET_CSP}"><style id="jeff-theme">${themeCss(theme)}</style>${frameScript(token)}`;
  let doc = html;
  const at = (re: RegExp) => {
    const m = re.exec(doc);
    return m ? m.index + m[0].length : -1;
  };
  const h = at(/<head\b[^>]*>/i);
  const r = h < 0 ? at(/<html\b[^>]*>/i) : -1;
  const d = h < 0 && r < 0 ? at(/^\s*<!doctype[^>]*>/i) : -1;
  const pos = Math.max(h, r, d, 0);
  return doc.slice(0, pos) + (h < 0 ? `<head>${head}</head>` : head) + doc.slice(pos);
}

/** A size report from this mount's frame, clamped; null for anything else. */
export function sizeOf(data: unknown, token: string): { height: number; width: number } | null {
  const m = data as { type?: unknown; token?: unknown; height?: unknown; width?: unknown } | null;
  if (!m || typeof m !== "object" || m.type !== SIZE || m.token !== token || typeof m.height !== "number" || !Number.isFinite(m.height) || m.height <= 0) return null;
  const width = typeof m.width === "number" && Number.isFinite(m.width) && m.width > 0 ? Math.round(m.width) : 0;
  return { height: Math.min(WIDGET_MAX_H, Math.max(WIDGET_MIN_H, Math.round(m.height))), width };
}

export type SendAck = { ok: true } | { ok: false; error: "invalid" | "too-long" | "too-fast" | "no-click" | "undelivered"; max?: number };
export type SendCheck = {
  /** The message came from this frame's own window (event.source). */
  fromFrame: boolean;
  /** Alex clicked into the frame: it holds the focus and the page has user activation right now. */
  clicked: boolean;
  now: number;
  /** When this widget last sent (0: never). */
  last: number;
};
/** The parent's gate for a send request. null: not ours (no answer at all); otherwise send it or say why not. */
export function checkSend(data: unknown, token: string, c: SendCheck): { id: number | null; text: string; ack: SendAck } | null {
  const m = data as { type?: unknown; token?: unknown; id?: unknown; text?: unknown } | null;
  if (!m || typeof m !== "object" || m.type !== SEND || m.token !== token || !c.fromFrame) return null;
  const id = typeof m.id === "number" && Number.isSafeInteger(m.id) ? m.id : null;
  const text = typeof m.text === "string" ? m.text.trim() : "";
  const no = (error: Extract<SendAck, { ok: false }>["error"], max?: number) => ({ id, text, ack: { ok: false as const, error, ...(max ? { max } : {}) } });
  // Never a slash command (/model, /btw …): a widget asks in words, it does not run commands.
  if (!text || text.startsWith("/")) return no("invalid");
  if (text.length > SEND_MAX) return no("too-long", SEND_MAX);
  if (!c.clicked) return no("no-click");
  if (c.last > 0 && c.now - c.last < SEND_GAP_MS) return no("too-fast");
  return { id, text, ack: { ok: true } };
}

export const ackMessage = (token: string, id: number, ack: SendAck) => ({ type: ACK, token, id, ack });
export const themeMessage = (token: string, theme: ThemeBridge) => ({ type: THEME, token, css: themeCss(theme) });

/** A fresh token per mount: only this frame's messages move this frame or send in its name. */
export const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

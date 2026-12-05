// Mail HTML made safe to show in the page's sandboxed frame. The frame runs no scripts and loads
// nothing from the sender: remote images (img src/srcset, background attributes, CSS url()) go
// through the server's image proxy, inline pictures (cid:) through the attachment route, and
// scripts, base, meta refresh, remote stylesheets and embedded frames are dropped.

/** The decoded value of an HTML attribute ("&amp;" → "&"), so URLs reach the proxy intact. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|#39);/gi, (_m, e: string) => {
    const k = e.toLowerCase();
    if (k === "amp") return "&";
    if (k === "lt") return "<";
    if (k === "gt") return ">";
    if (k === "quot") return '"';
    if (k === "apos" || k === "#39") return "'";
    const n = k.startsWith("#x") ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : _m;
  });
}

const attrEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** Where one URL in the mail may load from: our proxy, our cid route, data: images, or nowhere. */
export function rewriteUrl(raw: string, cidUrl: (cid: string) => string): string {
  const u = decodeEntities(raw.trim());
  if (/^https?:\/\//i.test(u)) return `/api/mail/image?u=${encodeURIComponent(u)}`;
  if (/^\/\//.test(u)) return `/api/mail/image?u=${encodeURIComponent("https:" + u)}`;
  if (/^cid:/i.test(u)) return cidUrl(u.slice(4).replace(/^<|>$/g, ""));
  if (/^data:image\//i.test(u)) return u;
  return "";
}

const cssUrls = (css: string, cidUrl: (cid: string) => string) =>
  css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (_m, _q, url) => {
    const r = rewriteUrl(url, cidUrl);
    return r ? `url("${r}")` : "none";
  });

export function safeMailHtml(html: string, cidUrl: (cid: string) => string): string {
  let h = html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<(script|base|link|iframe|frame|frameset|object|embed|applet)\b[^>]*>/gi, "")
    .replace(/<\/(iframe|object|applet|frameset)\s*>/gi, "")
    .replace(/<meta\b[^>]*http-equiv[^>]*>/gi, "");
  // <style> blocks: only their url() changes.
  h = h.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi, (_m, a, css, b) => a + cssUrls(css, cidUrl) + b);
  // Every tag: src, srcset, background, style url(), and no inline event handlers.
  h = h.replace(/<([a-z][a-z0-9]*)\b([^>]*)>/gi, (_m, tag: string, attrs: string) => {
    let a = attrs.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    a = a.replace(/(\s(?:src|background|poster))\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi, (_x, name, _v, d, s, b) => {
      const r = rewriteUrl(d ?? s ?? b ?? "", cidUrl);
      return r ? `${name}="${attrEsc(r)}"` : "";
    });
    a = a.replace(/(\ssrcset)\s*=\s*("([^"]*)"|'([^']*)')/gi, (_x, name, _v, d, s) => {
      const parts = decodeEntities(d ?? s ?? "")
        .split(",")
        .map((p) => p.trim().split(/\s+/))
        .map(([url, size]) => {
          const r = rewriteUrl(url ?? "", cidUrl);
          return r ? [r, size].filter(Boolean).join(" ") : "";
        })
        .filter(Boolean);
      return parts.length ? `${name}="${attrEsc(parts.join(", "))}"` : "";
    });
    a = a.replace(/(\sstyle)\s*=\s*("([^"]*)"|'([^']*)')/gi, (_x, name, _v, d, s) => `${name}="${attrEsc(cssUrls(decodeEntities(d ?? s ?? ""), cidUrl))}"`);
    a = a.replace(/(\shref)\s*=\s*("\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, "");
    return `<${tag}${a}>`;
  });
  return h;
}

/** A mail that brings its own design (newsletters, notifications): its own CSS, colours or table layout. */
export const isDesigned = (html: string) => /\sbgcolor\s*=|background(-color)?\s*:\s*(#|rgb|[a-z])|<table[^>]+\swidth\s*=\s*["']?\d{3}/i.test(html);

/**
 * Plain mail (written by people) gets Jeff's light paper with a margin. A designed mail is shown as
 * it was made: no padding of ours; the page then paints the frame in the mail's own canvas colour.
 */
export function frameStyle(designed: boolean) {
  return `<style>
:root{color-scheme:light}
html{background:#fff;color:#1f1f1f}
body{margin:0;${designed ? "padding:0" : "padding:18px 20px"};font:14px/1.55 -apple-system,BlinkMacSystemFont,"Inter",system-ui,sans-serif;overflow-wrap:break-word}
img{max-width:100%;height:auto}
pre{white-space:pre-wrap}
${designed ? "" : "a{color:#1a5fd0}\nblockquote{margin:0 0 0 .6em;padding-left:.8em;border-left:2px solid #d7d7d7;color:#555}"}
</style>`;
}

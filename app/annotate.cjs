// Annotate mode in a browser tab (the browser pane beside a session): Alex points at an element or drags out an
// area in the page, writes a note, and it goes into the session's composer as a quote (web/src/lib/quotes.ts).
//
// Portions adapted from Gui (https://github.com/brijr/gui), Copyright 2026 Bridger Tower, Apache License 2.0:
// the style allowlist and its defaults, the Astro source attributes, the React owner walk and the "untrusted page
// data" handling (src/main/inspector.ts, src/main/prompt.ts). Modified for Jeff by mosesgdev, Dec 2026: no Chrome
// DevTools protocol, no preload; a picker in an isolated world and a pull loop. See NOTICE.
//
// How it is safe:
//  - The picker runs in an isolated world of the tab's top frame (executeJavaScriptInIsolatedWorld). The page
//    gets no API, no global, no message channel: its scripts cannot see the picker's variables, and nothing the
//    page posts reaches Jeff. Its DOM is shared, so the overlay sits in a closed shadow root.
//  - Main pulls: it awaits the picker's next event (`next()`) through its own executeJavaScript call into the top
//    frame of this tab's own view. There is no channel the page could write into.
//  - React's component names live only in the page's own world (expando properties on DOM nodes). They are read
//    by a one-shot, read-only function in the main world that leaves nothing behind. Everything it or the picker
//    returns is page data: checked here (types, sizes, allowlists) and sent on as untrusted.
//  - Picking only reads, on every origin; it never clicks, types or changes the page (clicks are swallowed while
//    the mode is on, scrolling passes).
const WORLD = 1407; // the picker's isolated world (any number not used by Electron itself)
const MAX_IMAGE = 100 * 1024;

/** Properties worth showing an agent (Gui's list, cut to the brief: type, colours, spacing, size, layout, border). */
const STYLE_KEYS = [
  "display", "position", "width", "height", "min-width", "max-width", "min-height", "max-height",
  "margin", "padding", "flex-direction", "flex-wrap", "flex", "align-items", "justify-content", "gap",
  "grid-template-columns", "grid-template-rows",
  "font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing", "text-align", "text-transform",
  "color", "background-color", "background-image",
  "border-width", "border-style", "border-color", "border-radius", "box-shadow", "opacity",
];

/* ---------------------------------------------------------------------------------------------------------------
 * The picker. Runs in the isolated world; self-contained (it is sent as source). `globalThis` here is the isolated
 * world's own, never the page's.
 * ------------------------------------------------------------------------------------------------------------- */
function picker(STYLE_KEYS) {
  if (globalThis.__jeffAnn) return globalThis.__jeffAnn.resume(), true;
  const ACCENT = "#3b82f6";
  const DEFAULTS = new Set(["", "none", "normal", "auto", "0px", "rgba(0, 0, 0, 0)", "static", "visible"]);
  const PROPERTY_DEFAULTS = { "flex-direction": ["row"], "flex-wrap": ["nowrap"], flex: ["0 1 auto"], "text-align": ["start"], opacity: ["1"] };
  const BOX = {
    margin: ["margin-top", "margin-right", "margin-bottom", "margin-left"],
    padding: ["padding-top", "padding-right", "padding-bottom", "padding-left"],
    "border-width": ["border-top-width", "border-right-width", "border-bottom-width", "border-left-width"],
    "border-style": ["border-top-style", "border-right-style", "border-bottom-style", "border-left-style"],
    "border-color": ["border-top-color", "border-right-color", "border-bottom-color", "border-left-color"],
    "border-radius": ["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"],
  };

  // The overlay: a closed shadow root, styled through the CSSOM (a page's CSP never blocks that), never hit.
  const host = document.createElement("jeff-annotate");
  const root = host.attachShadow({ mode: "closed" });
  const css = (el, s) => (Object.assign(el.style, s), el);
  css(host, { all: "initial", position: "fixed", left: "0", top: "0", width: "0", height: "0", zIndex: "2147483647", pointerEvents: "none" });
  const div = (s) => root.appendChild(css(document.createElement("div"), { position: "fixed", pointerEvents: "none", boxSizing: "border-box", display: "none", ...s }));
  const box = div({ border: `1.5px solid ${ACCENT}`, background: "rgba(59,130,246,0.08)", borderRadius: "2px" });
  const area = div({ border: `1.5px dashed ${ACCENT}`, background: "rgba(59,130,246,0.10)" });
  const label = div({ padding: "2px 6px", borderRadius: "4px", background: ACCENT, color: "#fff", font: "500 11px/16px -apple-system, BlinkMacSystemFont, system-ui, sans-serif", whiteSpace: "nowrap", maxWidth: "60vw", overflow: "hidden", textOverflow: "ellipsis" });
  document.documentElement.appendChild(host);

  let on = true;
  let hover = null;
  let hoverKey = 0;
  let names = new Map(); // hover key -> component name (main reads it in the page's world)
  let down = null;
  let queue = [];
  let waiter = null;
  const push = (m) => {
    if (waiter) return void ((w) => ((waiter = null), w(m)))(waiter);
    // Only the newest hover counts; picks and Esc are kept in order.
    if (m.t === "hover") queue = queue.filter((x) => x.t !== "hover");
    queue.push(m);
    if (queue.length > 20) queue.shift();
  };
  const frames = (n) => new Promise((r) => { const f = () => (--n <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

  const place = (el, r) => css(el, { display: "block", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
  const sourceOf = (el) => {
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 10; n = n.parentElement, i++) {
      const file = n.getAttribute("data-astro-source-file");
      if (file) return { file, loc: n.getAttribute("data-astro-source-loc") || "" };
    }
    return null;
  };
  const shortFile = (f) => f.split("/").slice(-1)[0];
  function drawLabel(el, r) {
    const src = sourceOf(el);
    const comp = names.get(hoverKey);
    const who = src ? shortFile(src.file) + (src.loc ? ":" + src.loc.split(":")[0] : "") : comp ? "<" + comp + ">" : "";
    label.textContent = [el.localName, who, `${Math.round(r.width)}×${Math.round(r.height)}`].filter(Boolean).join(" · ");
    const above = r.top > 22;
    css(label, { display: "block", left: Math.max(2, Math.min(r.left, innerWidth - 120)) + "px", top: (above ? r.top - 20 : Math.min(innerHeight - 20, r.bottom + 2)) + "px" });
  }
  function showHover() {
    if (!hover || !hover.isConnected) return void ((box.style.display = "none"), (label.style.display = "none"));
    const r = hover.getBoundingClientRect();
    place(box, r);
    drawLabel(hover, r);
  }
  const target = (x, y) => {
    const el = document.elementFromPoint(x, y);
    return el && el !== host && el !== document.documentElement ? el : null;
  };

  function path(el) {
    const out = [];
    for (let n = el; n && n.nodeType === 1 && out.length < 8; n = n.parentElement) {
      let part = n.localName;
      if (n.id) { out.unshift(part + "#" + CSS.escape(n.id)); break; }
      const p = n.parentElement;
      if (p) {
        const same = Array.from(p.children).filter((c) => c.localName === n.localName);
        if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(n) + 1) + ")";
      }
      out.unshift(part);
    }
    return out.join(" > ");
  }
  function styles(el) {
    const cs = getComputedStyle(el);
    const out = {};
    for (const k of STYLE_KEYS) {
      let v;
      if (BOX[k]) {
        const parts = BOX[k].map((p) => cs.getPropertyValue(p));
        v = parts.every((p) => p === parts[0]) ? parts[0] : parts.join(" ");
      } else v = cs.getPropertyValue(k);
      v = String(v || "").trim();
      if (DEFAULTS.has(v) || (PROPERTY_DEFAULTS[k] || []).includes(v)) continue;
      if (k === "border-style" && v === "none") continue;
      out[k] = v;
    }
    return out;
  }
  function describe(el) {
    const r = el.getBoundingClientRect();
    const attrs = {};
    for (const a of ["role", "aria-label", "href", "type", "name", "alt", "placeholder"]) if (el.hasAttribute(a)) attrs[a] = el.getAttribute(a);
    const html = el.outerHTML || "";
    return {
      tag: el.localName,
      id: el.id || "",
      classes: Array.from(el.classList).slice(0, 8),
      attrs,
      text: String(el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 300),
      html: html.length > 2000 ? html.slice(0, 2000) + "…" : html,
      path: path(el),
      rect: { x: r.left, y: r.top, width: r.width, height: r.height },
      styles: styles(el),
      source: sourceOf(el),
    };
  }
  /** The smallest element around all of an area (Gui's CONTAINER); null when only body or the document holds it. */
  function container(r) {
    for (let el = target(r.x + r.width / 2, r.y + r.height / 2); el && el.nodeType === 1; el = el.parentElement) {
      if (el === document.body || el === document.documentElement) return null;
      const b = el.getBoundingClientRect();
      if (b.left <= r.x + 1 && b.top <= r.y + 1 && b.right >= r.x + r.width - 1 && b.bottom >= r.y + r.height - 1) return el;
    }
    return null;
  }

  async function pick(m) {
    // The screenshot is taken without the overlay: hidden until main says it has it (shown()).
    host.style.display = "none";
    await frames(2);
    push(m);
  }

  const stop = (e) => (e.preventDefault(), e.stopImmediatePropagation());
  const handlers = {
    pointermove(e) {
      if (down) {
        const dx = e.clientX - down.x;
        const dy = e.clientY - down.y;
        if (!down.drag && Math.hypot(dx, dy) > 5) down.drag = true;
        if (down.drag) {
          box.style.display = label.style.display = "none";
          place(area, { left: Math.min(down.x, e.clientX), top: Math.min(down.y, e.clientY), width: Math.abs(dx), height: Math.abs(dy) });
        }
        return;
      }
      const el = target(e.clientX, e.clientY);
      if (el === hover) return;
      hover = el;
      hoverKey++;
      showHover();
      if (el) push({ t: "hover", key: hoverKey, x: e.clientX, y: e.clientY });
    },
    pointerdown(e) {
      if (e.button !== 0) return;
      stop(e);
      down = { x: e.clientX, y: e.clientY, drag: false };
    },
    pointerup(e) {
      if (e.button !== 0 || !down) return;
      stop(e);
      const d = down;
      down = null;
      area.style.display = "none";
      const view = { width: innerWidth, height: innerHeight, dpr: devicePixelRatio };
      if (d.drag) {
        const r = { x: Math.max(0, Math.min(d.x, e.clientX)), y: Math.max(0, Math.min(d.y, e.clientY)), width: Math.abs(e.clientX - d.x), height: Math.abs(e.clientY - d.y) };
        const c = container(r);
        void pick({ t: "area", x: r.x + r.width / 2, y: r.y + r.height / 2, rect: r, el: c ? describe(c) : null, viewport: view });
        return;
      }
      const el = target(e.clientX, e.clientY);
      if (!el) return;
      const d2 = describe(el);
      void pick({ t: "element", x: e.clientX, y: e.clientY, rect: d2.rect, el: d2, viewport: view });
    },
    // The page never sees the clicks of the mode (no link opens, no button fires).
    mousedown: (e) => e.button === 0 && stop(e),
    mouseup: (e) => e.button === 0 && stop(e),
    click: (e) => e.button === 0 && stop(e),
    dblclick: stop,
    keydown(e) {
      if (e.key !== "Escape") return;
      stop(e);
      push({ t: "esc" });
    },
    scroll: () => showHover(),
  };
  const opts = { capture: true };
  const listen = (fn) => {
    for (const [k, h] of Object.entries(handlers)) fn(k, h, k === "scroll" ? { capture: true, passive: true } : opts);
  };
  listen((k, h, o) => window.addEventListener(k, h, o));

  globalThis.__jeffAnn = {
    next: () => (queue.length ? Promise.resolve(queue.shift()) : new Promise((r) => (waiter = r))),
    /** Main has the screenshot: the overlay comes back. */
    // Without the hover box: the still picture shows the page as it is (the box comes back on the next move).
    shown: async () => ((hover = null), showHover(), (host.style.display = ""), await frames(2), true),
    hide: async () => ((host.style.display = "none"), await frames(2), true),
    name(key, name) {
      if (typeof name === "string" && name) names.set(key, name);
      if (key === hoverKey) showHover();
      if (names.size > 200) names = new Map([...names].slice(-50));
    },
    resume() {
      if (on) return;
      on = true;
      document.documentElement.appendChild(host);
      listen((k, h, o) => window.addEventListener(k, h, o));
    },
    stop() {
      if (!on) return true;
      on = false;
      listen((k, h, o) => window.removeEventListener(k, h, o));
      host.remove();
      hover = null;
      down = null;
      if (waiter) push({ t: "stop" });
      queue = [];
      return true;
    },
  };
  return true;
}

/** The component around the element at (x, y), read where React keeps it (the page's own world). One-shot and
 *  read-only; leaves no global. `full`: the owner chain and React ≤18's _debugSource too (for a pick). React 19
 *  has no _debugSource: then only names, never a guessed line. */
function reactAt(x, y, full, rect) {
  try {
    let el = document.elementFromPoint(x, y);
    if (rect) {
      for (; el && el.nodeType === 1; el = el.parentElement) {
        if (el === document.body || el === document.documentElement) return null;
        const b = el.getBoundingClientRect();
        if (b.left <= rect.x + 1 && b.top <= rect.y + 1 && b.right >= rect.x + rect.width - 1 && b.bottom >= rect.y + rect.height - 1) break;
      }
    }
    if (!el) return null;
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
    if (!key) return null;
    const internal = /^(InnerLayoutRouter|OuterLayoutRouter|.*Boundary|.*Router|HotReload|ReactDevOverlay|ServerRoot|Root|Suspense|StrictMode|Fragment|.*Provider|.*Context|__next_.*)$/;
    const nameOf = (node) => {
      if (!node) return null;
      if (typeof node.name === "string" && node.type === undefined) return node.name;
      const t = node.type;
      if (typeof t === "function") return t.displayName || t.name || null;
      if (t && typeof t === "object") return t.displayName || (t.render && (t.render.displayName || t.render.name)) || (t.type && (t.type.displayName || t.type.name)) || null;
      return null;
    };
    const fiber = el[key];
    const names = [];
    for (let o = fiber._debugOwner, i = 0; o && names.length < 6 && i < 50; o = o._debugOwner || o.owner || null, i++) {
      const n = nameOf(o);
      if (n && !internal.test(n) && names[names.length - 1] !== n) names.push(n);
    }
    if (!names.length)
      for (let f = fiber.return, i = 0; f && names.length < (full ? 6 : 1) && i < 60; f = f.return, i++) {
        const n = nameOf(f);
        if (n && !internal.test(n) && names[names.length - 1] !== n) names.push(n);
      }
    if (!full) return { components: names.slice(0, 1) };
    let source = null;
    for (let f = fiber, i = 0; f && !source && i < 50; f = f._debugOwner || null, i++)
      if (f._debugSource && f._debugSource.fileName) source = { file: String(f._debugSource.fileName), line: Number(f._debugSource.lineNumber), column: Number(f._debugSource.columnNumber) || 0 };
    return { components: names, source };
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------------------------------------------------------------
 * Checks. Everything from the page is untrusted: these keep only what has the right shape and size.
 * ------------------------------------------------------------------------------------------------------------- */
const num = (v, lo = -1e6, hi = 1e6) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null);
const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
const NAME = /^[A-Za-z_$][\w$.]{0,79}$/;
function rectOf(r) {
  if (!r || typeof r !== "object") return null;
  const x = num(r.x), y = num(r.y), width = num(r.width, 0), height = num(r.height, 0);
  return x === null || y === null || width === null || height === null ? null : { x, y, width, height };
}
function elementOf(e) {
  if (!e || typeof e !== "object") return null;
  const tag = str(e.tag, 64);
  if (!/^[a-z][a-z0-9-]*$/i.test(tag)) return null;
  const styles = {};
  if (e.styles && typeof e.styles === "object") for (const k of STYLE_KEYS) if (typeof e.styles[k] === "string") styles[k] = e.styles[k].slice(0, 200);
  const attrs = {};
  if (e.attrs && typeof e.attrs === "object") for (const k of ["role", "aria-label", "href", "type", "name", "alt", "placeholder"]) if (typeof e.attrs[k] === "string") attrs[k] = e.attrs[k].slice(0, 200);
  const src = e.source && typeof e.source === "object" && typeof e.source.file === "string" && e.source.file ? { file: e.source.file.slice(0, 300), loc: /^\d{1,6}(:\d{1,6})?$/.test(String(e.source.loc ?? "")) ? String(e.source.loc) : "" } : null;
  return {
    tag: tag.toLowerCase(),
    id: str(e.id, 100),
    classes: Array.isArray(e.classes) ? e.classes.filter((c) => typeof c === "string").slice(0, 8).map((c) => c.slice(0, 60)) : [],
    attrs,
    text: str(e.text, 300),
    html: str(e.html, 2001),
    path: str(e.path, 600),
    rect: rectOf(e.rect) ?? { x: 0, y: 0, width: 0, height: 0 },
    styles,
    source: src,
  };
}
/** One event from the picker, or null. Only these shapes pass. */
function checkEvent(m) {
  if (!m || typeof m !== "object" || typeof m.t !== "string") return null;
  if (m.t === "esc" || m.t === "stop") return { t: m.t };
  if (m.t === "hover") {
    const key = num(m.key, 0, 1e9), x = num(m.x), y = num(m.y);
    return key === null || x === null || y === null ? null : { t: "hover", key, x, y };
  }
  if (m.t !== "element" && m.t !== "area") return null;
  const rect = rectOf(m.rect);
  const x = num(m.x), y = num(m.y);
  const v = m.viewport && typeof m.viewport === "object" ? { width: num(m.viewport.width, 1, 20000), height: num(m.viewport.height, 1, 20000), dpr: num(m.viewport.dpr, 0.1, 8) ?? 1 } : null;
  if (!rect || x === null || y === null || !v || v.width === null || v.height === null) return null;
  const el = elementOf(m.el);
  if (m.t === "element" && !el) return null;
  return { t: m.t, x, y, rect, viewport: v, el };
}
/** What the page world says about React: component names and (React ≤18) a source line. */
function checkReact(r) {
  if (!r || typeof r !== "object") return { components: [], source: null };
  const components = Array.isArray(r.components) ? r.components.filter((n) => typeof n === "string" && NAME.test(n)).slice(0, 6) : [];
  const s = r.source;
  const line = s && Number.isInteger(s.line) && s.line > 0 && s.line < 1e6 ? s.line : null;
  const source = s && typeof s.file === "string" && s.file && line ? { file: s.file.slice(0, 300), line, column: Number.isInteger(s.column) && s.column > 0 && s.column < 1e5 ? s.column : 0 } : null;
  return { components, source };
}
/** The app page's call: (tab id, on). */
function checkArgs(id, on) {
  const tab = Number(id);
  if (!Number.isSafeInteger(tab) || tab <= 0 || typeof on !== "boolean") return null;
  return { tab, on };
}

/* ---------------------------------------------------------------------------------------------------------------
 * The loop in main.
 * ------------------------------------------------------------------------------------------------------------- */
/** The crop around a pick in view pixels: a little margin, inside the view. */
function cropRect(rect, view) {
  const pad = 8;
  const x = Math.max(0, Math.floor(rect.x - pad));
  const y = Math.max(0, Math.floor(rect.y - pad));
  const r = Math.min(view.width, Math.ceil(rect.x + rect.width + pad));
  const b = Math.min(view.height, Math.ceil(rect.y + rect.height + pad));
  return { x, y, width: Math.max(1, r - x), height: Math.max(1, b - y) };
}
/** A JPEG data URL under 100 KB: smaller and lower quality until it fits. */
function compress(img, maxSide = 900) {
  let { width, height } = img.getSize();
  if (!width || !height) return null;
  let scale = Math.min(1, maxSide / Math.max(width, height));
  for (let i = 0; i < 8; i++) {
    const w = Math.max(1, Math.round(width * scale));
    const im = scale < 1 ? img.resize({ width: w, quality: "good" }) : img;
    for (const q of [80, 65, 50]) {
      const buf = im.toJPEG(q);
      if (buf.length <= MAX_IMAGE) return "data:image/jpeg;base64," + buf.toString("base64");
    }
    scale *= 0.75;
  }
  return null;
}

/** `capture(wc, rect?)`: a screenshot of the tab (rect in CSS px of its viewport); browser.cjs's handles device
 *  sizes. `deviceOf(tab)`: the device size the tab shows ({ name, label } or null). */
function createAnnotate({ find, toPage, focusPage, capture = (wc, rect) => (rect ? wc.capturePage(rect) : wc.capturePage()), deviceOf = () => null }) {
  const live = new Map(); // tab id -> { wc, abort, onNav, end }: the running pull
  const iso = (wc, code) => wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }], true);
  const page = (wc, fn, ...args) => wc.executeJavaScript(`(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(",")})`, true);
  const state = (tab, on) => toPage("browser:annotate", { tab, on });

  async function inject(wc) {
    await iso(wc, `(${picker.toString()})(${JSON.stringify(STYLE_KEYS)})`);
  }

  async function loop(tab, st) {
    const wc = st.wc;
    while (live.get(tab) === st && !wc.isDestroyed()) {
      let m;
      try {
        m = checkEvent(await Promise.race([iso(wc, "globalThis.__jeffAnn ? globalThis.__jeffAnn.next() : { t: 'stop' }"), st.abort]));
      } catch {
        m = null;
      }
      if (live.get(tab) !== st) return;
      if (!m) continue;
      if (m.t === "esc" || m.t === "stop") {
        if (m.t === "esc") stop(tab);
        return;
      }
      if (m.t === "hover") {
        const r = checkReact(await page(wc, reactAt, m.x, m.y, false, null).catch(() => null));
        if (r.components[0]) await iso(wc, `globalThis.__jeffAnn && globalThis.__jeffAnn.name(${m.key}, ${JSON.stringify(r.components[0])})`).catch(() => {});
        continue;
      }
      await pickFrom(tab, st, m).catch((e) => console.error("[jeff] annotate:", e?.message ?? e));
    }
  }

  async function pickFrom(tab, st, m) {
    const wc = st.wc;
    const react = checkReact(await page(wc, reactAt, m.x, m.y, true, m.t === "area" ? m.rect : null).catch(() => null));
    // The viewport as the page measured it (a device size is exactly its CSS size) and, under emulation, its name.
    const dev = deviceOf(tab);
    const view = dev ? { ...m.viewport, device: dev.label } : m.viewport;
    const shot = await capture(wc, cropRect(m.rect, view));
    const image = compress(shot);
    await iso(wc, "globalThis.__jeffAnn && globalThis.__jeffAnn.shown()").catch(() => {});
    // The page as it stands now, to show in place of the live view while the note is written (the popover is
    // drawn by the app page, which the native view would cover).
    const full = await capture(wc);
    const frame = "data:image/jpeg;base64," + full.toJPEG(85).toString("base64");
    if (live.get(tab) !== st) return;
    toPage("browser:annotate", {
      tab,
      on: true,
      pick: { kind: m.t, rect: m.rect, viewport: view, el: m.el, components: react.components, source: react.source, url: wc.getURL(), title: wc.getTitle().slice(0, 200), image, frame },
    });
    focusPage?.();
  }

  const want = new Set(); // tabs whose mode is on (it survives a new document in the tab)
  function start(t) {
    if (!t?.view) return false;
    want.add(t.id);
    if (live.has(t.id)) return true;
    const wc = t.view.webContents;
    let abort;
    const st = { wc, abort: new Promise((r) => (abort = r)) };
    // A new document in the tab has a fresh world: this pull ends, the picker goes in again once it is ready.
    st.onNav = (d) => {
      if (!d?.isMainFrame || d.isSameDocument || live.get(t.id) !== st) return;
      end(t.id, st);
      wc.once("dom-ready", () => want.has(t.id) && !live.has(t.id) && !wc.isDestroyed() && start(t));
    };
    st.end = () => (abort({ t: "stop" }), wc.isDestroyed() || wc.removeListener("did-start-navigation", st.onNav));
    wc.on("did-start-navigation", st.onNav);
    live.set(t.id, st);
    inject(wc)
      .then(() => loop(t.id, st))
      .catch(() => live.get(t.id) === st && stop(t.id));
    state(t.id, true);
    return true;
  }
  const end = (tab, st) => (live.delete(tab), st.end());

  function stop(tab) {
    want.delete(tab);
    const st = live.get(tab);
    if (st) {
      end(tab, st);
      if (!st.wc.isDestroyed()) void iso(st.wc, "globalThis.__jeffAnn && globalThis.__jeffAnn.stop()").catch(() => {});
    }
    state(tab, false);
    return false;
  }

  return {
    /** browser:annotate (tab, on) from the app page. */
    set(id, on) {
      const a = checkArgs(id, on);
      if (!a) return false;
      const t = find(a.tab);
      if (!t?.view) return false;
      return a.on ? start(t) : stop(a.tab);
    },
    stop,
    stopAll: () => [...live.keys()].forEach(stop),
    on: (tab) => want.has(tab),
  };
}

module.exports = { createAnnotate, checkEvent, checkReact, checkArgs, cropRect, compress, STYLE_KEYS, _picker: picker, _reactAt: reactAt };

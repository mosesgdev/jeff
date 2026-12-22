// Helpers for the Jeff pilot tests: a session to open, a local page for the browser pane, the native views over the
// app page (Electron), and a picture of the window as macOS composes it.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export const JEFF_URL = (process.env.JEFF_URL ?? 'http://127.0.0.1:4410').replace(/\/$/, '');

type Ses = { id: string; title: string; state: string; area: string; updatedAt: number; parent: string | null };

/** The most recently updated finished top-level session (any Bereich): the tests only read it. */
export async function pickSession(): Promise<Ses> {
  const r = await fetch(`${JEFF_URL}/api/sessions`);
  const { sessions } = (await r.json()) as { sessions: Ses[] };
  const done = sessions.filter((s) => s.state === 'done' && s.title && !s.parent).sort((a, b) => b.updatedAt - a.updatedAt);
  if (!done.length) throw new Error('no finished session on the server');
  return done[0];
}

/** A small local page for the browser pane (never a site on the internet). */
export async function localPage(): Promise<{ url: string; close: () => Promise<void> }> {
  const srv = http.createServer((_q, s) => {
    s.setHeader('content-type', 'text/html; charset=utf-8');
    s.end('<!doctype html><title>Testseite</title><body style="margin:0;background:#16a34a;color:#fff;font:32px system-ui;display:grid;place-items:center;height:100vh"><h1>Testseite im Browser-Bereich</h1>');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const { port } = srv.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/`, close: () => new Promise((r) => srv.close(() => r())) };
}

export type Rect = { x: number; y: number; width: number; height: number };
export const overlap = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

// ---- Electron only: what the e2e screenshot cannot see -----------------------------------------------------------

type Evaluator = { evaluate: <R, A = undefined>(fn: (electron: any, arg: A) => R | Promise<R>, arg?: A) => Promise<Awaited<R>> };

/** The native views (browser tabs) that are shown over the app page right now, in window coordinates. */
export async function nativeViews(electron: Evaluator): Promise<{ url: string; b: Rect }[]> {
  return electron.evaluate(({ BaseWindow }) => {
    const [win] = BaseWindow.getAllWindows();
    const { width, height } = win.getContentBounds();
    return win.contentView.children
      .slice(1)
      .filter((v: any) => v.getVisible())
      .map((v: any) => ({ url: v.webContents?.getURL?.() ?? '', b: v.getBounds() }))
      .filter((v: { b: Rect }) => v.b.x < width && v.b.y < height && v.b.x + v.b.width > 0 && v.b.y + v.b.height > 0);
  });
}

/** The window as macOS shows it: the app page with every shown native view drawn over it at its place, as a JPEG
 *  data URL (composed in the main process; the e2e screenshot only has the app page's own pixels). */
export async function composedShot(electron: Evaluator, window: { evaluate: Evaluator['evaluate'] }): Promise<Buffer> {
  const layers = await electron.evaluate(async ({ BaseWindow }) => {
    const [win] = BaseWindow.getAllWindows();
    const out = [];
    for (const v of win.contentView.children as any[]) {
      if (!v.getVisible() || !v.webContents) continue;
      const b = v.getBounds();
      const img = await v.webContents.capturePage();
      out.push({ b, src: 'data:image/jpeg;base64,' + img.resize({ width: b.width, height: b.height }).toJPEG(80).toString('base64') });
    }
    const { width, height } = win.getContentBounds();
    return { width, height, layers: out };
  });
  const url = await window.evaluate(async (l: typeof layers) => {
    const c = document.createElement('canvas');
    c.width = l.width;
    c.height = l.height;
    const g = c.getContext('2d')!;
    for (const x of l.layers) {
      const im = new Image();
      im.src = x.src;
      await im.decode();
      g.drawImage(im, x.b.x, x.b.y, x.b.width, x.b.height);
    }
    return c.toDataURL('image/png');
  }, layers);
  return Buffer.from(url.split(',')[1], 'base64');
}

/** The app page's settings for a test: navigation on top (the default, Alex 22 Dec) or the collapsed rail on the left, and (optional) the browser pane
 *  beside the session at `url`. Runs in the app page (`window.evaluate` / `browser.evaluate`); reload afterwards.
 *  The session is opened by its hash after that reload, not together with it: a reload right after a hash change
 *  aborts the navigation and main.cjs then loads the start page again (did-fail-load). */
export const prefs = ([sid, url, nav]: [string, string | null, string]) => {
  localStorage.setItem('jeff.rail', 'c');
  localStorage.setItem('jeff.nav', nav);
  if (url) localStorage.setItem('jeff-pane:' + sid, JSON.stringify({ show: 'browser', url, term: false, doc: null, btw: null, vp: 'desktop' }));
};
export const openSession = (sid: string) => {
  location.hash = 'session:' + sid;
};

/** The rectangles of the given app elements that a native view covers (empty = nothing covered). */
export function covered(items: { name: string; box: Rect | null }[], views: { b: Rect }[]) {
  return items.flatMap((it) => views.map((v) => ({ name: it.name, px: it.box ? Math.round(overlap(it.box, v.b)) : 0 })).filter((x) => x.px > 0));
}

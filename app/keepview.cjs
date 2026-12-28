// The app page comes back to the view it showed (Alex, 28 Dec: a session with a widget threw him out after three
// seconds). Two things take the page away: the server is gone for a moment (a deploy, the tunnel), or its renderer
// died. Then it is loaded again, with the last view's hash, until the server answers.
// did-fail-load also reports frames inside the page (a widget, a mail, a document preview) and loads that were only
// replaced by a newer one (ERR_ABORTED): neither says anything about the page, so neither reloads it.
const ERR_ABORTED = -3;
/** This many crashes within a minute: the view itself seems to kill the page, so it starts without it. */
const CRASHES = 3;

/** `url`: the page without a hash. `hash`: the view it starts with ("" or "#…"). The view is remembered here: after a
 *  failed load wc.getURL() may be the error page. */
function keepView(wc, { url, hash = "", now = Date.now, log = console.error }) {
  const home = new URL(url);
  let view = hash;
  let timer = null;
  let failed = 0;
  let crashes = [];
  const note = (to) => {
    const u = URL.canParse(to) ? new URL(to) : null;
    if (u && u.origin === home.origin && u.pathname === home.pathname) view = u.hash;
  };
  const load = () => wc.loadURL(url + view).catch(() => {});
  /** One reload at a time, whatever asks for it. */
  const again = (ms) => {
    timer ??= setTimeout(() => {
      timer = null;
      if (!wc.isDestroyed()) load();
    }, ms);
  };
  wc.on("did-navigate", (_e, to) => ((failed = 0), note(to)));
  wc.on("did-navigate-in-page", (_e, to, isMainFrame) => isMainFrame && note(to));
  wc.on("did-fail-load", (_e, code, _text, _url, isMainFrame) => {
    if (isMainFrame && code !== ERR_ABORTED) again(failed++ ? 3000 : 1000);
  });
  // A crashed or killed page leaves only the black window behind.
  wc.on("render-process-gone", (_e, d) => {
    log("[jeff] page gone:", d.reason);
    crashes = [...crashes.filter((t) => now() - t < 60_000), now()];
    if (crashes.length >= CRASHES) (view = ""), (crashes = []);
    again(1000);
  });
  wc.once("destroyed", () => clearTimeout(timer));
  return load();
}

module.exports = { keepView };

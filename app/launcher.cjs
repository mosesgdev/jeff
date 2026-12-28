// The way between Jeff's window and the launcher. First, from Jeff's window to the native Mac launcher (mac/, Platform/ShellLink.swift): a distributed notification
// that the launcher answers. Not a URL scheme on purpose: any web page could open one, but a page cannot post a
// notification, so only this shell reaches the launcher (and only the app page reaches this, main.cjs `handle`).
// No answer within the wait = no launcher running, or one from before this link: the page then does what ⌘J does.
const { randomUUID } = require("node:crypto");

const PREFIX = "dev.mosesgdev.jeff.launcher";
const WAIT = 500;

/** `sys` is Electron's systemPreferences; the prefix is only different in the test. */
function launcherLink(sys, { prefix = PREFIX, wait = WAIT } = {}) {
  const waiting = new Map();
  let sub = null;
  const listen = () =>
    (sub ??= sys.subscribeNotification(`${prefix}.answer`, (_event, info) => {
      const done = waiting.get(info?.id);
      if (done) done({ shortcut: typeof info.shortcut === "string" ? info.shortcut.slice(0, 20) : "" });
    }));
  const request = (what) => {
    if (process.platform !== "darwin") return Promise.resolve(null);
    listen();
    const id = randomUUID();
    return new Promise((ok) => {
      const done = (v) => (clearTimeout(timer), waiting.delete(id), ok(v));
      const timer = setTimeout(done, wait, null);
      waiting.set(id, done);
      sys.postNotification(`${prefix}.request`, { id, do: what }, true);
    });
  };
  return {
    handlers: () => ({
      /** { shortcut } of the running launcher ("" = its shortcut is taken by another app), null = none. */
      "launcher:status": () => request("status"),
      /** Opens the panel (an open one stays open); true = the launcher did. */
      "launcher:open": async () => !!(await request("open")),
    }),
  };
}

const CALL = "dev.mosesgdev.jeff.call";
const ASKS = ["status", "start", "hangup", "toggle"];

/**
 * The way back: the launcher's "Jeff anrufen" / "Auflegen" and its shortcut (mac/, Platform/CallLink.swift). A notification
 * for the same reason: a web page can open jeff:// links but cannot post one, so no page can start a call and open the
 * microphone. `on()`: a call runs; `run(what)`: does it. Every request is answered with the state; a repeated one (the
 * launcher asks again while Jeff starts) runs once.
 */
function callLink(sys, { on, run, prefix = CALL }) {
  const done = [];
  const tell = (info) => sys.postNotification(`${prefix}.state`, info, true);
  if (process.platform === "darwin")
    sys.subscribeNotification(`${prefix}.request`, (_event, info) => {
      const id = info?.id;
      const what = info?.do;
      if (typeof id !== "string" || !ASKS.includes(what)) return;
      if (what !== "status" && !done.includes(id)) {
        done.push(id);
        if (done.length > 20) done.shift();
        // "start" during a call and "hangup" without one change nothing.
        if (what === "toggle" || (what === "start") !== on()) run(what === "toggle" ? (on() ? "hangup" : "start") : what);
      }
      tell({ id, on: on() });
    });
  return { changed: () => process.platform === "darwin" && tell({ id: "", on: on() }) };
}

module.exports = { launcherLink, callLink };

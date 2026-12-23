// The way from Jeff's window to the native Mac launcher (mac/, Platform/ShellLink.swift): a distributed notification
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

module.exports = { launcherLink };

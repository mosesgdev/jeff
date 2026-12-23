const { test } = require("node:test");
const assert = require("node:assert/strict");
const { launcherLink } = require("./launcher.cjs");

/** macOS' notification centre, with or without a launcher that answers. */
function center(answer) {
  const subs = {};
  const posted = [];
  return {
    posted,
    subscribeNotification: (name, fn) => ((subs[name] = fn), 1),
    postNotification: (name, info, now) => {
      posted.push([name, info.do, now]);
      const a = answer?.(info);
      if (a) setTimeout(() => subs["t.answer"]("t.answer", a), 1);
    },
  };
}
const link = (sys) => launcherLink(sys, { prefix: "t", wait: 40 }).handlers();

test("the launcher answers: it opened, and its shortcut is known", { skip: process.platform !== "darwin" }, async () => {
  const sys = center((i) => ({ id: i.id, shortcut: "⌘Space" }));
  const h = link(sys);
  assert.deepEqual(await h["launcher:status"](), { shortcut: "⌘Space" });
  assert.equal(await h["launcher:open"](), true);
  assert.deepEqual(sys.posted, [["t.request", "status", true], ["t.request", "open", true]], "delivered at once, also to an app in the background");
});

test("no launcher, an old one, or an answer to someone else: null / false", async () => {
  for (const sys of [center(), center(() => ({ id: "other", shortcut: "⌘Space" }))]) {
    const h = link(sys);
    assert.equal(await h["launcher:status"](), null);
    assert.equal(await h["launcher:open"](), false);
  }
});

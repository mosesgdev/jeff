// The one live stream from the server (/api/live). Modules subscribe by event type prefix.
// EventSource reconnects by itself (and we rebuild a dead or closed stream, see below); listeners of "live.open" hear every (re)connect so they can
// reload what they show.

export type LiveEvent = { t: string; [k: string]: any };
type Fn = (e: LiveEvent) => void;

const fns = new Map<string, Set<Fn>>();
let es: EventSource | null = null;
let online = false;
const statusFns = new Set<(on: boolean) => void>();

// State a fresh connection sends in its hello that a module may subscribe to only after it arrived: the last one
// is kept and handed to a late subscriber (onLive with `last`).
const KEEP = new Set(["session.list"]);
const kept = new Map<string, LiveEvent>();
function emit(e: LiveEvent) {
  if (KEEP.has(e.t)) kept.set(e.t, e);
  for (const [prefix, set] of fns) if (e.t === prefix || e.t.startsWith(prefix + ".")) set.forEach((f) => f(e));
}

// The build this page runs. A different one in hello (server restarted after a deploy) or app.build
// (rebuilt in place) means the code changed: reload so the window always shows the latest.
let build: string | null = null;
function checkBuild(b: unknown) {
  if (typeof b !== "string" || !b) return;
  if (build && b !== build) {
    if (held) late = true;
    else location.reload();
  }
  build = b;
}
// A call with Jeff (gptlive.ts) would end with the page: a new build waits until Alex has hung up.
let held = false;
let late = false;
export function holdReload(on: boolean) {
  held = on;
  if (!on && late) location.reload();
}

// The bundle this page runs (index-….js), sent along so the server can list which window runs which build.
const asset = (() => {
  try {
    return /\/assets\/(index-[\w-]+\.js)/.exec(new URL(import.meta.url).pathname)?.[1] ?? "";
  } catch {
    return "";
  }
})();

// A deploy must reach every open window (Alex, 20 Dec: the Mac app kept an old build after a deploy). The stream
// alone is not enough: after the Mac sleeps or the tunnel is rebuilt it can stay half-open and silent, and after an
// error answer EventSource gives up (CLOSED) for good. So: the server pings every 25 s; 70 s without anything means
// the stream is dead and it is rebuilt; a CLOSED one is rebuilt too; and the build is also checked by plain GET
// when the window comes to the front and every 3 minutes.
let lastHeard = Date.now();
let retry: ReturnType<typeof setTimeout> | undefined;
function restart(delay: number) {
  es?.close();
  es = null;
  clearTimeout(retry);
  retry = setTimeout(connect, delay);
}
setInterval(() => {
  if (es && Date.now() - lastHeard > 70_000) restart(0);
}, 15_000);
const pollBuild = () =>
  void fetch("/api/build", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => d && checkBuild(d.build))
    .catch(() => {});
if (typeof window !== "undefined") {
  setInterval(pollBuild, 3 * 60_000);
  window.addEventListener("focus", pollBuild);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && pollBuild());
}

function connect() {
  if (es) return;
  lastHeard = Date.now();
  es = new EventSource("/api/live" + (asset ? `?a=${asset}` : ""));
  es.onopen = () => {
    online = true;
    lastHeard = Date.now();
    statusFns.forEach((f) => f(true));
  };
  es.onmessage = (m) => {
    lastHeard = Date.now();
    try {
      const e = JSON.parse(m.data) as LiveEvent;
      if (e.t === "hello" || e.t === "app.build") checkBuild(e.build);
      if (e.t === "hello") emit({ t: "live.open" });
      emit(e);
    } catch {
      /* not ours */
    }
  };
  es.onerror = () => {
    if (online) statusFns.forEach((f) => f(false));
    online = false;
    // EventSource retries a network error by itself, but not an error answer (CLOSED): then we do, a little later.
    if (es?.readyState === EventSource.CLOSED) restart(3000);
  };
}

/** `prefix` "buzz" hears buzz.msg, buzz.react …; "buzz.msg" only that one. `last`: also the last one already
 *  received (only for the types in KEEP). */
export function onLive(prefix: string, fn: Fn, last = false) {
  connect();
  if (!fns.has(prefix)) fns.set(prefix, new Set());
  fns.get(prefix)!.add(fn);
  const had = last ? kept.get(prefix) : undefined;
  if (had) queueMicrotask(() => fn(had));
  return () => void fns.get(prefix)?.delete(fn);
}

connect();

export function onLiveStatus(fn: (on: boolean) => void) {
  connect();
  statusFns.add(fn);
  return () => void statusFns.delete(fn);
}
export const liveOnline = () => online;

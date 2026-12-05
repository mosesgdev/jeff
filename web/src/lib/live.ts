// The one live stream from the server (/api/live). Modules subscribe by event type prefix.
// EventSource reconnects by itself; listeners of "live.open" hear every (re)connect so they can
// reload what they show.

export type LiveEvent = { t: string; [k: string]: any };
type Fn = (e: LiveEvent) => void;

const fns = new Map<string, Set<Fn>>();
let es: EventSource | null = null;
let online = false;
const statusFns = new Set<(on: boolean) => void>();

function emit(e: LiveEvent) {
  for (const [prefix, set] of fns) if (e.t === prefix || e.t.startsWith(prefix + ".")) set.forEach((f) => f(e));
}

// The build this page runs. A different one in hello (server restarted after a deploy) or app.build
// (rebuilt in place) means the code changed: reload so the window always shows the latest.
let build: string | null = null;
function checkBuild(b: unknown) {
  if (typeof b !== "string" || !b) return;
  if (build && b !== build) location.reload();
  build = b;
}

function connect() {
  if (es) return;
  es = new EventSource("/api/live");
  es.onopen = () => {
    online = true;
    statusFns.forEach((f) => f(true));
  };
  es.onmessage = (m) => {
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
  };
}

/** `prefix` "buzz" hears buzz.msg, buzz.react …; "buzz.msg" only that one. */
export function onLive(prefix: string, fn: Fn) {
  connect();
  if (!fns.has(prefix)) fns.set(prefix, new Set());
  fns.get(prefix)!.add(fn);
  return () => void fns.get(prefix)?.delete(fn);
}

connect();

export function onLiveStatus(fn: (on: boolean) => void) {
  connect();
  statusFns.add(fn);
  return () => void statusFns.delete(fn);
}
export const liveOnline = () => online;

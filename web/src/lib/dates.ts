// One short date for every list and time column in the app (DESIGN.md "One right edge"): "08.12.", with a
// two-digit year only for another year ("08.12.25"). Numeric and always the same width, so it fits the time column
// and reads the same in the Bereich list, the side column, Buzz, Mail and the iPhone app (`shortTime` in
// ios/Jeff/Design/Theme.swift, "dd.MM.").
const two = (n: number) => String(n).padStart(2, "0");
export function shortDate(ms: number, now = Date.now()) {
  const d = new Date(ms);
  const day = `${two(d.getDate())}.${two(d.getMonth() + 1)}.`;
  return d.getFullYear() === new Date(now).getFullYear() ? day : `${day}${String(d.getFullYear()).slice(-2)}`;
}

// German date/time formatting with one Intl formatter per option set. `toLocale…String` builds a new formatter on
// every call, which cost the session side column over 100 ms per streamed answer (docs/perf.md).
const formatters = new Map<string, Intl.DateTimeFormat>();
let custom: ((d: Date, opts: Intl.DateTimeFormatOptions) => string) | null = null;
/** Elyx renders in UTC and English; its root formats Berlin time in German itself (web/src/elyx/Root.tsx). */
export const _setDeFormat = (f: typeof custom) => void (custom = f);
export function deFormat(d: Date | number, opts: Intl.DateTimeFormatOptions) {
  if (custom) return custom(new Date(d), opts);
  const k = JSON.stringify(opts);
  let f = formatters.get(k);
  if (!f) formatters.set(k, (f = new Intl.DateTimeFormat("de-DE", opts)));
  return f.format(d);
}

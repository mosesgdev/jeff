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

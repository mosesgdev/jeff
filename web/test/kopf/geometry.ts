// The geometry of a session's head, read in the page (page.evaluate): used by web/test/kopf.browser.test.ts and by the
// UX-Rundgang (ux-tour/tour.ts). Self-contained: it runs in the browser, nothing from outside is in reach.
export type HeadGeometry = { width: number; fit: string; title: number; items: string[]; bad: string[] };

/** What is wrong with the head: something past the chat column's inner edge, two controls on each other, a button whose
 *  middle is not its own, two hit areas that overlap, a control that is not 28px tall. Null: no head to see. */
export function headGeometry(): HeadGeometry | null {
  const hi = document.querySelector<HTMLElement>(".rd-ses-hi");
  if (!hi || !hi.getClientRects().length) return null;
  const row = hi.getBoundingClientRect();
  const col = hi.closest(".rd-ses-c")!.getBoundingClientRect();
  const right = Math.min(row.right, col.right);
  const shown = (e: Element) => e.getClientRects().length > 0 && e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== "hidden";
  const name = (e: Element) => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 28) || e.className;
  const parts = [...hi.querySelectorAll<HTMLElement>(":scope > *, :scope > .rd-bar-end > *, :scope > .rd-coord-h > *, :scope > .rd-coord-h > .rd-bar-end > *")].filter((e) => shown(e) && !e.matches(".rd-bar-sp, .rd-bar-end, .rd-coord-h, .rd-ctxm"));
  const bad: string[] = [];
  const px = (n: number) => Math.round(n * 10) / 10;
  for (const e of parts) {
    const r = e.getBoundingClientRect();
    if (r.right > right + 0.5) bad.push(`${name(e)}: ragt ${px(r.right - right)}px über die Innenkante`);
    if (r.left < row.left - 0.5) bad.push(`${name(e)}: ragt ${px(row.left - r.left)}px links hinaus`);
  }
  const cross = (a: DOMRect | Box, b: DOMRect | Box) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
  type Box = { left: number; right: number; top: number; bottom: number };
  parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => cross(a.getBoundingClientRect(), b.getBoundingClientRect()) && bad.push(`${name(a)} liegt auf ${name(b)}`)));
  const btns = [...hi.querySelectorAll<HTMLElement>("button")].filter(shown);
  // A sheet over the chat (narrow windows) covers the head on purpose.
  const pane = document.querySelector(".rd-ses-row > .rd-pane:not([hidden])");
  const sheet = !!pane && getComputedStyle(pane).position === "absolute";
  const area = (e: HTMLElement): Box => {
    const r = e.getBoundingClientRect();
    const o: Box = { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    for (const p of ["::before", "::after"]) {
      const c = getComputedStyle(e, p);
      if (c.content === "none" || c.content === "normal" || c.position !== "absolute" || c.pointerEvents === "none") continue;
      const v = (x: string) => parseFloat(x) || 0;
      o.left = Math.min(o.left, r.left + v(c.left));
      o.right = Math.max(o.right, r.right - v(c.right));
      o.top = Math.min(o.top, r.top + v(c.top));
      o.bottom = Math.max(o.bottom, r.bottom - v(c.bottom));
    }
    return o;
  };
  for (const [i, b] of btns.entries()) {
    const r = b.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!sheet && hit?.closest("button") !== b) bad.push(`${name(b)}: Mitte trifft ${hit ? name(hit.closest("button") ?? hit) : "nichts"}`);
    if (parts.includes(b) && Math.abs(b.offsetHeight - 28) > 0.5) bad.push(`${name(b)}: ${b.offsetHeight}px hoch statt 28`);
    for (const c of btns.slice(i + 1)) if (cross(area(b), area(c))) bad.push(`Trefferflächen: ${name(b)} und ${name(c)}`);
  }
  const t = hi.querySelector(".rd-ses-t")?.getBoundingClientRect();
  return { width: Math.round(col.width), fit: hi.dataset.fit ?? "", title: Math.round(t?.width ?? 0), items: parts.map((e) => `${name(e)}:${Math.round(e.getBoundingClientRect().width)}`), bad: [...new Set(bad)] };
}

export type LaneGeometry = { room: number; width: number; left: number; right: number; bad: string[] };
/** The text column of every conversation on screen (the session's, a side question's beside it): messages, status row and
 *  composer stand centred in their column (2px), share both edges (1px) and are min(560px, the room) wide (DESIGN.md
 *  "Nebenbereich"). Self-contained like headGeometry. The first entry is the session's own. */
export function laneGeometry(): LaneGeometry[] {
  const px = (n: number) => Math.round(n * 10) / 10;
  return [...document.querySelectorAll<HTMLElement>(".rd-ses-c")].filter((c) => c.getClientRects().length).map((c) => {
    const cs = getComputedStyle(c);
    const r = c.getBoundingClientRect();
    const l = r.left + parseFloat(cs.paddingLeft);
    const e = r.right - parseFloat(cs.paddingRight);
    const bad: string[] = [];
    const lanes = ["rd-chat", "rd-dock", "rd-scomp"].map((k) => ({ k, r: c.querySelector(`.${k}`)?.getBoundingClientRect() }));
    const chat = lanes[0].r;
    const want = Math.min(560, e - l);
    for (const { k, r: b } of lanes) {
      if (!b || !chat) { bad.push(`${k} fehlt`); continue; }
      if (Math.abs(b.left - l - (e - b.right)) > 2) bad.push(`${k} nicht mittig: links ${px(b.left - l)}px, rechts ${px(e - b.right)}px`);
      if (Math.abs(b.left - chat.left) > 1 || Math.abs(b.right - chat.right) > 1) bad.push(`${k} hat andere Kanten: ${px(b.left)}–${px(b.right)} statt ${px(chat.left)}–${px(chat.right)}`);
      if (Math.abs(b.width - want) > 1) bad.push(`${k} ist ${px(b.width)}px breit statt ${px(want)}px`);
    }
    return { room: px(e - l), width: px(chat?.width ?? 0), left: px((chat?.left ?? l) - l), right: px(e - (chat?.right ?? e)), bad };
  });
}

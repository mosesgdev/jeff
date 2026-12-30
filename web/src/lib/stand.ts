// Where a chat stands (Alex, 28 and 29 Dec: "mitten im Arbeiten scrollt der Chat hoch"). One place decides for the
// session chats, Buzz and WhatsApp, by the iPhone's rules (ios/Jeff/Core/ChatFollow.swift); nothing else scrolls a
// transcript:
//
// - At the end it follows the end, whatever grows or folds.
// - Who scrolled up keeps his line: the paragraphs he sees are noted with their place in the window, and after every
//   change of the page the first one still there stands where it stood, before the frame is painted. A paragraph drawn
//   anew (the history was read again) is found by its words. The browser's own anchoring does neither.
// - Where the page gets too short to hold the line, empty room stands in at that edge and goes as the page fills up.
// - Only Alex changes this: his scrolling, opening something in the text, sending a message, the button to the end.

/** Within this of the end the chat follows again. Small, so a slow trackpad scroll upward is not pulled back. */
export const NEAR = 16;
/** Input this long ago still moves the page (ms): a step of the wheel glides, a busy page is late. */
const HAND = 1000;
/** After a change the noted lines stay for this long, then anew from what is in view (ms). */
const CALM = 400;

/** A line he sees: its element, its words (to find it again) and how far under the window's top it stands. */
type Line = { el: HTMLElement | null; tag: string; words: string; y: number; out?: boolean };
/** A place to come back to (the page was left): the same without the elements. */
export type Spot = Line[];

const INLINE = new Set(["A", "B", "BR", "CODE", "DEL", "EM", "I", "S", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TIME", "svg"]);
const WHOLE = new Set(["P", "H1", "H2", "H3", "H4", "H5", "H6", "PRE", "BUTTON", "TR", "IMG", "VIDEO", "IFRAME", "CANVAS", "SUMMARY"]);
const PROSE = new Set(["P", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "PRE", "TR"]);
const isLine = (el: Element) => WHOLE.has(el.tagName) || ![...el.children].some((c) => !INLINE.has(c.tagName));
const wordsOf = (el: HTMLElement) => (el.textContent || (el as HTMLImageElement).currentSrc || (el as HTMLImageElement).src || "").slice(0, 60);
/** The text may have grown (it streams), never changed. */
const says = (el: HTMLElement, words: string) => !!words && wordsOf(el).startsWith(words.slice(0, 40));

export class Stand {
  follows = true;
  /** Something else moves the page for now (a jump to a message, older messages being loaded). */
  paused: () => boolean = () => false;
  private box: HTMLElement;
  private held: Line[] = [];
  private last = { top: 0, high: 0, room: 0 };
  /** Empty room held at the edges, and the box's own padding under it. */
  private pad = { top: 0, bottom: 0 };
  private base = { top: 0, bottom: 0 };
  private handAt = -1e9;
  private handUp = false;
  private pressed = false;
  private gliding = 0;
  private calm = 0;
  private opened: { el: Element; timer: number } | null = null;
  private off: (() => void)[] = [];

  /** `rests`: scrolled up at the very top of a list that fits its box, it stays there when the box gets lower (Buzz). */
  constructor(box: HTMLElement, rests = false) {
    this.box = box;
    const was = box.style.overflowAnchor;
    box.style.overflowAnchor = "none";
    const ro = new ResizeObserver(() => this.changed());
    // Not the content box: the room held in the padding is this one's own doing.
    ro.observe(box, { box: "border-box" });
    const seen = new WeakSet<Element>();
    const watch = () => {
      for (const c of box.children) if (!seen.has(c)) (seen.add(c), ro.observe(c));
    };
    watch();
    // At the end the ResizeObserver is enough (after layout, no forced one per streamed delta, docs/perf.md). His line is
    // put back at once: a later scroll event has to tell his own move from the page's.
    const mo = new MutationObserver(() => (watch(), !this.follows && this.changed()));
    mo.observe(box, { childList: true, characterData: true, subtree: true });
    const on = (type: string, f: (e: any) => void, capture = false) => {
      box.addEventListener(type, f, { passive: true, capture });
      this.off.push(() => box.removeEventListener(type, f, { capture }));
    };
    const hand = (up: boolean) => ((this.handAt = performance.now()), (this.handUp = up));
    on("scroll", () => this.scrolled());
    on("wheel", (e: WheelEvent) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || !e.deltaY) return;
      hand(e.deltaY < 0);
      if (rests && e.deltaY < 0 && this.follows && box.scrollTop <= 0) this.stay();
      // At the very end a wheel down moves nothing, so no scroll event would tell.
      if (e.deltaY > 0 && !this.follows) this.reached();
    });
    on("touchmove", () => hand(true));
    on("keydown", (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.("textarea, input, select, [contenteditable]")) return;
      if (["ArrowUp", "PageUp", "Home"].includes(e.key) || (e.key === " " && e.shiftKey)) hand(true);
      else if (["ArrowDown", "PageDown", "End", " "].includes(e.key)) (hand(false), !this.follows && this.reached());
    });
    // The scrollbar, or text selected past the edge.
    on("pointerdown", () => (this.pressed = true));
    const up = () => (this.pressed = false);
    for (const t of ["pointerup", "pointercancel"]) (window.addEventListener(t, up), this.off.push(() => window.removeEventListener(t, up)));
    on("click", (e: MouseEvent) => {
      const el = (e.target as Element).closest?.("[aria-expanded]:not([aria-haspopup]), summary");
      if (el && box.contains(el)) this.reads(el as HTMLElement);
    }, true);
    this.off.push(() => (ro.disconnect(), mo.disconnect(), clearTimeout(this.calm), clearTimeout(this.gliding), clearTimeout(this.opened?.timer), (box.style.overflowAnchor = was), this.setPad(0, 0)));
    const css = getComputedStyle(box);
    this.base = { top: parseFloat(css.paddingTop) || 0, bottom: parseFloat(css.paddingBottom) || 0 };
    this.settle();
  }
  end() {
    for (const f of this.off) f();
    this.off = [];
  }

  // ---- what Alex does ----

  toEnd(smooth = false) {
    this.follows = true;
    this.held = [];
    clearTimeout(this.gliding);
    this.gliding = 0;
    const { box } = this;
    if (smooth && this.gap() > 1) {
      this.gliding = window.setTimeout(() => ((this.gliding = 0), this.settle()), 1200);
      box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
    } else {
      this.setPad(0, 0);
      this.settle();
    }
  }
  /** Stops following where the page stands now. */
  stay() {
    this.follows = false;
    this.hold();
    this.note();
  }
  /** He opened (or closed) something in the text: it stays under the pointer. Closed again at the end, it follows on. */
  private reads(el: HTMLElement) {
    const back = this.follows || !!this.opened;
    this.stay();
    this.held.unshift({ el, tag: el.tagName, words: "", y: this.at(el) });
    clearTimeout(this.opened?.timer);
    this.opened = back ? { el, timer: window.setTimeout(() => this.closed(), CALM) } : null;
  }
  private closed() {
    const o = this.opened;
    if (!o || this.follows) return void (this.opened = null);
    if (o.el.isConnected && o.el.getAttribute("aria-expanded") === "true" && this.gap() > NEAR) return;
    this.opened = null;
    if (this.gap() <= NEAR) this.toEnd();
  }
  private reached() {
    if (this.gap() > NEAR) return;
    this.follows = true;
    this.held = [];
    this.opened = null;
    this.settle();
  }
  private scrolled() {
    const { box, last } = this;
    const by = box.scrollTop - last.top;
    const same = box.scrollHeight === last.high && box.clientHeight === last.room;
    if (Math.abs(by) < 0.5 && same) return;
    const hand = this.pressed || performance.now() - this.handAt < HAND;
    if (this.paused()) return this.note();
    if (this.follows) {
      if (by < -0.5 && this.gap() > 1 && (same || (hand && (this.handUp || this.pressed)))) {
        clearTimeout(this.gliding);
        this.gliding = 0;
        this.stay();
      } else if (this.gliding) {
        if (this.gap() <= 1) (clearTimeout(this.gliding), (this.gliding = 0));
        this.note();
      } else this.settle();
      return;
    }
    // His move goes along with the line; what the page did meanwhile does not.
    if (same || hand) for (const h of this.held) h.y -= by;
    this.settle(true);
    if (!same && !hand) return;
    if (by > 0 && this.gap() <= NEAR) return this.reached();
    this.trim();
    this.hold();
  }

  // ---- what the page does ----

  private changed() {
    if (this.gliding && this.gap() > 1) this.toEnd();
    this.settle();
    if (this.opened && this.opened.el.getAttribute("aria-expanded") !== "true") this.closed();
  }

  /** The page as it has to stand now: at the end, or with his line where it was. `moving`: he scrolls it out of the
   *  window himself. */
  settle(moving = false) {
    const { box } = this;
    if (this.paused() || this.gliding || !box.clientHeight) return this.note();
    if (this.follows) {
      // Room he came to the end with fills up first, then the end is followed.
      if (this.pad.bottom || this.pad.top) this.trim();
      if (!this.pad.bottom) this.to(box.scrollHeight - box.clientHeight);
      return this.note();
    }
    if (!this.held.length) return this.note();
    const n = this.held.findIndex((h) => this.there(h));
    if (n >= 0) {
      const h = this.held[n], el = h.el!;
      // A line outside the window stands in only when all he saw is gone; it comes into view then.
      const y = !moving && (h.out || h.y + el.offsetHeight < NEAR) ? this.base.top : h.y;
      this.line(box.scrollTop + this.at(el) - y);
    }
    if (n) {
      clearTimeout(this.calm);
      this.calm = window.setTimeout(() => !this.follows && !this.paused() && this.hold(), CALM);
    }
    this.note();
  }
  /** Scrolls to `y` (with the room held now), taking or giving back room at the edges. */
  private line(y: number) {
    const { box, pad } = this;
    const page = box.scrollHeight - pad.top - pad.bottom;
    const own = y - pad.top;
    const top = Math.max(0, -own), bottom = Math.max(0, own - Math.max(0, page - box.clientHeight));
    this.setPad(top, bottom);
    this.to(own + top);
  }
  /** Gives back the room that is out of sight. */
  private trim() {
    const { box, pad } = this;
    if (!pad.top && !pad.bottom) return;
    const at = box.scrollTop, end = box.scrollHeight - pad.bottom;
    const cut = at >= pad.top ? pad.top : 0;
    this.setPad(pad.top - cut, Math.min(pad.bottom, Math.max(0, at + box.clientHeight - end)));
    this.to(at - cut);
    this.note();
  }
  private setPad(top: number, bottom: number) {
    // A box as high as its content (Buzz's sheet) would grow with the room and squeeze what stands under it.
    if ((top || bottom) && getComputedStyle(this.box).flexBasis === "auto") top = bottom = 0;
    const s = this.box.style;
    if (Math.abs(top - this.pad.top) > 0.5 || (!top && this.pad.top)) s.paddingTop = (this.pad.top = top) ? `${this.base.top + top}px` : "";
    if (Math.abs(bottom - this.pad.bottom) > 0.5 || (!bottom && this.pad.bottom)) s.paddingBottom = (this.pad.bottom = bottom) ? `${this.base.bottom + bottom}px` : "";
  }
  private to(y: number) {
    if (Math.abs(this.box.scrollTop - y) > 0.5) this.box.scrollTop = y;
  }
  private note() {
    this.last = { top: this.box.scrollTop, high: this.box.scrollHeight, room: this.box.clientHeight };
  }
  /** How far the page's own end is under the window (below 0: empty room shows). */
  gap() {
    const { box } = this;
    return box.scrollHeight - this.pad.bottom - box.scrollTop - box.clientHeight;
  }

  // ---- the lines ----

  private at(el: Element) {
    return el.getBoundingClientRect().top - this.box.getBoundingClientRect().top;
  }
  /** The noted line on the page as it is now; one drawn anew is looked up by its words. */
  private there(h: Line): boolean {
    if (h.el?.isConnected && this.box.contains(h.el) && h.el.offsetHeight && (!h.words || says(h.el, h.words))) return true;
    // Only real text proves anything; a box around it, a time or a mark does not.
    if (!PROSE.has(h.tag) && h.tag !== "BUTTON") return false;
    if (h.words.trim().length < 12) return false;
    const same = [...this.box.querySelectorAll<HTMLElement>(h.tag)].filter((e) => says(e, h.words) && e.offsetHeight);
    // The same words more than once ("ok", a repeated step) prove nothing.
    if (same.length !== 1) return false;
    h.el = same[0];
    return true;
  }
  /** Notes what he sees: the lines that begin in the window from the top, then one that began above it, then the
   *  nearest ones outside, for when all he saw is gone. */
  private hold() {
    clearTimeout(this.calm);
    const { box } = this;
    const b = box.getBoundingClientRect();
    if (!b.height) return;
    const on: Line[] = [], over: Line[] = [], out: { el: HTMLElement; y: number }[] = [];
    const line = (el: HTMLElement, y: number): Line => ({ el, tag: el.tagName, words: isLine(el) ? wordsOf(el) : "", y });
    const look = (host: Element) => {
      for (const c of host.children) {
        if (!(c instanceof HTMLElement)) continue;
        const r = c.getBoundingClientRect();
        if (!r.height) continue;
        const y = r.top - b.top;
        if (r.bottom <= b.top || r.top >= b.bottom) {
          out.push({ el: c, y });
          continue;
        }
        if (getComputedStyle(c).position === "sticky") continue;
        if (isLine(c)) (y >= 0 ? on : over).push(line(c, y));
        else {
          look(c);
          if (y < 0) over.push(line(c, y));
        }
      }
    };
    look(box);
    const near = (l: { y: number }) => (l.y < 0 ? -l.y : l.y - b.height);
    out.sort((x, y) => near(x) - near(y));
    // a block that began above the window: the innermost first
    // Prose first: a picture that still loads grows, and holding it, a name or a step above it would push away what he reads.
    const bare = (l: Line) => +!(PROSE.has(l.tag) && l.words.trim().length >= 12);
    this.held = [...on.sort((x, y) => bare(x) - bare(y) || x.y - y.y), ...over, ...out.slice(0, 6).map((l) => ({ ...line(l.el, l.y), out: true }))];
  }

  // ---- leaving and coming back ----

  /** Where he stands, to come back to; null at the end. */
  spot(): Spot | null {
    return this.follows || !this.held.length ? null : this.held.map((h) => ({ ...h, el: null }));
  }
  /** Back to where he stood; false when none of it is there any more. */
  back(spot: Spot): boolean {
    const held = spot.map((h) => ({ ...h }));
    if (!held.some((h) => this.there(h))) return false;
    this.follows = false;
    this.held = held;
    this.settle();
    return true;
  }
}

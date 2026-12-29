// The Nebenbereich beside a session (Alex, 21 Dec, "wie T3"; DESIGN.md "Nebenbereich"): one area to the right of the
// chat with a switch, Unter-Sessions · Browser · Terminal (a document or a side question join it while they exist),
// one section at a time. It opens only when asked and closing only hides it: the browser keeps its tab and the
// terminal keeps running while the session is open. Browser-Vollbild (⌘⇧↩, the head's switch): the pane takes the
// whole content area, the chat hides (CSS, still mounted: drafts stay).
//
// The browser is Jeff's own Chromium (app/browser.cjs): the pane opens a tab there and reports where its
// page area is, exactly like the Browser page does. "Im Browser öffnen" hands the tab over to the Browser
// page. Annotate mode (⌘D, the pick icon; app/annotate.cjs): Alex points at an element or drags out an area in
// the page, writes a note in the quote popover, and it goes into the session's composer as a quote with a
// picture (lib/pick.ts). While the note is written the page shows as a still picture: the native view would
// cover the popover. Every other app overlay over the page (menus, dialogs, tooltips) gets the same through
// nativeView.ts, which also keeps the view on its box through every move. Device sizes (lib/viewport.ts, ⌃1–⌃4, native menu): Laptop, Tablet or Mobil render at that CSS
// size, scaled down to the pane under a label; the choice is kept per session and reset when the tab leaves the pane. The terminal is a real shell over /api/term (server/term): xterm.js here, a pty there.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { get, shell, type BrowserTab, type RawPick } from "../../lib/api.ts";
import { endMark } from "../../lib/mark.ts";
import { pickQuote } from "../../lib/pick.ts";
import { DEVICE_ORDER, deviceKey, deviceName, fitDevice, isDevice, toStage, type DeviceId, type Fit } from "../../lib/viewport.ts";
import { offerPick, useOffer } from "../../lib/quotes.ts";
import { Button, Icon, IconButton, OnePasswordLogo, cx, type IconName } from "../ui.tsx";
import { openOnePassword, useOnePassword } from "./onePassword.ts";
import { DRAG_EVENT, announcePane, dragDivider, saveWidth, savedWidth } from "../grip.ts";
import { terminalInput } from "../../lib/shellcmd.ts";
import { followBox, usePaneCover } from "../nativeView.ts";
import type { DocRef } from "./chat/Rich.tsx";
import { DocView } from "./DocView.tsx";
import { claimSide } from "../sideButton.ts";
import { SECTIONS, SECTION_KEYS, SECTION_NAMES, escStep, hide, isFullKey, loadPane, savePane, sectionKey, showSection, shut, toggleFull, toggleSection, type PaneKind, type PaneState, type Section } from "../../lib/paneState.ts";

export type { PaneKind, PaneState } from "../../lib/paneState.ts";

/** Opening a side question from elsewhere (its row under the session in a list): its parent shows it in the
 *  area, now if it is open, else when it opens (once: this is Alex's click, not a state that comes back). */
const BTW_EVENT = "jeff:btw";
const asked = new Map<string, PaneKind>();
export function openBtwOf(parent: string, btw: string) {
  savePane(parent, { ...loadPane(parent), btw });
  asked.set(parent, "session");
  window.dispatchEvent(new CustomEvent(BTW_EVENT, { detail: { parent, btw } }));
}

/** A page opened beside a session from outside its chat (the coordinator's column): its Browser comes forward. */
const URL_EVENT = "jeff:pane-url";
export const openUrlBeside = (sid: string, url: string) => window.dispatchEvent(new CustomEvent(URL_EVENT, { detail: { sid, url } }));

/** The Nebenbereich of one session: what is in it, what is in front (nothing when it is closed), and the moves on it. */
export function usePanes(sid: string) {
  const [p, setP] = useState<PaneState>(() => {
    const p = loadPane(sid);
    const k = asked.get(sid);
    asked.delete(sid);
    return k ? showSection(p, k) : p;
  });
  const set = useCallback((f: (p: PaneState) => PaneState) => setP((cur) => {
    const next = f(cur);
    savePane(sid, next);
    return next;
  }), [sid]);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ parent: string; btw: string }>).detail;
      if (d.parent === sid) (asked.delete(sid), set((c) => ({ ...c, show: "session", btw: d.btw })));
    };
    const onUrl = (e: Event) => {
      const d = (e as CustomEvent<{ sid: string; url: string }>).detail;
      if (d.sid === sid) set((c) => ({ ...c, show: "browser", url: d.url, n: c.n + 1 }));
    };
    window.addEventListener(BTW_EVENT, on);
    window.addEventListener(URL_EVENT, onUrl);
    return () => (window.removeEventListener(BTW_EVENT, on), window.removeEventListener(URL_EVENT, onUrl));
  }, [sid, set]);
  return {
    pane: p,
    /** The side question beside the session: an existing one (its id) or a new one ("", not asked yet). */
    openBtw: useCallback((btw: string) => set((c) => ({ ...c, show: "session", btw })), [set]),
    /** A link from the session, asked for (the Browser section is in front, or "Im Nebenbereich öffnen"): a fresh page. */
    openUrl: useCallback((url: string) => set((c) => ({ ...c, show: "browser", url, n: c.n + 1 })), [set]),
    /** A link clicked while the Browser is not in front: it waits there (⌥⌘B shows it), nothing opens by itself. */
    keepUrl: useCallback((url: string) => set((c) => ({ ...c, url, n: c.n + 1 })), [set]),
    openBrowser: useCallback(() => set((c) => showSection(c, "browser")), [set]),
    openTerminal: useCallback(() => set((c) => showSection(c, "terminal")), [set]),
    /** Play on a shell block: the terminal comes forward (opening if needed) and runs the command there. */
    runInTerminal: useCallback((cmd: string) => (set((c) => showSection(c, "terminal")), queueTerminal(sid, cmd)), [set, sid]),
    /** A file from the session, read in the viewer (DocView.tsx). */
    openDoc: useCallback((doc: DocRef) => set((c) => ({ ...c, show: "doc", doc })), [set]),
    /** Brings that section to the front, opening the area if needed (the switch, the menu). */
    open: useCallback((k: PaneKind) => set((c) => showSection(c, k)), [set]),
    /** The hotkeys and the header button: that section, or closed when it is already in front. */
    toggle: useCallback((k: PaneKind) => set((c) => toggleSection(c, k)), [set]),
    /** ×, Esc, a click beside the sheet: the area hides, its contents stay (a terminal keeps running). */
    hide: useCallback(() => set(hide), [set]),
    /** That content ends (a side question dropped or taken over): it goes, the area closes. */
    close: useCallback((k: PaneKind) => set((c) => shut(c, k)), [set]),
    /** Browser-Vollbild (⌘⇧↩): the pane takes the content area, the chat hides. */
    toggleFull: useCallback(() => set(toggleFull), [set]),
    /** The browser pane's device size. */
    setDevice: useCallback((vp: DeviceId) => set((c) => ({ ...c, vp })), [set]),
    /** The browser tab went over to the Browser page. */
    poppedOut: useCallback(() => set((c) => shut(c, "browser")), [set]),
    setUrl: useCallback((url: string) => setP((c) => {
      const next = { ...c, url };
      savePane(sid, next);
      return next;
    }), [sid]),
  };
}

/** Browser-Vollbild's hotkey from the Mac app's menu (app/main.cjs "Browser Vollbild", ⌘⇧↩), which also fires while a
 *  browser tab has the focus. The page sees the key itself when it has the focus; the menu's echo of the same press
 *  is dropped then (DUP ms). The sections' hotkeys (⌥⌘U/B/T) come the same two ways ("side:unter" …). */
const FULL_KEY = "pane-full";
const DUP = 400;

const SECTION_ICON: Record<Section, IconName> = { unter: "branch", browser: "web", terminal: "term" };

/** The Nebenbereich (Alex, 21 Dec, "wie T3"): one area to the right of the chat, in the place of the session's side
 *  column. A switch on top (Unter-Sessions · Browser · Terminal, a document or side question while there is one), one
 *  section at a time, its own close. The Bereich list stays, the chat stands centred in its column (DESIGN.md). It
 *  opens only when asked (switch, ⌥⌘U/B/T, the header button, the menu) and closing only hides it: the page, a running
 *  terminal and the side question stay. Its width is dragged on its left edge and kept for every session (T3: 540px,
 *  at least 360px, the chat keeps 360px). Where that does not fit even with the list folded away, it lies over the chat as a sheet
 *  (views.css); Esc or a click beside it closes it. */
export function SessionPane({ sid, pane, onOpen, onToggle, onHide, onClose, onFull, onUrl, onPopOut, onDevice, onLink, resolve, btw, unter, artifacts }: { /** the session's own artifacts: a tab while there are some */ artifacts?: { count: number; body: React.ReactNode } | null; sid: string; pane: PaneState; onOpen: (k: PaneKind) => void; onToggle: (k: PaneKind) => void; onHide: () => void; onClose: (k: PaneKind) => void; onFull: () => void; onUrl: (u: string) => void; onPopOut: () => void; onDevice?: (d: DeviceId) => void; onLink?: (url: string) => void; resolve?: ((src: string, download?: boolean) => string) | null; btw?: { title: string; body: React.ReactNode } | null; unter: { count: number; busy: number; body: React.ReactNode } }) {
  const box = useRef<HTMLDivElement>(null);
  const hasShell = !!shell();
  // Esc, in this order (lib/paneState.ts escStep): annotate mode ends, then Vollbild, then the area closes, before the
  // thread pane gets it (which would close the session). In the terminal Esc belongs to the shell.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const t = e.target as Element | null;
      const step = escStep(pane, {
        annotating: !!(endMark() ?? endAnnotate),
        inPopover: !!t?.closest?.(".rd-qpop"),
        inTerminal: !!t?.closest?.(".rd-pane-term"),
        // the Bereich list laid over the chat (Split.tsx peek) and the column as a sheet (Side.tsx) take this Esc themselves
        handled: e.defaultPrevented || !!document.querySelector(".rd-split.peek, .rd-side-sheet"),
        inMenu: !!t?.closest?.("[role=menu], [role=dialog]"),
        inFieldOutsidePane: !!t?.closest?.("input, textarea") && !t.closest(".rd-pane"),
      });
      if (!step) return;
      e.preventDefault();
      if (step === "annotate") (endMark() ?? endAnnotate)?.();
      else if (step === "full") onFull();
      else if (step === "close") onHide();
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [pane, onHide, onFull]);
  // ⌥⌘U / ⌥⌘B / ⌥⌘T: that section, or closed when it is in front. From the menu (also while a browser tab has the
  // focus) or the page, the menu's echo of the same press dropped.
  const toggleRef = useRef(onToggle);
  toggleRef.current = onToggle;
  useEffect(() => {
    let at = 0;
    const off = shell()?.onKey((k) => {
      const sec = k.startsWith("side:") ? (k.slice(5) as Section) : null;
      if (sec && SECTIONS.includes(sec) && performance.now() - at > DUP) toggleRef.current(sec);
    });
    const key = (e: KeyboardEvent) => {
      const sec = sectionKey(e);
      if (!sec || e.repeat) return;
      e.preventDefault();
      e.stopPropagation();
      at = performance.now();
      toggleRef.current(sec);
    };
    window.addEventListener("keydown", key, true);
    return () => (off?.(), window.removeEventListener("keydown", key, true));
  }, []);
  // ⌘⇧↩: Vollbild on or off while a pane is open. Captured before the composer (Shift+Enter would add a line there).
  const open = !!pane.show;
  useEffect(() => {
    if (!open) return;
    let at = 0;
    const off = shell()?.onKey((k) => k === FULL_KEY && performance.now() - at > DUP && onFull());
    const key = (e: KeyboardEvent) => {
      if (!isFullKey(e) || e.repeat) return;
      e.preventDefault();
      e.stopPropagation();
      at = performance.now();
      onFull();
    };
    window.addEventListener("keydown", key, true);
    return () => (off?.(), window.removeEventListener("keydown", key, true));
  }, [open, onFull]);
  // The Bereich list beside the session stays for Unter-Sessions and the terminal; it folds away while the browser is in
  // front (Alex, 21 Dec: the page gets all the room, the chat its 360px) and in Vollbild, and comes back after. Only
  // when Alex brings the browser forward himself: nothing in front on entering a session.
  const full = !!pane.show && !!pane.full;
  const fold = full || pane.show === "browser";
  useEffect(() => {
    announcePane(fold);
    return () => announcePane(false);
  }, [fold]);
  // Vollbild: the rail's sidebar button is the way back to the session (sideButton.ts); the pane's own one shows only
  // without a rail.
  const fullRef = useRef(onFull);
  fullRef.current = onFull;
  useEffect(() => (full ? claimSide({ label: "Session einblenden (⌘⇧↩)", rank: 2, run: () => fullRef.current() }) : undefined), [full]);
  // The browser keeps its tab while the area is closed or another section is in front, once it was opened in this visit
  // (a page kept from an earlier visit opens no tab until Alex asks for it).
  const [webLive, setWebLive] = useState(false);
  useEffect(() => void (pane.show === "browser" && setWebLive(true)), [pane.show]);
  useEffect(() => void (!pane.url && setWebLive(false)), [pane.url]);
  // Nothing in it that must keep running: nothing to render while closed.
  if (!pane.show && !pane.term && !(webLive && pane.url)) return null;
  const show = pane.show;
  const tip = pane.full ? "Session einblenden (⌘⇧↩)" : "Vollbild (⌘⇧↩)";
  const fullBtn = show && show !== "unter" && show !== "session" && show !== "artefakte" ? <IconButton icon={pane.full ? "unfull" : "full"} label={tip} on={pane.full} onClick={onFull} /> : null;
  const sections = SECTIONS.filter((k) => k !== "browser" || hasShell);
  return (
    <>
      {show && !pane.full && <div className="rd-pane-scrim" aria-hidden onClick={onHide} />}
      {show && <Grip />}
      <div ref={box} hidden={!show} className={cx("rd-pane", show === "terminal" ? "is-term" : show === "doc" ? "is-doc" : show === "session" ? "is-btw" : show === "unter" || show === "artefakte" ? "is-unter" : "is-web", pane.full && "is-full")} role="complementary" aria-label="Nebenbereich">
        <div className="rd-pane-h nb-head">
          {pane.full && <IconButton icon="rail" className="rd-pane-back rd-list-btn" label="Session einblenden (⌘⇧↩)" onClick={onFull} />}
          <div className={cx("nb-switch", !!artifacts?.count && "many")} role="tablist" aria-label="Nebenbereich">
            {sections.map((k) => (
              <button key={k} type="button" role="tab" aria-selected={show === k} className={cx("nb-sw", show === k && "on")} onClick={() => onOpen(k)} data-tip={`${SECTION_NAMES[k]} · ${SECTION_KEYS[k]}`}>
                <Icon name={SECTION_ICON[k]} size={14} />
                <span className="nb-sw-l">{SECTION_NAMES[k]}</span>
                {k === "unter" && unter.count > 0 && <span className={cx("nb-n", unter.busy > 0 && "busy")} aria-label={unter.busy ? `${unter.busy} arbeiten oder warten` : `${unter.count}`}>{unter.busy || unter.count}</span>}
              </button>
            ))}
            {!!artifacts?.count && (
              <button type="button" role="tab" aria-selected={show === "artefakte"} className={cx("nb-sw", show === "artefakte" && "on")} onClick={() => onOpen("artefakte")} aria-label={`Artefakte, ${artifacts.count}`} data-tip="Artefakte dieser Session">
                <Icon name="doc" size={14} />
                <span className="nb-sw-l">Artefakte</span>
                <span className="nb-n">{artifacts.count}</span>
              </button>
            )}
            {pane.doc && (
              <button type="button" role="tab" aria-selected={show === "doc"} className={cx("nb-sw icon", show === "doc" && "on")} onClick={() => onOpen("doc")} aria-label={`Dokument: ${pane.doc.path.split("/").pop()}`} data-tip={pane.doc.path.split("/").pop() ?? "Dokument"}>
                <Icon name="doc" size={14} />
              </button>
            )}
            {pane.btw !== null && btw && (
              <button type="button" role="tab" aria-selected={show === "session"} className={cx("nb-sw icon", show === "session" && "on")} onClick={() => onOpen("session")} aria-label={`Nebenfrage: ${btw.title}`} data-tip={`Nebenfrage: ${btw.title}`}>
                <Icon name="quote" size={14} />
              </button>
            )}
          </div>
          <span className="rd-sp" />
          {fullBtn}
          <IconButton icon="x" className="nb-x" label="Nebenbereich schließen · Esc" onClick={onHide} />
        </div>
        {show === "unter" && unter.body}
        {show === "artefakte" && artifacts && <div className="nb-body">{artifacts.body}</div>}
        {pane.btw !== null && btw && show === "session" && (
          <>
            <div className="rd-pane-h rd-pane-sub">
              <span className="rd-btw-tag">btw</span>
              <span className="rd-btw-title rd-tr" title={btw.title}>{btw.title}</span>
              {/* a word, not a second ✕ right under the area's: this one takes the side question out of the area */}
              <Button variant="quiet" size="sm" tip="Nebenfrage beenden, sie bleibt unter Unter-Sessions" aria-label="Nebenfrage beenden" onClick={() => onClose("session")}>
                Beenden
              </Button>
            </div>
            {btw.body}
          </>
        )}
        {pane.doc && show === "doc" && <DocView key={pane.doc.src} {...pane.doc} head={null} tools={null} onClose={() => onClose("doc")} onLink={onLink} resolve={resolve} composer={() => composerNear(box.current)} />}
        {pane.url && (show === "browser" || webLive) && <BrowserPane key={pane.n} url={pane.url} hidden={show !== "browser"} wide={pane.full} device={pane.vp} onDevice={onDevice} onUrl={onUrl} onPopOut={onPopOut} />}
        {pane.term && <TerminalPane sid={sid} hidden={show !== "terminal"} />}
      </div>
    </>
  );
}

// ---- divider -----------------------------------------------------------------------------------
// Drag the area's left edge: its width is kept for every session (T3: 540px by default, at least 360px, at most 70% of
// the window, and the chat keeps 360px). A double click goes back to 540px.
// The chat|pane line (Alex, 23 Dec): always dragged, for the browser, the terminal and Unter-Sessions alike. What is kept
// is the chat's width (--nb-chat, views.css): 360px up to the row less 360px of pane; until Alex drags, the chat starts
// at --chat-min (560px where it fits). A double click goes back to that start.
const NB_CHAT = "jeff-nb-chat";
/** The chat column ends this far right of --nb-chat: the divider is 12px with 8px of it lying over the pane. */
const LINE_OFF = 8;
function Grip() {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = el.current?.parentElement;
    const w = savedWidth(NB_CHAT);
    if (row && w) row.style.setProperty("--nb-chat", `${w}px`);
  }, []);
  const down = (e: React.PointerEvent) => {
    const row = el.current?.parentElement;
    if (!row) return;
    const r = row.getBoundingClientRect();
    // where on the divider the pointer took hold: the line keeps that distance to it
    const col = row.querySelector<HTMLElement>(":scope > .rd-ses-col");
    const off = col ? e.clientX - col.getBoundingClientRect().right : 0;
    let w = 0;
    dragDivider(
      e,
      (x) => {
        w = Math.round(Math.max(360, Math.min(x - off - r.left - LINE_OFF, r.width - 372)));
        row.style.setProperty("--nb-chat", `${w}px`);
      },
      () => w && saveWidth(NB_CHAT, w),
    );
  };
  const reset = () => (saveWidth(NB_CHAT, null), el.current?.parentElement?.style.removeProperty("--nb-chat"));
  return <div ref={el} className="rd-grip rd-pane-grip" role="separator" aria-orientation="vertical" aria-label="Breite ziehen (Doppelklick: Standard)" onPointerDown={down} onDoubleClick={reset} />;
}

// ---- browser ---------------------------------------------------------------------------------

/** The browser pane's annotate mode, while it is on: Esc in the app page ends it (not the pane). */
let endAnnotate: (() => void) | null = null;
/** The composer a pick belongs to: the session's, nearest the pane. */
function composerNear(el: HTMLElement | null) {
  for (let n = el; n; n = n.parentElement) {
    const c = n.querySelector<HTMLElement>(".rd-scomp[data-cid]") ?? n.querySelector<HTMLElement>("[data-cid]");
    if (c) return c.dataset.cid ?? "";
  }
  return "";
}

function BrowserPane({ url: start, hidden, wide, device: wanted, onDevice, onUrl, onPopOut }: { url: string; hidden: boolean; wide: boolean; device: DeviceId; onDevice?: (d: DeviceId) => void; onUrl: (u: string) => void; onPopOut: () => void }) {
  const sh = shell();
  const onePw = useOnePassword(sh);
  // Hidden (the area closed or another section in front): the tab stays, its view steps aside, its keys rest.
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  // Device size: only where the shell can emulate one (older shells: always Desktop).
  const canDevice = !!sh?.browser.device && !!onDevice;
  const device: DeviceId = canDevice ? wanted : "desktop";
  const deviceRef = useRef(device);
  deviceRef.current = device;
  // Where the page sits in the stage and its scale (lib/viewport.ts), from the stage's size.
  const [fit, setFit] = useState<Fit | null>(null);
  const fitRef = useRef<Fit | null>(null);
  const [tabs, setTabs] = useState<BrowserTab[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [addr, setAddr] = useState(start);
  const [editing, setEditing] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  // The tabs this pane opened (and any a page in it opened): closed with the pane, unless handed over.
  const own = useRef(new Set<number>());
  const keep = useRef(false);
  const cur = tabs.find((t) => t.id === active && own.current.has(t.id)) ?? null;
  // Annotate mode: on for this tab; `still` is the page as a picture while a pick's popover is open.
  const [ann, setAnn] = useState<number | null>(null);
  const [still, setStill] = useState<string | null>(null);
  const stillRef = useRef<string | null>(null);
  stillRef.current = still;
  const resend = useRef<() => void>(() => {});
  const offer = useOffer();
  // An app overlay (menu, popover, dialog, tooltip) over the stage: the view steps aside, a snapshot stands in.
  const cov = usePaneCover(stage, cur?.id ?? null, () => resend.current());

  useEffect(() => {
    if (!sh) return;
    let live = true;
    const off = sh.browser.onState((s) => {
      if (!live) return;
      // While the pane shows, a newly active tab came from a page in it (target=_blank): it belongs here.
      if (s.active != null && !own.current.has(s.active) && own.current.size && Math.max(...own.current) < s.active) own.current.add(s.active);
      setTabs(s.tabs);
      setActive(s.active);
    });
    sh.browser.open(start).then((id) => {
      if (!live) return void sh.browser.close(id);
      own.current.add(id);
      setActive(id);
    });
    return () => {
      live = false;
      off();
      if (!keep.current) for (const id of own.current) void sh.browser.close(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!editing && cur?.url) setAddr(cur.url);
  }, [cur?.url, editing]);
  useEffect(() => {
    if (cur?.url && /^https?:/.test(cur.url)) onUrl(cur.url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur?.url]);

  // Where the page goes: the shell places the Chromium view exactly over this box.
  useLayoutEffect(() => {
    if (!sh || !stage.current) return;
    const el = stage.current;
    let last = "";
    let dragging = false;
    const send = () => {
      if (dragging) return;
      const r = el.getBoundingClientRect();
      // The device's box in the stage: all of it on Desktop, else centred and scaled under the label.
      const f = fitDevice(r, deviceRef.current);
      if (JSON.stringify(f) !== JSON.stringify(fitRef.current)) ((fitRef.current = f), setFit(f));
      // A still picture stands in for the page (annotate's popover, an app overlay): the view hides meanwhile.
      const b = f && !hiddenRef.current && !stillRef.current && !cov.coverRef.current ? { x: Math.round(r.left) + f.view.x, y: Math.round(r.top) + f.view.y, width: f.view.width, height: f.view.height } : null;
      const k = JSON.stringify(b);
      if (k === last) return;
      last = k;
      sh.browser.setBounds(b);
    };
    send();
    resend.current = () => ((last = ""), send());
    // Every move and resize, the pane's slide-in, dividers, side column and Fokusmodus (nativeView.ts).
    const stop = followBox(el, send);
    const drag = (e: Event) => {
      dragging = (e as CustomEvent<boolean>).detail;
      last = "";
      if (dragging) sh.browser.setBounds(null);
      else send();
    };
    window.addEventListener(DRAG_EVENT, drag);
    // Hide here, in the layout cleanup, after the last send is impossible: before a page mounted in the same
    // commit (the Browser page on "Im Browser öffnen") reports its own bounds in its layout effect.
    return () => {
      stop();
      window.removeEventListener(DRAG_EVENT, drag);
      sh.browser.setBounds(null);
    };
  }, [!!sh]);

  // Another device size, or Vollbild on or off: the view takes its new box in the same commit as the layout (no
  // frame in the old size while the ResizeObserver waits for the next one).
  useLayoutEffect(() => resend.current(), [device, wide, hidden]);
  // The tab in front renders in the device size at the pane's scale (sent again when the scale changes).
  const curId = cur?.id ?? null;
  const fitScale = fit?.device === device ? fit.scale : null;
  useEffect(() => {
    if (!sh?.browser.device || curId === null) return;
    if (device === "desktop") void sh.browser.device(curId, null);
    else if (fitScale !== null) void sh.browser.device(curId, { name: device, scale: fitScale });
  }, [curId, device, fitScale]);

  // Picks and the mode's state from the shell (only this pane's tabs).
  useEffect(() => {
    if (!sh?.browser.onAnnotate) return;
    return sh.browser.onAnnotate((e) => {
      if (!own.current.has(e.tab)) return;
      setAnn((a) => (e.on ? e.tab : a === e.tab ? null : a));
      if (!e.pick || !stage.current) return;
      const p: RawPick = e.pick;
      const r = stage.current.getBoundingClientRect();
      // The pick's rect is in the page's CSS px: in a scaled device view it lands scaled and offset.
      const f = fitRef.current ?? fitDevice(r, "desktop");
      const s = f ? toStage(f, p.rect) : p.rect;
      if (p.frame) {
        stillRef.current = p.frame;
        setStill(p.frame);
        resend.current();
      }
      offerPick(pickQuote(p), { x: r.left + s.x + s.width / 2, y: r.top + s.y, yb: r.top + s.y + s.height }, composerNear(stage.current));
    });
  }, [sh]);
  // The popover closed (collected, sent or dropped): the live page comes back; the mode stays on.
  useEffect(() => {
    if (offer?.pick || !still) return;
    stillRef.current = null;
    setStill(null);
    resend.current();
  }, [offer, still]);
  // Another tab in front, or the pane goes: the mode ends.
  useEffect(() => {
    if (ann !== null && ann !== curId) void sh?.browser.annotate?.(ann, false);
  }, [curId, ann]);
  useEffect(() => () => void (endAnnotate = null), []);
  const toggleAnn = () => {
    if (!cur || !sh?.browser.annotate) return;
    void sh.browser.annotate(cur.id, ann !== cur.id);
  };
  const toggleRef = useRef(toggleAnn);
  toggleRef.current = toggleAnn;
  endAnnotate = ann !== null && sh?.browser.annotate ? () => void sh.browser.annotate!(ann, false) : null;
  const onDeviceRef = useRef(onDevice);
  onDeviceRef.current = canDevice ? onDevice : undefined;
  // ⌘D: from the page (the shell forwards it from the tab) or here in the app page. ⌃1–⌃4 alike: device size.
  useEffect(() => {
    const offKey = sh?.onKey((k) => {
      if (hiddenRef.current) return;
      if (k === "annotate") return void toggleRef.current();
      const d = k.startsWith("device:") ? k.slice(7) : null;
      if (isDevice(d)) onDeviceRef.current?.(d);
    });
    const key = (e: KeyboardEvent) => {
      if (hiddenRef.current) return;
      const d = deviceKey(e);
      if (d && onDeviceRef.current) return void (e.preventDefault(), onDeviceRef.current(d));
      if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey || e.key.toLowerCase() !== "d") return;
      e.preventDefault();
      toggleRef.current();
    };
    window.addEventListener("keydown", key);
    return () => (offKey?.(), window.removeEventListener("keydown", key));
  }, [sh]);

  if (!sh)
    return (
      <div className="rd-pane-body rd-empty">
        <p>Der Browser läuft in der Jeff-App.</p>
      </div>
    );
  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const u = addr.trim();
    if (!u || !cur) return;
    setEditing(false);
    void sh.browser.navigate(cur.id, u);
  };
  const popOut = () => {
    keep.current = true;
    // The Browser page shows the tab as it is: no device size there.
    for (const id of own.current) void sh.browser.device?.(id, null);
    if (cur) void sh.browser.activate(cur.id);
    onPopOut();
  };
  // The native menu (a page menu would sit under the tab's view); without it a click steps to the next size.
  const pickDevice = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!onDevice) return;
    const b = e.currentTarget.getBoundingClientRect();
    if (!sh.browser.deviceMenu) return onDevice(DEVICE_ORDER[(DEVICE_ORDER.indexOf(device) + 1) % DEVICE_ORDER.length]);
    const d = await sh.browser.deviceMenu(device, { x: b.left, y: b.bottom + 4 });
    if (isDevice(d)) onDevice(d);
  };
  return (
    <>
      <form className="rd-pane-h rd-pane-sub" onSubmit={go} hidden={hidden}>
        <IconButton icon="left" label="Zurück" disabled={!cur?.canBack} onClick={() => cur && sh.browser.back(cur.id)} />
        <IconButton icon="right" label="Vor" disabled={!cur?.canForward} onClick={() => cur && sh.browser.forward(cur.id)} />
        <IconButton icon="reload" label="Neu laden" disabled={!cur} onClick={() => cur && sh.browser.reload(cur.id)} />
        <label className="rd-url rd-mono">
          {cur?.favicon ? <img src={cur.favicon} alt="" width={12} height={12} /> : <Icon name="web" size={12} />}
          <input value={addr} onFocus={(e) => (setEditing(true), e.currentTarget.select())} onBlur={() => setEditing(false)} onChange={(e) => setAddr(e.target.value)} placeholder="Adresse oder Suche" aria-label="Adresse" spellCheck={false} />
        </label>
        {canDevice && <IconButton icon="device" label={`Gerätegröße: ${deviceName(device)} (⌃1–⌃4)`} aria-haspopup="menu" on={device !== "desktop"} disabled={!cur} onClick={pickDevice} />}
        {sh.browser.annotate && <IconButton icon="pick" label={ann === cur?.id ? "Annotieren beenden (Esc)" : "Annotieren: Element oder Bereich wählen (⌘D)"} on={!!cur && ann === cur.id} disabled={!cur} onClick={toggleAnn} />}
        {onePw && <IconButton icon={<OnePasswordLogo />} label="1Password" aria-haspopup="dialog" onClick={openOnePassword(sh)} />}
        <IconButton icon="ext" label="Im Browser öffnen" disabled={!cur} onClick={popOut} />
      </form>
      <div ref={stage} hidden={hidden} className={cx("rd-pane-body rd-pane-web", device !== "desktop" && "is-dev")}>
        {!cur && <p className="rd-i3 rd-pane-wait">Lädt …</p>}
        {fit?.label && (
          <>
            <p className="rd-pane-devl" style={{ top: 0, height: fit.view.y }}>{fit.label}</p>
            <div className="rd-pane-dev" style={{ left: fit.view.x - 1, top: fit.view.y - 1, width: fit.view.width + 2, height: fit.view.height + 2 }} aria-hidden />
          </>
        )}
        {(still ?? cov.shot) && fit && <img className={cx("rd-pane-still", !still && "rd-pane-cover")} src={(still ?? cov.shot)!} alt="" style={{ left: fit.view.x, top: fit.view.y, width: fit.view.width, height: fit.view.height }} />}
      </div>
    </>
  );
}

// ---- terminal --------------------------------------------------------------------------------

export type Where = { machine: string; cwd: string | null; how: string };

/** Where a session's terminal opens (GET /api/term/where), asked once per session. */
const whereOf = new Map<string, Promise<Where>>();
export function termWhere(sid: string): Promise<Where> {
  let p = whereOf.get(sid);
  if (!p) {
    p = get<Where>(`/api/term/where?session=${encodeURIComponent(sid)}`);
    p.catch(() => whereOf.delete(sid));
    whereOf.set(sid, p);
  }
  return p;
}

// Play on a shell block (chat/Rich.tsx): the command waits here until the session's terminal is ready (the
// shell drew its prompt), then it is typed in and runs, visible in the pane.
const RUN_EVENT = "jeff:term-run";
const pending = new Map<string, string[]>();
export function queueTerminal(sid: string, cmd: string) {
  pending.set(sid, [...(pending.get(sid) ?? []), cmd]);
  window.dispatchEvent(new CustomEvent(RUN_EVENT, { detail: sid }));
}

const cssVar = (name: string, fallback: string, el?: Element | null) => getComputedStyle(el ?? document.querySelector(".rd") ?? document.body).getPropertyValue(name).trim() || fallback;

// xterm.js is a quarter of the app's code and only the terminal needs it: loaded the first time one opens (docs/perf.md).
let xterm: Promise<{ Terminal: typeof import("@xterm/xterm").Terminal; FitAddon: typeof import("@xterm/addon-fit").FitAddon }> | null = null;
const loadXterm = () =>
  (xterm ??= Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit"), import("@xterm/xterm/css/xterm.css")]).then(
    ([t, f]) => ({ Terminal: t.Terminal, FitAddon: f.FitAddon }),
    (e) => {
      xterm = null; // a failed load (window offline, new build) is tried again next time
      throw e;
    },
  ));

function TerminalPane({ sid, hidden }: { sid: string; hidden: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [where, setWhere] = useState<Where | null>(null);
  const [state, setState] = useState<"connecting" | "open" | "ended">("connecting");
  const [run, setRun] = useState(0);
  const fit = useRef<(() => void) | null>(null);

  useEffect(() => {
    let on = true;
    termWhere(sid).then((w) => on && setWhere((x) => x ?? w), () => {});
    return () => void (on = false);
  }, [sid]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let dead = false;
    let stop = () => {};
    loadXterm().then(({ Terminal, FitAddon }) => {
      if (dead) return;
      const term = new Terminal({
        fontFamily: cssVar("--f-mono", "ui-monospace, Menlo, monospace"),
        fontSize: 12.5,
        lineHeight: 1.2,
        cursorBlink: true,
        allowProposedApi: false,
        scrollback: 5000,
        macOptionIsMeta: true,
        theme: { background: cssVar("--term", "#141414", el), foreground: "#d8d8d8", cursor: "#e8e8e8", selectionBackground: "rgba(255,255,255,0.22)" },
      });
      const fa = new FitAddon();
      term.loadAddon(fa);
      term.open(el);
      setState("connecting");
      const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/term?session=${encodeURIComponent(sid)}`);
      ws.binaryType = "arraybuffer";
      const enc = new TextEncoder();
      const resize = () => {
        if (!el.offsetWidth || !el.offsetHeight) return;
        try {
          fa.fit();
        } catch {
          return;
        }
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: "resize", cols: term.cols, rows: term.rows }));
      };
      fit.current = resize;
      // Commands from Play go in once the shell has drawn its prompt and gone quiet (or after a while).
      let ready = false;
      let quiet: number | undefined;
      const flush = () => {
        const cmds = pending.get(sid);
        if (!ready || ws.readyState !== WebSocket.OPEN || !cmds?.length) return;
        pending.delete(sid);
        for (const c of cmds) ws.send(enc.encode(terminalInput(c, term.modes.bracketedPasteMode)));
        term.scrollToBottom();
        term.focus();
      };
      const settle = (ms: number) => {
        if (ready) return;
        window.clearTimeout(quiet);
        quiet = window.setTimeout(() => ((ready = true), flush()), ms);
      };
      const onRun = (e: Event) => (e as CustomEvent<string>).detail === sid && flush();
      window.addEventListener(RUN_EVENT, onRun);
      ws.onopen = () => (setState("open"), resize(), term.focus(), settle(2500));
      ws.onmessage = (e) => {
        if (typeof e.data === "string") {
          try {
            const m = JSON.parse(e.data);
            if (m.t === "info") setWhere({ machine: m.machine, cwd: m.cwd || null, how: m.how });
            if (m.t === "exit") setState("ended");
          } catch {
            /* not ours */
          }
          return;
        }
        term.write(new Uint8Array(e.data as ArrayBuffer));
        settle(250);
      };
      ws.onclose = () => setState("ended");
      const d = term.onData((s) => ws.readyState === WebSocket.OPEN && ws.send(enc.encode(s)));
      const ro = new ResizeObserver(() => requestAnimationFrame(resize));
      ro.observe(el);
      stop = () => {
        window.clearTimeout(quiet);
        window.removeEventListener(RUN_EVENT, onRun);
        ro.disconnect();
        d.dispose();
        ws.close();
        term.dispose();
        fit.current = null;
      };
    }, () => setState("ended"));
    return () => {
      dead = true;
      stop();
    };
  }, [sid, run]);

  useEffect(() => {
    if (!hidden) requestAnimationFrame(() => fit.current?.());
  }, [hidden]);
  // Play while the shell has ended: start a new one, the command waits for it.
  useEffect(() => {
    if (state !== "ended") return;
    const on = (e: Event) => (e as CustomEvent<string>).detail === sid && setRun((n) => n + 1);
    window.addEventListener(RUN_EVENT, on);
    return () => window.removeEventListener(RUN_EVENT, on);
  }, [state, sid]);

  return (
    <div className="rd-pane-term" hidden={hidden}>
      <div className="rd-pane-h rd-pane-th">
        <span className="rd-pane-mach">{where?.machine ?? "…"}</span>
        <span className="rd-pane-path rd-mono rd-tr" title={where?.how}>
          {where?.cwd ?? (where ? "Arbeitsordner der Session" : "")}
        </span>
        <span className="rd-sp" />
        {state === "ended" && <IconButton icon="reload" label="Neu starten" onClick={() => setRun((n) => n + 1)} />}
      </div>
      <div className="rd-pane-body rd-pane-xterm">
        <div ref={host} className="rd-xterm" />
        {state === "ended" && <p className="rd-pane-ended">Beendet</p>}
      </div>
    </div>
  );
}

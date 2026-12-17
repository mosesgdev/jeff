// Jeff Spotlight: the floating quick panel (⌥J from any app, app/spotlight.cjs loads `/?shell=spotlight`). One
// input line; without text "Braucht dich" (answerable in the row) and "Zuletzt"; with text the matches
// (sessions, Bereiche, Eingang). ⇥ turns the text into a question to Jeff (a new Hermes session, the answer
// streams here), ⌘J hands it to the main window, Esc steps back. Rules: DESIGN.md "Spotlight"; the key logic is
// lib/spotlight.ts.
import "../tokens.css";
import "../components.css";
import "./views.css";
import "./chat/chat.css";
import "./spotlight.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { get, shell, type JeffConfig } from "../../lib/api.ts";
import { sendChat, useChat, type ChatMsg } from "../../lib/hermes.ts";
import { kindOf, wordOf, type HomeKind } from "../../lib/homeStatus.ts";
import { useMailEingang } from "../../lib/mail.ts";
import { sendToSession, startSession, useSessions, type Session } from "../../lib/sessions.ts";
import { EMPTY, hits as hitsOf, needRows, onKey, recentRows, reopened, tabAsks, typed, type Hit, type SpotState } from "../../lib/spotlight.ts";
import { areaLooks, type AreaLook } from "../areas.ts";
import { useEin } from "../eingang/store.ts";
import { Icon, JeffStatic, Kbd, Spinner, Swatch } from "../ui.tsx";
import { activeOf, since } from "./Bereich.tsx";
import { AgentTurn } from "./chat/Turn.tsx";
import { QuickButtons, QuickReply, useQuickAnswer } from "./QuickAnswer.tsx";

/** The Electron side of the panel (preload.cjs, only in the panel's page). */
type SpotShell = { hide(): void; open(view: string): void; size(h: number): void; onShown(fn: () => void): () => void; onHidden(fn: () => void): () => void; onKey?(fn: (k: string) => void): () => void };
const spot = () => (shell() as unknown as { spotlight?: SpotShell } | null)?.spotlight ?? null;

/** Light or dark follows the system (the main app sets it from its look, app/main.cjs shell:theme). */
function useDark() {
  const mq = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  const [dark, setDark] = useState(!!mq?.matches);
  useEffect(() => {
    if (!mq) return;
    const f = () => setDark(mq.matches);
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, []);
  return dark;
}

/** The page: live data from the server, the shell's show/hide, the actions. */
export function Spotlight() {
  const [ws, setWs] = useState<JeffConfig | null>(null);
  useEffect(() => void get<JeffConfig>("/api/config").then(setWs, () => {}), []);
  const { sessions } = useSessions();
  const mail = useMailEingang();
  const toast = useEin().toast;
  const areas = useMemo(() => (ws ? areaLooks(ws) : []), [ws]);
  const [st, setSt] = useState<SpotState>(EMPTY);
  const [err, setErr] = useState<string | null>(null);
  const hiddenAt = useRef<number | null>(null);
  const dark = useDark();
  const agent = ws?.agent.name ?? "Jeff";

  useEffect(() => {
    const sh = spot();
    if (!sh) return;
    const offs = [
      sh.onShown(() => {
        setSt((s) => reopened(s, hiddenAt.current));
        hiddenAt.current = null;
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".sp-in")?.focus());
      }),
      sh.onHidden(() => (hiddenAt.current = Date.now())),
      // ⌘J reaches the app menu before the page (app/main.cjs): it comes back as a key, handled like the page's own.
      sh.onKey?.((k) => k === "j" && document.querySelector(".sp-in")?.dispatchEvent(new KeyboardEvent("keydown", { key: "j", metaKey: true, bubbles: true }))) ?? (() => {}),
    ];
    return () => offs.forEach((f) => f());
  }, []);

  const session = st.session ? sessions.find((s) => s.id === st.session) : undefined;
  const hermes = session?.harness === "hermes";
  const chat = useChat(hermes ? session!.native : null, session?.profile);
  const open = (view: string) => {
    const sh = spot();
    if (sh) sh.open(view);
    else location.href = "/#" + encodeURIComponent(view);
  };
  return (
    <SpotlightPanel
      st={st}
      setSt={setSt}
      dark={dark}
      agent={agent}
      sessions={sessions}
      areas={[{ id: "", name: agent, color: "#56677f", ground: "", groundDark: "" }, ...areas]}
      eingang={mail.items.map((t) => ({ id: `mail:${t.box}:${t.id}`, title: t.subject || "(ohne Betreff)", sub: t.last_from }))}
      session={session}
      msgs={chat?.msgs ?? []}
      running={chat ? chat.state === "running" : session?.state === "running"}
      status={chat?.status ?? null}
      since={chat?.startedAt ?? null}
      notice={err ?? toast?.text ?? null}
      onOpen={open}
      onClose={() => spot()?.hide()}
      onAsk={async (text) => {
        setErr(null);
        try {
          const s = await startSession({ area: null, title: text.replace(/\s+/g, " ").slice(0, 60), titleSource: "derived", prompt: text });
          setSt((x) => ({ ...x, mode: "answer", session: s.id }));
        } catch (e) {
          setErr(`Hat nicht geklappt: ${e instanceof Error ? e.message : String(e)}`);
          setSt((x) => ({ ...x, mode: "list", q: text }));
        }
      }}
      onFollow={async (id, text) => {
        setErr(null);
        const s = sessions.find((x) => x.id === id);
        try {
          if (s?.harness === "hermes") await sendChat(s.native, text);
          else await sendToSession(id, text);
        } catch (e) {
          setErr(`Hat nicht geklappt: ${e instanceof Error ? e.message : String(e)}`);
          setSt((x) => ({ ...x, q: text }));
        }
      }}
      onSize={(h) => spot()?.size(h)}
    />
  );
}

type Row = { key: string; hit?: Hit; s?: Session; need?: boolean };

export type PanelProps = {
  st: SpotState;
  setSt: (f: SpotState | ((s: SpotState) => SpotState)) => void;
  dark: boolean;
  agent: string;
  sessions: Session[];
  areas: AreaLook[];
  eingang: { id: string; title: string; sub?: string }[];
  /** The session asked from the panel, its transcript and live state (answer view). */
  session?: Session;
  msgs: ChatMsg[];
  running: boolean;
  status: string | null;
  since: number | null;
  notice?: string | null;
  onOpen: (view: string) => void;
  onClose: () => void;
  onAsk: (text: string) => void;
  onFollow: (session: string, text: string) => void;
  onSize?: (h: number) => void;
  now?: number;
};

/** The panel itself, data in, actions out (the page above, and web/test/spotlight for the checks). */
export function SpotlightPanel(p: PanelProps) {
  const { st, setSt } = p;
  const now = p.now ?? Date.now();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const need = useMemo(() => needRows(p.sessions, now), [p.sessions]);
  const recent = useMemo(() => recentRows(p.sessions, need), [p.sessions, need]);
  const found = useMemo(() => hitsOf(st.q, { sessions: p.sessions, areas: p.areas, eingang: p.eingang }), [st.q, p.sessions, p.areas, p.eingang]);
  const rows: Row[] =
    st.mode === "answer" ? [] : st.q.trim() ? found.map((h) => ({ key: `${h.kind}:${h.id}`, hit: h, s: h.session })) : [...need.map((s) => ({ key: `n:${s.id}`, s, need: true })), ...recent.map((s) => ({ key: `r:${s.id}`, s }))];
  const sel = Math.min(st.sel, Math.max(0, rows.length - 1));
  const viewOf = (r: Row) => r.hit?.view ?? `session:${r.s!.id}`;
  const areaOf = (id: string | null | undefined) => p.areas.find((a) => a.id === (id ?? ""));
  const kids = (id: string) => p.sessions.filter((k) => k.parent === id && !k.branch);
  const kind = (s: Session): HomeKind => kindOf(s, kids(s.id), now);

  // The window follows the panel's height (app/spotlight.cjs keeps its top edge).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !p.onSize) return;
    const ro = new ResizeObserver(() => p.onSize!(Math.ceil(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [p.onSize]);
  useEffect(() => {
    input.current?.focus();
  }, [st.mode]);
  // The selected row stays in sight. (Braces: Chrome's scrollIntoView returns a promise, not a cleanup.)
  useEffect(() => {
    void document.getElementById(`sp-o-${sel}`)?.scrollIntoView({ block: "nearest" });
  }, [sel, st.q]);

  const key = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const r = onKey({ ...st, sel }, { key: e.key, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, composing: e.nativeEvent.isComposing }, rows.length);
    if (r.pass) return;
    e.preventDefault();
    setSt(r.state);
    const fx = r.effect;
    if (fx.t === "close") p.onClose();
    else if (fx.t === "ask") p.onAsk(fx.text);
    else if (fx.t === "follow") p.onFollow(fx.session, fx.text);
    else if (fx.t === "open") p.onOpen(viewOf(rows[fx.index]));
    else if (fx.t === "handoff") p.onOpen(fx.session ? `session:${fx.session}` : fx.index != null && rows[fx.index] ? viewOf(rows[fx.index]) : "jeff");
  };

  const answer = st.mode === "answer";
  const hint = tabAsks(st) ? (answer ? "Nachfragen" : `${p.agent} fragen`) : null;
  const rowEl = (r: Row, i: number) => {
    const on = i === sel;
    const s = r.s;
    const a = s ? areaOf(s.area) : r.hit?.kind === "area" ? areaOf(r.hit.id) : undefined;
    const mark = r.hit?.kind === "eingang" ? <Icon name="inbox" size={14} /> : a && a.id ? <Swatch color={a.color} logo={a.logo} size={16} /> : <JeffStatic size={16} />;
    const title = r.hit?.title ?? s!.title;
    const sub = r.hit?.kind === "area" ? "Bereich" : r.hit?.kind === "eingang" ? r.hit.sub : (r.hit?.sub ?? (s && a?.id ? a.name : undefined));
    const props = { id: `sp-o-${i}`, role: "option", "aria-selected": on, className: "sp-row" + (on ? " on" : "") + (r.need ? " w" : ""), onMouseMove: () => !on && setSt((x) => ({ ...x, sel: i })), onClick: () => p.onOpen(viewOf(r)) } as const;
    if (r.need && s) return <NeedRow key={r.key} s={s} on={on} props={props} mark={mark} sub={sub} kind={kind(s)} agent={p.agent} now={now} />;
    return (
      <div key={r.key} {...props}>
        <span className="sp-mark">{mark}</span>
        <span className="sp-t">
          <span className="sp-title">{title}</span>
          {sub && <span className="sp-sub">{sub}</span>}
        </span>
        <SpStatus kind={s ? kind(s) : null} />
        <span className="jh-time sp-time">{s ? since(activeOf(s), now) : ""}</span>
      </div>
    );
  };
  const section = (label: string, from: number, list: Row[]) =>
    list.length > 0 && (
      <div className="sp-sec" role="group" aria-label={label}>
        <div className="sp-h">{label}</div>
        {list.map((r, k) => rowEl(r, from + k))}
      </div>
    );

  let body: ReactNode;
  if (answer) body = <AnswerView {...p} />;
  else if (st.q.trim()) {
    const by = (k: Hit["kind"]) => rows.filter((r) => r.hit?.kind === k);
    const ss = by("session"), aa = by("area"), ee = by("eingang");
    body = rows.length ? (
      <>
        {section("Sessions", 0, ss)}
        {section("Bereiche", ss.length, aa)}
        {section("Eingang", ss.length + aa.length, ee)}
      </>
    ) : (
      <p className="sp-empty">
        Nichts gefunden. <Kbd>⇥</Kbd> fragt {p.agent}.
      </p>
    );
  } else
    body = rows.length ? (
      <>
        {section("Braucht dich", 0, rows.filter((r) => r.need))}
        {section("Zuletzt", need.length, rows.filter((r) => !r.need))}
      </>
    ) : (
      <p className="sp-empty">Nichts wartet auf dich.</p>
    );

  return (
    <div className={"rd sp-root" + (p.dark ? " dark" : "")}>
      <div className="sp" ref={box}>
        <div className="sp-bar">
          <span className="sp-lead" aria-hidden>
            {answer ? <JeffStatic size={18} /> : <Icon name="search" size={18} />}
          </span>
          <input
            ref={input}
            className="sp-in"
            value={st.q}
            autoFocus
            spellCheck={false}
            placeholder={answer ? `Nachfrage an ${p.agent}` : `Suchen oder ${p.agent} fragen`}
            aria-label={answer ? `Nachfrage an ${p.agent}` : "Suchen"}
            role="combobox"
            aria-expanded={!answer && rows.length > 0}
            aria-controls="sp-list"
            aria-activedescendant={!answer && rows.length ? `sp-o-${sel}` : undefined}
            onChange={(e) => setSt(typed(st, e.target.value))}
            onKeyDown={key}
          />
          {hint && (
            <span className="sp-hint">
              {hint} <Kbd>⇥</Kbd>
            </span>
          )}
        </div>
        <div className="sp-body" id="sp-list" role={answer ? undefined : "listbox"} aria-label={answer ? undefined : "Treffer"}>
          {body}
        </div>
        {(answer || p.notice) && (
          <div className="sp-foot">
            <span className="sp-note" role="status" aria-live="polite">
              {p.notice}
            </span>
            {answer && p.st.session && (
              <button type="button" className="sp-hand" onClick={() => p.onOpen(`session:${p.st.session}`)}>
                Im Fenster öffnen <Kbd>⌘J</Kbd>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Status as icon + word in one fixed column: every icon in the same 16px slot (one centre line), "Bereit" too (a
 *  quiet ring). Blue only for what waits for Alex. Rows without a session (Bereich, Eingang) keep the column empty. */
function SpStatus({ kind }: { kind: HomeKind | null }) {
  if (!kind) return <span className="sp-st" />;
  const k = kind.k;
  const cls = k === "need" ? "need" : k === "run" ? "run" : k === "rest" ? "rest" : "ok";
  return (
    <span className={"sp-st " + cls}>
      <i aria-hidden>{k === "run" ? <Spinner size={12} /> : k === "need" ? null : <Icon name={k === "rest" ? "circle" : "test"} size={14} stroke={1.8} />}</i>
      {wordOf(kind)}
    </span>
  );
}

/** A "Braucht dich" row: the quick answer (choices, Erlauben/Ablehnen, Antworten) shows on the selected row. */
function NeedRow({ s, on, props, mark, sub, kind, agent, now }: { s: Session; on: boolean; props: Record<string, unknown>; mark: ReactNode; sub?: string; kind: HomeKind; agent: string; now: number }) {
  const q = useQuickAnswer(s);
  const open = on || q.reply != null;
  return (
    <div className="sp-need" data-open={open || undefined}>
      <div {...props}>
        <span className="sp-mark">{mark}</span>
        <span className="sp-t">
          <span className="sp-title">{s.title}</span>
          {sub && <span className="sp-sub">{sub}</span>}
        </span>
        {open && (
          <span className="sp-acts" onClick={(e) => e.stopPropagation()}>
            <QuickButtons q={q} s={s} />
          </span>
        )}
        <SpStatus kind={kind} />
        <span className="jh-time sp-time">{since(activeOf(s), now)}</span>
      </div>
      <QuickReply q={q} agent={agent} className="rd-nreply sp-reply" />
    </div>
  );
}

/** The question and Jeff's answer, streaming. */
function AnswerView(p: PanelProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const msgs = p.msgs.filter((m) => m.role !== "note");
  const lastJ = msgs.map((m) => m.role).lastIndexOf("assistant");
  const waiting = !p.session || (p.running && lastJ < msgs.length - 1);
  // Follow the stream while it is at the bottom.
  useEffect(() => {
    const el = scroller.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
  });
  return (
    <div className="sp-ans" ref={scroller}>
      {msgs.map((m, i) =>
        m.role === "user" ? (
          <p key={i} className="sp-q">
            {m.text}
          </p>
        ) : (
          <div key={i} className="sp-a">
            <AgentTurn m={m} live={p.running && i === lastJ} status={p.status} since={p.since} />
          </div>
        ),
      )}
      {waiting && (
        <p className="sp-wait" role="status">
          <Spinner size={12} /> {p.session ? (p.status ?? "denkt nach") : "startet"}
        </p>
      )}
    </div>
  );
}

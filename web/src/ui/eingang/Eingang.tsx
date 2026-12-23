// Eingang (features.redesign): the assistant's home. Left: greeting, the counted list (Nach Dingen /
// Nach Personen), what Jeff did alone (only when a source reports it). Right: one card per item with what Jeff prepared.
// Main action, Fokus (talk), later, put away; done cards show what was done and can be reopened; sends are
// held 8 s with undo. Spec: jeff-app-mockup.html v16 (vEingang, einBody, doneCard, people, toast).
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { AreaLook } from "../areas.ts";
import { AreaLine, Avatar, Button, Chip, Icon, IconButton, IconSwap, JeffAvatar, LinkButton, Logo, Tabs, Tag, Toast, WorkDot, type JeffMode } from "../ui.tsx";
import { CardBody, SessionActions } from "./Cards.tsx";
import { SteerButton, SteerRow, SteerThread, SteerTop, steerable, steerOpen, useSteers } from "./Steer.tsx";
import { replyTarget } from "./reply.ts";
import { age, doneStatus, outcome, outcomeText, shelfTip, WORDS, type Item, type Outcome } from "./model.ts";
import { act, patch, reopen, undo, unsnoozeAll, useEin, type ItemState } from "./store.ts";

/** Header tint per layer: the layer's colour at 8% over the stage (works light and dark). */
const LAYER_COL: Record<string, string> = { gmail: "#c0564f", multica: "#6f62c4", t3: "#444444", buzz: "#9a7a45", gcal: "#b0763d", wa: "#3f9b6a", jeff: "#56677f", slack: "#6f4f8f" };
const tint = (logo: string): CSSProperties => ({ background: `color-mix(in srgb, ${LAYER_COL[logo] ?? "#888888"} 8%, var(--stage))` });

export interface EingangProps {
  items: Item[];
  areas: AreaLook[];
  user: string;
  agent: string;
  jeffMode: JeffMode;
  running: number;
  onOpen: (it: Item) => void;
  onSession: (id: string) => void;
  onArea: (id: string) => void;
  onFocus: (id: string, conf?: boolean) => void;
  /** Inbox items without anything to do (newsletters, notices): only counted here, opened in Mail. */
  quiet?: number;
  onQuiet?: () => void;
  /** Which sources Jeff checked and how they are (shown when nothing waits). */
  sources?: React.ReactNode;
  /** Fokus card over the list (phase 4). */
  focus?: React.ReactNode;
  focusOn?: boolean;
  /** "In Arbeit" cards and rows (phase 4). */
  workCard?: (it: Item, s: ItemState) => React.ReactNode;
}

const greeting = () => {
  const h = new Date().getHours();
  return h < 11 ? "Guten Morgen" : h < 18 ? "Guten Tag" : "Guten Abend";
};
const countLine = (n: number) => (!n ? "Nichts wartet mehr auf dich." : n === 1 ? "Ein Ding wartet auf dich." : `${n <= 12 ? WORDS[n] : n} Dinge warten auf dich.`);

function OutcomeLine({ o, onLink }: { o: Outcome; onLink?: () => void }) {
  return (
    <>
      {o.pre}
      {o.target &&
        (onLink && o.link ? (
          <LinkButton onClick={onLink}>{o.target}</LinkButton>
        ) : (
          o.target
        ))}
      {o.post} · <span className="rd-mono">{o.at}</span>
    </>
  );
}

export function Eingang(p: EingangProps) {
  useSteers();
  const ein = useEin();
  const [by, setBy] = useState<"ding" | "person">("ding");
  const [person, setPerson] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [areaFilter, setAreaFilter] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [alone, setAlone] = useState(false);
  const [doneList, setDoneList] = useState(false);
  const scr = useRef<HTMLDivElement>(null);
  const lock = useRef(0);
  const areaBy = useMemo(() => new Map(p.areas.map((a) => [a.id, a])), [p.areas]);

  const st = (id: string) => ein.items[id] ?? {};
  const inWork = (it: Item) => !!st(it.id).work && !st(it.id).done && !st(it.id).work?.need && !st(it.id).work?.finished;
  const visible = p.items.filter((it) => !st(it.id).later && (!it.auto || st(it.id).done));
  const rank = (it: Item) => (st(it.id).done ? 2 : inWork(it) ? 1 : 0);
  // Done items: the most recently done first.
  const doneAt = (it: Item) => st(it.id).doneAt ?? 0;
  const rows = visible.map((x, i) => [x, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || (rank(a[0]) === 2 ? doneAt(b[0]) - doneAt(a[0]) : 0) || a[1] - b[1]).map((a) => a[0]);
  const need = rows.filter((x) => !st(x.id).done && !inWork(x)).length;
  const snoozed = p.items.filter((x) => st(x.id).later).length;
  const doneN = rows.filter((x) => st(x.id).done).length;

  let shown = all ? rows : [...rows.filter((x) => !inWork(x) && !st(x.id).done).slice(0, 6), ...rows.filter((x) => st(x.id).done && x.id === sel), ...rows.filter(inWork)];
  if (all && areaFilter) shown = shown.filter((x) => x.area === areaFilter);
  if (doneList) shown = rows;

  // Nach Personen: who is waiting, the longest first, "only for you" last.
  const people = useMemo(() => {
    const m = new Map<string, { name: string; self: boolean; items: Item[] }>();
    for (const it of rows) {
      const k = it.self ? "Nur für dich" : it.person;
      const g = m.get(k) ?? { name: k, self: !!it.self, items: [] };
      g.items.push(it);
      m.set(k, g);
    }
    return [...m.values()]
      .map((g) => {
        const open = g.items.filter((x) => !ein.items[x.id]?.done && !inWork(x));
        return { ...g, open: open.length, since: Math.min(...(open.length ? open : g.items).map((x) => x.since)) };
      })
      .sort((a, b) => +(b.open > 0) - +(a.open > 0) || +a.self - +b.self || a.since - b.since);
  }, [rows, ein.items]);
  const selPerson = by === "person" ? (people.find((g) => g.name === person) ?? people.find((g) => g.open) ?? people[0]) : null;

  let cards = by === "person" ? (selPerson?.items ?? []).filter((x) => !st(x.id).done || x.id === sel) : shown.filter((x) => !st(x.id).done || x.id === sel);
  const auto = sel ? p.items.find((x) => x.id === sel && x.auto) : undefined;
  if (auto && !cards.includes(auto)) cards = [auto, ...cards];
  const cur = sel && cards.some((c) => c.id === sel) ? sel : (cards.find((c) => !st(c.id).done)?.id ?? cards[0]?.id ?? null);

  // The list follows the cards while scrolling; a click scrolls its card into place.
  const scrollTo = (id: string) => {
    const sc = scr.current;
    const c = sc?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
    if (sc && c) {
      lock.current = Date.now() + 800;
      sc.scrollTo({ top: Math.max(0, c.offsetTop - 64), behavior: "smooth" });
    }
  };
  const pick = (id: string) => {
    setSel(id);
    requestAnimationFrame(() => scrollTo(id));
  };
  useEffect(() => {
    const sc = scr.current;
    if (!sc) return;
    const on = () => {
      if (Date.now() < lock.current) return;
      const cs = [...sc.querySelectorAll<HTMLElement>("[data-card]:not(.gone)")];
      if (!cs.length) return;
      let id = cs[0].dataset.card!;
      for (const c of cs) if (c.offsetTop - sc.scrollTop <= 220) id = c.dataset.card!;
      setSel((s) => (s && st(s).done && s !== id && !cs.some((c) => c.dataset.card === s) ? s : id));
    };
    sc.addEventListener("scroll", on, { passive: true });
    return () => sc.removeEventListener("scroll", on);
  });

  // Keyboard: C opens Fokus on the current card (as in the mockup's tooltip "(C)").
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || p.focusOn) return;
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, [contenteditable]")) return;
      if (e.key.toLowerCase() === "c" && cur && !st(cur).done) (e.preventDefault(), p.onFocus(cur));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  // A card that goes away fades first (150 ms), then the next one takes its place.
  const [gone, setGone] = useState<string | null>(null);
  const doAct = (it: Item, kind: "act" | "done" | "later", pick?: number) => {
    if (st(it.id).done) return;
    if (pick != null) patch(it.id, { opt: pick });
    if (kind === "act" && it.opens) return p.onOpen(it);
    if (it.body.k === "decision") {
      const opt = pick ?? st(it.id).opt ?? null;
      if (kind === "act" && opt == null) return;
      if (kind === "done" && opt != null) kind = "act";
    }
    if (kind === "act" && it.body.k === "thread") return p.onFocus(it.id, true);
    const ids = cards.filter((c) => !st(c.id).done).map((c) => c.id);
    const i = ids.indexOf(it.id);
    setGone(it.id);
    setTimeout(() => {
      setGone(null);
      act(it, kind);
      setSel(ids[i + 1] ?? ids[i - 1] ?? null);
    }, 150);
  };
  const doUndo = () => {
    const id = undo();
    if (id) pick(id);
  };
  const doReopen = (id: string) => {
    reopen(id);
    pick(id);
  };

  const jeffHero = <JeffAvatar k="ein" size={72} mode={p.jeffMode} style={{ display: "flex", marginLeft: "calc(-1 * var(--s2))" }} />;
  const head = (
    <h1 className="rd-eh">
      {greeting()} <span>{p.user}</span>
    </h1>
  );
  const snzChip = snoozed ? (
    <Chip onClick={unsnoozeAll} data-tip="Zurückholen">
      <Icon name="bell" size={12} />
      {snoozed} später
    </Chip>
  ) : null;
  // What came in without anything to do (newsletters, notices): one quiet line that opens Mail.
  const quietLine = p.quiet && p.onQuiet ? (
    <div className="rd-qlinks">
      <button type="button" className="rd-qlink" onClick={p.onQuiet} data-tip="Newsletter und Benachrichtigungen, in Mail ansehen">
        <Icon name="inbox" size={12} />
        <span>{p.quiet === 1 ? "Eine weitere ohne Handlungsbedarf" : `${p.quiet} weitere ohne Handlungsbedarf`}</span>
        <Icon name="right" size={11} />
      </button>
    </div>
  ) : null;
  const t = ein.toast;
  const toast = t ? (
    <Toast float action={t.noUndo ? undefined : "Rückgängig"} onAction={doUndo} bar={!t.noUndo || t.kind === "work"} key={t.t0}>
      {t.jeff && <JeffAvatar k={"t" + t.t0} size={28} mode="done" style={{ margin: "calc(-1 * var(--s1))" }} />}
      {t.text}
      {t.link && (
        <>
          {" "}
          <button type="button" className="rd-tlink" onClick={t.link.run}>
            {t.link.label}
          </button>
        </>
      )}
    </Toast>
  ) : null;

  // Nothing waits: Jeff, the greeting, and what is still running.
  if (!need && !doneList && !p.items.some((x) => inWork(x))) {
    return (
      <>
      <div className="rd-inb">
        <div className="rd-empty">
          <JeffAvatar k="ein" size={96} mode={p.jeffMode} />
          {head}
          <p className="rd-i3" style={{ fontSize: 14, lineHeight: 1.6 }}>
            Nichts wartet mehr auf dich.
            {p.running > 0 && (
              <>
                <br />
                {p.agent} arbeitet an {p.running <= 12 ? WORDS[p.running].toLowerCase().replace(/^ein$/, "einer") : p.running} {p.running === 1 ? "Session" : "Sessions"} weiter.
              </>
            )}
          </p>
          <div className="rd-row" style={{ gap: "var(--gap-icon)" }}>
            {snzChip}
          </div>
          {doneN > 0 && (
            <p className="rd-i4" style={{ fontSize: 12.5 }}>
              {doneN === 1 ? "Eins" : (WORDS[doneN] ?? doneN)} erledigt. <LinkButton onClick={() => setDoneList(true)}>Ansehen</LinkButton>
            </p>
          )}
          {quietLine}
          {p.sources}
        </div>
      </div>
      {toast}
      </>
    );
  }

  let wg = 0;
  const row = (x: Item) => {
    const s = st(x.id);
    const area = x.area ? areaBy.get(x.area) : undefined;
    if (inWork(x)) {
      const wa = s.work?.area ? areaBy.get(s.work.area) : area;
      return (
        <div key={x.id}>
          {wg++ ? null : <div className="rd-egl">In Arbeit</div>}
          <button type="button" className={"rd-er" + (x.id === cur ? " on" : "")} onClick={() => pick(x.id)} data-tip={x.title}>
            <span className="eic">
              <IconSwap on a={<WorkDot color={wa?.color} />} b={<Logo k={x.logo} />} />
            </span>
            <span className="rd-col rd-sp" style={{ gap: "var(--s05)" }}>
              <span className="et">{x.title}</span>
              <AreaLine>In Arbeit · Session in {wa?.name ?? "einem Bereich"}</AreaLine>
            </span>
          </button>
        </div>
      );
    }
    const done = !!s.done;
    const sub = s.work?.need ? (
      <span className="rd-ebl rd-blue">Braucht dich in der Session</span>
    ) : s.wdone && !done ? (
      <AreaLine>{p.agent} hat geantwortet · Antwort in der Session</AreaLine>
    ) : done ? (
      <span className="rd-eo">{outcomeText(liveOutcome(x, s))}</span>
    ) : (
      <AreaLine color={area?.color} logo={area?.logo} logoFull={area?.logoFull}>
        {[area?.name, x.where].filter(Boolean).join(" · ")}
      </AreaLine>
    );
    return (
      <button key={x.id} type="button" className={"rd-er" + (x.id === cur ? " on" : "") + (done ? " done" : "")} onClick={() => pick(x.id)} data-tip={x.title}>
        <span className="eic">
          <IconSwap on={false} a={<WorkDot />} b={<IconSwap on={done} a={<Logo k={x.logo} grey />} b={<Logo k={x.logo} />} />} />
        </span>
        <span className="rd-col rd-sp" style={{ gap: "var(--s05)" }}>
          <span className="et">{x.title}</span>
          {sub}
        </span>
      </button>
    );
  };
  const liveOutcome = (x: Item, s: ItemState): Outcome => {
    if (ein.toast && ein.toast.id === x.id && ein.toast.kind === "act" && x.sends) return { icon: "reply", pre: "Wird gleich gesendet", at: s.done!.at };
    return outcome(x, s.done!);
  };

  const prow = (g: (typeof people)[number]) => {
    const on = g.name === selPerson?.name;
    const a = age(g.since);
    const logos = [...new Set(g.items.map((x) => x.logo))].slice(0, 3);
    const what = g.items.map((x) => x.title.replace(/ (ist fällig|wartet auf deine Entscheidung|ist bereit.*)$/, "")).slice(0, 2).join(" und ");
    return (
      <button key={g.name} type="button" className={"rd-pr" + (on ? " on" : "") + (g.open ? "" : " done")} onClick={() => (setPerson(g.name), setSel(null), scr.current?.scrollTo({ top: 0 }))}>
        <Avatar name={g.self ? p.user : g.name} me={g.self} size={20} />
        <span className="rd-col rd-sp" style={{ gap: "var(--s05)" }}>
          <span className="rd-tr">
            {g.name}
            <span className="rd-i4"> · {g.open ? (g.open === 1 ? "1 Ding" : `${g.open} Dinge`) : "erledigt"}</span>
            {g.open > 0 && !g.self && (
              <>
                <span className="rd-i4"> · </span>
                <span className={"rd-age" + (a.old ? " old" : "")}>{a.text}</span>
              </>
            )}
          </span>
          <span className="rd-eo">{what}</span>
        </span>
        <span className="rd-lgs">
          {logos.map((k) => (
            <Logo key={k} k={k} size={18} grey={!g.open} />
          ))}
        </span>
      </button>
    );
  };

  const card = (x: Item) => {
    const s = st(x.id);
    const area = x.area ? areaBy.get(x.area) : undefined;
    const opt = s.opt ?? null;
    const tag = (
      <>
        {area && (
          <Tag color={area.color} logo={area.logo} logoFull={area.logoFull} onClick={() => p.onArea(area.id)} title={area.name}>
            {area.name}
          </Tag>
        )}
      </>
    );
    if (s.work && !s.done && p.workCard) return <div key={x.id}>{p.workCard(x, s)}</div>;
    if (x.auto && !s.done) {
      return (
        <article key={x.id} className="rd-card done" data-card={x.id}>
          <header className="rd-card-h">
            <span className="rd-i3" style={{ display: "flex" }}>
              <Icon name="reply" size={15} />
            </span>
            <span className="rd-tr rd-sp">{x.title}</span>
            <span className="rd-i3 rd-hout">
              {x.auto.outcome} · <span className="rd-mono">{x.auto.at}</span>
            </span>
          </header>
          <div className="rd-card-b">
            <CardBody it={x} user={p.user} agent={p.agent} readOnly status={`Gepostet um ${x.auto.at}`} opt={null} onOpt={() => {}} onOpen={() => p.onOpen(x)} />
          </div>
          <footer className="rd-card-f">
            <span className="rd-i4" style={{ fontSize: 12 }}>
              {p.agent} postet das selbst.
            </span>
          </footer>
        </article>
      );
    }
    if (s.done) {
      const o = liveOutcome(x, s);
      return (
        <article key={x.id} className="rd-card done" data-card={x.id}>
          <header className="rd-card-h">
            <Logo k={x.logo} grey />
            <span className="rd-tr rd-sp">{x.title}</span>
            <span className="rd-i3 rd-hout">
              <OutcomeLine o={o} onLink={o.link === "session" && s.done.session ? () => p.onSession(s.done!.session!) : () => p.onOpen(x)} />
            </span>
          </header>
          <div className="rd-card-b">
            <CardBody it={x} user={p.user} agent={p.agent} readOnly status={doneStatus(x, s.done)} opt={opt} onOpt={() => {}} onOpen={() => p.onOpen(x)} onSession={x.session ? () => p.onSession(x.session!) : undefined} />
          </div>
          <footer className="rd-card-f">
            <Button size="sm" onClick={() => doReopen(x.id)}>
              Wieder öffnen
            </Button>
            {(s.done.session || x.session) && (
              <Button size="sm" onClick={() => p.onSession((s.done!.session ?? x.session)!)}>
                Session ansehen
              </Button>
            )}
          </footer>
        </article>
      );
    }
    const dis = x.body.k === "decision" && x.body.options.length > 0 && opt == null;
    return (
      <article key={x.id} className={"rd-card" + (gone === x.id ? " gone" : "")} data-card={x.id}>
        <header className="rd-card-h" style={tint(x.logo)}>
          <Logo k={x.logo} />
          <span className="rd-tr rd-sp">{x.title}</span>
          {tag}
          <IconButton icon="tup" size={13} label="Gut" on={s.thumb === "up"} className="rd-eth" onClick={() => patch(x.id, { thumb: s.thumb === "up" ? undefined : "up" })} />
          <IconButton icon="tdn" size={13} label="Nicht gut" on={s.thumb === "dn"} className="rd-eth" onClick={() => patch(x.id, { thumb: s.thumb === "dn" ? undefined : "dn" })} />
        </header>
        <div className="rd-card-b">
          {s.wdone && <p className="rd-fdone">{p.agent} hat geantwortet · Antwort in der Session</p>}
          <SteerTop it={x} agent={p.agent} />
          <CardBody it={x} user={p.user} agent={p.agent} opt={opt} onOpt={(i) => patch(x.id, { opt: i })} onOpen={() => p.onOpen(x)} onSession={x.session ? () => p.onSession(x.session!) : undefined} />
          <SteerThread it={x} user={p.user} agent={p.agent} />
        </div>
        {(() => {
          // Steuern open: one inline field instead of the buttons (Steer.tsx).
          if (steerOpen(x.id)) return <SteerRow it={x} user={p.user} agent={p.agent} />;
          const steerBtn = steerable(x) ? <SteerButton it={x} /> : null;
          const main = (
            <Button size="sm" onClick={() => doAct(x, "act")} disabled={dis} title={dis ? "Wähle zuerst eine Option" : undefined}>
              {x.action}
            </Button>
          );
          const icons = (
            <>
              <IconButton icon="talk" size={13} label={`Mit ${p.agent} daran arbeiten (C)`} onClick={() => p.onFocus(x.id)} />
              <IconButton icon="bell" size={13} label="Später" onClick={() => doAct(x, "later")} />
              <IconButton icon="check" size={13} label={shelfTip(x, opt)} onClick={() => doAct(x, "done")} />
            </>
          );
          const plain = (
            <footer className="rd-card-f">
              {main}
              {steerBtn}
              {icons}
            </footer>
          );
          // A WhatsApp send an agent prepared: Senden (held 8 s, Rückgängig) or Verwerfen, nothing else sends it.
          if (x.body.k === "decision" && x.body.answer === "wa-send")
            return (
              <footer className="rd-card-f">
                <Button size="sm" variant="primary" onClick={() => doAct(x, "act", 0)}>
                  Senden
                </Button>
                <Button size="sm" onClick={() => doAct(x, "act", 1)}>
                  Verwerfen
                </Button>
                {icons}
              </footer>
            );
          // A Buzz message or a mail: Antworten first (opens it with the reply composer focused), then the original.
          if (!x.session && replyTarget(x))
            return (
              <footer className="rd-card-f">
                <Button size="sm" variant="primary" onClick={() => p.onFocus(x.id)}>
                  Antworten
                </Button>
                {main}
                {steerBtn}
                {icons}
              </footer>
            );
          // A session's answer: Antworten first (primary), opening the session second.
          return x.session && x.opens ? <SessionActions id={x.session} onReply={() => p.onFocus(x.id)} secondary={main} fallback={plain}>{icons}</SessionActions> : plain;
        })()}
      </article>
    );
  };

  const filters = all && by === "ding" && p.areas.length > 1 && (
    <div className="rd-bfil" role="group" aria-label="Nach Bereich filtern">
      <Chip on={!areaFilter} onClick={() => setAreaFilter("")}>
        Alle
      </Chip>
      {p.areas.map((a) => (
        <Chip key={a.id} on={areaFilter === a.id} onClick={() => setAreaFilter(a.id)}>
          <i style={{ background: a.color }} />
          {a.name}
        </Chip>
      ))}
    </div>
  );
  const more = need > 6 && !doneList ? (
    <Chip onClick={() => (setAll(!all), all && setAreaFilter(""))}>
      {all ? "Weniger zeigen" : `Alle ${need} zeigen`}
      <IconSwap on={all} a={<Icon name="up" size={11} />} b={<Icon name="down" size={11} />} />
    </Chip>
  ) : null;
  const autoItems = p.items.filter((x) => x.auto && !st(x.id).done);

  return (
    <>
    <div className={"rd-inb" + (p.focusOn ? " focon" : "")} ref={scr}>
      <div className="rd-inb-in">
        <div className="rd-inb-l">
          {jeffHero}
          {head}
          <p className="rd-sub rd-esub">
            Ich habe deine Kanäle geprüft.
            <br />
            {countLine(need)}
          </p>
          <Tabs
            value={by}
            onChange={(v) => (setBy(v), setSel(null), scr.current?.scrollTo({ top: 0 }))}
            options={[
              ["ding", "Nach Dingen"],
              ["person", "Nach Personen"],
            ]}
            style={{ padding: "var(--s2) 0 0 var(--pad-row-x)" }}
          />
          {filters}
          <div className="rd-col" style={{ gap: "var(--s05)" }}>
            {by === "person" ? people.map(prow) : shown.map(row)}
          </div>
          <div className="rd-row" style={{ gap: "var(--gap-icon)", paddingLeft: "var(--s1)" }}>
            {by === "ding" && (doneList ? <Chip onClick={() => setDoneList(false)}>Schließen</Chip> : more)}
            {snzChip}
          </div>
          {quietLine}
          {autoItems.length > 0 && (
            <div className="rd-qlinks">
              <button type="button" className="rd-qlink" onClick={() => setAlone(!alone)} aria-expanded={alone}>
                <Icon name="check" size={12} />
                <span>
                  {p.agent} hat {autoItems.length === 1 ? "ein Ding" : `${autoItems.length} Dinge`} allein erledigt
                </span>
                <IconSwap on={alone} a={<Icon name="down" size={11} />} b={<Icon name="right" size={11} />} />
              </button>
            </div>
          )}
          {alone && (
            <div className="rd-col" style={{ gap: "var(--s05)" }}>
              {autoItems.map((it) => (
                <button key={it.id} type="button" className={"rd-er done" + (cur === it.id ? " on" : "")} onClick={() => pick(it.id)}>
                  <span className="eic rd-i4">
                    <Logo k={it.logo} grey />
                  </span>
                  <span className="rd-col rd-sp" style={{ gap: "var(--s05)" }}>
                    <span className="et">{it.title}</span>
                    <span className="rd-eo">
                      {it.auto!.outcome} · {it.auto!.at}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="rd-inb-r">
          {!cards.length && (
            <p className="rd-i4" style={{ fontSize: 13, paddingTop: "var(--s2)" }}>
              {selPerson ? `Für ${selPerson.name} wartet nichts mehr.` : "Wähle links einen Punkt, um ihn anzusehen."}
            </p>
          )}
          {cards.map(card)}
        </div>
      </div>
    </div>
      {p.focus}
      {toast}
    </>
  );
}


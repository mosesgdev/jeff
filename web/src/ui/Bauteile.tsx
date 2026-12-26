// Bauteile (features.redesign): every component in every state, light and dark side by side.
// The reference for anyone touching the redesign. Mirrors the Bauteile page of jeff-app-mockup.html v16.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Bar, type BarAct } from "./Bar.tsx";
import { AreaLine, Avatar, Button, Card, CardBody, CardFoot, CardHead, Chip, Composer, Dot, Field, Icon, IconButton, JeffAvatar, JeffStatic, Kbd, LinkButton, Logo, Menu, MenuItem, Range, Row, RowMark, Segmented, Spinner, Swatch, Switch, Tabs, Tag, Toast, WorkDot } from "./ui.tsx";
import { StatusPill } from "./views/chat/StatusPill.tsx";
import type { PillInput } from "../lib/statusPill.ts";

const LAB = ["Ruhe", "Hover", "Gedrückt", "Fokus", "Aus"];
const ST = ["", "is-h", "is-a", "is-f"];

function States({ make }: { make: (cls: string, disabled: boolean) => ReactNode }) {
  return (
    <>
      {[...ST.map((c) => make(c, false)), make("", true)].map((h, i) => (
        <div className="rd-bts" key={i}>
          {h}
          <span className="rd-btk">{LAB[i]}</span>
        </div>
      ))}
    </>
  );
}
const R = ({ n, children }: { n: string; children: ReactNode }) => (
  <div className="rd-btr">
    <span className="rd-btn-l">{n}</span>
    <div className="rd-btc">{children}</div>
  </div>
);

const BAR_ACTS: BarAct[] = [
  { icon: "spark", label: "Zusammenfassen", run: () => {} },
  { icon: "check", label: "Erledigt", run: () => {} },
];

const TASK = { key: "a", id: "a", title: "Tests für den Export", since: null };
const PILLS: [string, PillInput][] = [
  ["arbeitet", { turn: true, status: "Befehl · pnpm test", queue: [{ id: "q", run: "r", text: "Danach bitte ausliefern" }] }],
  ["wartet", { turn: false, tasks: [TASK, { ...TASK, key: "b" }] }],
  ["braucht dich", { turn: false, tasks: [{ ...TASK, need: "Freigabe" }] }],
  ["Limit", { turn: false, limit: { reset: null, text: "Das Kontingent ist verbraucht." } }],
];

function Column({ dark }: { dark: boolean }) {
  const [text, setText] = useState("");
  const [slash, setSlash] = useState("/");
  const [steer, setSteer] = useState("");
  const [sw, setSw] = useState(true);
  const [seg, setSeg] = useState<"solid" | "glass" | "clear">("solid");
  const [tab, setTab] = useState<"ding" | "person">("ding");
  const k = dark ? "d" : "l";
  return (
    <section className={"rd-btp" + (dark ? " rd-dark" : " rd-light")} aria-label={dark ? "Dunkel" : "Hell"}>
      <h2>{dark ? "Dunkel" : "Hell"}</h2>
      <R n="Button primär">
        <States make={(c, d) => <Button variant="primary" className={c} disabled={d}>Senden</Button>} />
      </R>
      <R n="Button sekundär">
        <States make={(c, d) => <Button className={c} disabled={d}>Öffnen</Button>} />
      </R>
      <R n="Button leise">
        <States make={(c, d) => <Button variant="quiet" className={c} disabled={d}>Abbrechen</Button>} />
      </R>
      <R n="Button klein">
        <States make={(c, d) => <Button size="sm" className={c} disabled={d}>Entscheiden</Button>} />
      </R>
      <R n="Icon-Button">
        <States make={(c, d) => <IconButton icon="bell" label="Später" className={c} disabled={d} />} />
      </R>
      <R n="Chip">
        <States make={(c, d) => <Chip className={c} disabled={d}>Alle zeigen</Chip>} />
        <div className="rd-bts">
          <Chip on>Kunden</Chip>
          <span className="rd-btk">Gewählt</span>
        </div>
      </R>
      <R n="Tag">
        <Tag color="#64748b" onClick={() => {}}>Acme</Tag>
        <Tag mono>Claude</Tag>
      </R>
      <R n="Feld">
        <div className="rd-bts">
          <Field placeholder="Titel" aria-label="Titel" style={{ width: 180 }} />
          <span className="rd-btk">Ruhe</span>
        </div>
        <div className="rd-bts">
          <Field className="is-f" defaultValue="Titel" aria-label="Titel" style={{ width: 180 }} />
          <span className="rd-btk">Fokus</span>
        </div>
        <div className="rd-bts">
          <Field defaultValue="Titel" disabled aria-label="Titel" style={{ width: 180 }} />
          <span className="rd-btk">Aus</span>
        </div>
      </R>
      <R n="Composer">
        <Composer multiline placeholder="Frag Jeff" value={text} onChange={setText} onSend={() => setText("")} label={"Nachricht " + k} />
      </R>
      <R n="Composer, Ablage">
        <Composer multiline placeholder="Antworte Jeff" value="" onChange={() => {}} onSend={() => {}} label={"Ablage " + k} drop="Als Verweis einfügen" />
      </R>
      <R n="Composer inline (Steuern)">
        <Composer variant="inline" avatar={<Avatar name="Alex" me />} token="@Jeff" placeholder="Sag Jeff, was er ändern soll …" value={steer} onChange={setSteer} onSend={() => setSteer("")} multiline label={"Steuern " + k} />
      </R>
      <R n="Slash-Menü (Session: / tippen)">
        <div className="rd-btslash">
          <Composer multiline placeholder="Antworte Jeff" value={slash} onChange={setSlash} onSend={() => setSlash("/")} label={"Slash " + k} commands={[{ name: "btw", desc: "Nebenfrage: eigene Session daneben, kennt diesen Verlauf, schreibt nicht hinein" }, { name: "branch", desc: "Abzweigen: ganze Session kopieren und dort dauerhaft weiterarbeiten" }, { name: "usage", desc: "Show token usage and rate limits" }, { name: "agent-activity", desc: "Find out what another agent or an earlier session already did on any of Alex's Macs", skill: true }]} />
        </div>
      </R>
      <R n="Menü">
        <Menu className="still" style={{ width: 220 }} label="Bereich">
          <MenuItem>
            <Swatch color="#64748b" size={12} />
            <span className="rd-sp">Acme</span>
            <Icon name="check" size={13} />
          </MenuItem>
          <MenuItem className="is-h">
            <Swatch color="#b08a4f" size={12} />
            <span className="rd-sp">Kunden</span>
          </MenuItem>
          <MenuItem>
            <span className="rd-sp">Aussehen</span>
            <Kbd>⌘,</Kbd>
          </MenuItem>
        </Menu>
      </R>
      <R n="Schalter">
        <Switch on={false} />
        <Switch on />
        <div style={{ width: 200 }}>
          <Switch on={sw} onChange={setSw} label="Künftig erst fragen" />
        </div>
      </R>
      <R n="Segment">
        <Segmented value={seg} onChange={setSeg} label="Flächen" options={[["solid", "Solide"], ["glass", "Glas"], ["clear", "Klar"]]} />
      </R>
      <R n="Tabs">
        <Tabs value={tab} onChange={setTab} options={[["ding", "Nach Dingen"], ["person", "Nach Personen"]]} />
      </R>
      <R n="Leiste: voll, Icon, Menü">
        <div className="rd-btbar">
          {["100%", 240, 150].map((width) => (
            <div key={width} style={{ width, maxWidth: "100%" }}>
              <Bar acts={BAR_ACTS}>
                <Icon name="cal" size={14} />
                <span className="rd-bar-text">Wochenplanung</span>
              </Bar>
            </div>
          ))}
        </div>
      </R>
      <R n="Regler">
        <Range defaultValue={60} aria-label="Regler" />
      </R>
      <R n="Karte">
        <Card style={{ width: "100%" }}>
          <CardHead style={{ background: "var(--inset)" }}>
            <Logo k="gmail" />
            <span className="rd-tr rd-sp">Karte mit Kopfzeile</span>
          </CardHead>
          <CardBody>Inhalt der Karte.</CardBody>
          <CardFoot>
            <Button size="sm">Senden</Button>
            <IconButton icon="bell" label="Später" size={13} />
            <IconButton icon="check" label="Erledigt" size={13} />
          </CardFoot>
        </Card>
      </R>
      <R n="Zeile">
        <Row isStatic icon={<Logo k="gmail" />} title="Titel der Zeile" line={<AreaLine color="#b08a4f">Kunden · Beispiel GmbH</AreaLine>} />
        <Row isStatic on icon={<Logo k="jeff" />} title="Ausgewählte Zeile" line={<AreaLine color="#64748b">Acme</AreaLine>} />
        <Row isStatic done icon={<Logo k="wa" grey />} title="Erledigte Zeile" line={<AreaLine>Geantwortet · 09:12</AreaLine>} />
      </R>
      <R n="Kachel">
        <JeffStatic size={16} />
        <Logo k="gmail" />
        <Logo k="wa" />
        <Logo k="gcal" />
        <Logo k="buzz" />
        <Logo k="multica" />
        <Logo k="t3" />
        <Avatar name="Alex" me />
        <Swatch color="#64748b" />
      </R>
      <R n="Jeff">
        <div className="rd-bts">
          <JeffAvatar k={"bt-idle-" + k} size={56} />
          <span className="rd-btk">Ruhe</span>
        </div>
        <div className="rd-bts">
          <JeffAvatar k={"bt-work-" + k} size={56} mode="work" />
          <span className="rd-btk">Läuft</span>
        </div>
        <div className="rd-bts">
          <JeffAvatar k={"bt-need-" + k} size={28} mode="need" frozen />
          <span className="rd-btk">28, still</span>
        </div>
      </R>
      <R n="Status">
        <span className="rd-status">
          <Dot />
          Ruhe
        </span>
        <span className="rd-status">
          <WorkDot />
          Läuft
        </span>
        <span className="rd-status">
          <Spinner />
          Session läuft
        </span>
        <Spinner label="Läuft" />
        <span className="rd-status">
          <Dot kind="b" />
          Braucht dich
        </span>
        <span className="rd-status">
          <Dot kind="g" />
          Fertig
        </span>
      </R>
      <R n="Schmale Liste: Zeichen">
        <span className="rd-status">
          <RowMark state="running" />
          Läuft
        </span>
        <span className="rd-status">
          <RowMark state="waiting" need="frage" />
          Braucht dich / Frage / Freigabe
        </span>
        <span className="rd-status">
          <RowMark state="failed" need="blockiert" />
          Fehlgeschlagen
        </span>
        <span className="rd-status">Fertig, Bereit: kein Zeichen</span>
      </R>
      <R n="Taste">
        <Kbd>esc</Kbd>
        <Kbd>⌘J</Kbd>
      </R>
      <R n="Link">
        <LinkButton>Ansehen</LinkButton>
        <LinkButton>In Mail öffnen ↗</LinkButton>
      </R>
      <R n="Status-Pille">
        {PILLS.map(([n, input]) => (
          <div className="rd-bts" key={n}>
            <StatusPill input={input} onSession={() => {}} onUnqueue={() => {}} />
            <span className="rd-btk">{n}</span>
          </div>
        ))}
      </R>
      <R n="Toast">
        <Toast action="Rückgängig">Gesendet an Jana</Toast>
      </R>
    </section>
  );
}

/** The spacing rules (DESIGN.md "Spacing"), drawn with the tokens themselves; the numbers are read from them. */
const SCALE = ["--s05", "--s1", "--s15", "--s2", "--s3", "--s4", "--s6", "--s8", "--page-m", "--page-l"];
const ROLES: [label: string, token: string, compact?: string][] = [
  ["Icon zu Text", "--gap-icon"],
  ["Dichte Gruppe", "--gap-dense"],
  ["Gruppe", "--gap"],
  ["Gruppen in einer Leiste", "--gap-bar", "--gap-bar-c"],
  ["Bedienelement, seitlich", "--pad-ctl", "--pad-ctl-sm"],
  ["Zeile, senkrecht", "--pad-row-y"],
  ["Zeile, seitlich", "--pad-row-x"],
  ["Karte, innen", "--pad-card", "--pad-card-c"],
  ["Karte unter Karte", "--gap-card"],
  ["Abschnitte", "--gap-sec", "--gap-sec-l"],
  ["Spaltenrand", "--pad-col", "--pad-col-c"],
  ["Session-Kopf, Rand", "--pad-head"],
];
const HEIGHTS: [label: string, token: string][] = [["Chip", "--h-chip"], ["Klein", "--h-sm"], ["Normal", "--h"], ["Leiste", "--h-bar"], ["Composer", "--h-comp"], ["Zeile", "--h-row"], ["Kopf", "--h-head"]];

/** A token's length in px, as the page has it. */
function Px({ token }: { token: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [px, setPx] = useState("");
  useLayoutEffect(() => setPx(String(ref.current!.offsetWidth)), [token]);
  return (
    <span className="rd-abn">
      {px}
      <span ref={ref} className="rd-abr" style={{ width: `var(${token})` }} />
    </span>
  );
}
/** Two blocks with the distance between them. */
const Gap = ({ token }: { token: string }) => (
  <span className="rd-abm" aria-hidden>
    <i />
    <b style={{ width: `var(${token})` }} />
    <i />
  </span>
);

function SpacingColumn({ dark }: { dark: boolean }) {
  return (
    <section className={"rd-btp" + (dark ? " rd-dark" : " rd-light")} aria-label={dark ? "Dunkel" : "Hell"}>
      <h2>{dark ? "Dunkel" : "Hell"}</h2>
      <div className="rd-abl">
        <h3>Skala</h3>
        <ul>
          {SCALE.map((t) => (
            <li key={t}>
              <span>{t === "--s05" || t === "--s15" ? "Nur im Bauteil" : t.startsWith("--page") ? "Nur Seitenrand" : ""}</span>
              <Gap token={t} />
              <code>{t}</code>
              <Px token={t} />
            </li>
          ))}
        </ul>
        <h3>Rollen</h3>
        <ul>
          {ROLES.flatMap(([label, ...ts]) =>
            ts.map((t, i) => (
              <li key={t}>
                <span>{i ? <small>{t === "--gap-sec-l" ? "groß" : "kompakt"}</small> : label}</span>
                <Gap token={t!} />
                <code>{t}</code>
                <Px token={t!} />
              </li>
            )),
          )}
        </ul>
      </div>
      <h3>Höhen, eine je Leiste</h3>
      <div className="rd-abh">
        {HEIGHTS.map(([label, t]) => (
          <div className="rd-bts" key={t}>
            <span className="rd-abb" style={{ height: `var(${t})` }}>
              <Px token={t} />
            </span>
            <span className="rd-btk">{label}</span>
          </div>
        ))}
      </div>
      <h3>Innenradius ist Außenradius minus Abstand</h3>
      <div className="rd-abx" aria-hidden>
        <span />
      </div>
    </section>
  );
}

export function Abstaende() {
  return (
    <div className="rd-btg">
      <SpacingColumn dark={false} />
      <SpacingColumn dark />
    </div>
  );
}

export function Bauteile({ start = "teile" }: { start?: "teile" | "abstaende" }) {
  const [tab, setTab] = useState(start);
  // The open slash menu scrolls itself into view: the page still starts at its head.
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => void (page.current!.scrollTop = 0), [tab]);
  return (
    <div className="rd-pad rd-bt" ref={page}>
      <h1 className="rd-h1">Bauteile</h1>
      <Tabs value={tab} onChange={setTab} options={[["teile", "Alle Bauteile"], ["abstaende", "Abstände"]]} />
      <p className="rd-sub">{tab === "teile" ? "Jedes Bauteil in jedem Zustand, hell und dunkel nebeneinander." : "Eine Skala, feste Rollen: erst die Rolle nehmen, eine Stufe nur, wo keine passt. Geschwister trennt der Container."}</p>
      {tab === "abstaende" ? (
        <Abstaende />
      ) : (
        <div className="rd-btg">
          <Column dark={false} />
          <Column dark />
        </div>
      )}
    </div>
  );
}

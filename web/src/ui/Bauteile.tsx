// Bauteile (features.redesign): every component in every state, light and dark side by side.
// The reference for anyone touching the redesign. Mirrors the Bauteile page of jeff-app-mockup.html v16.
import { useState, type ReactNode } from "react";
import { ArtifactCard } from "./views/chat/Artifact.tsx";
import type { Artifact } from "../lib/answer.ts";
import { AreaLine, Avatar, Button, Card, CardBody, CardFoot, CardHead, Chip, Composer, Dot, Field, Icon, IconButton, JeffAvatar, JeffStatic, Kbd, LinkButton, Logo, Menu, MenuItem, Range, Row, Segmented, Swatch, Switch, Tabs, Tag, Toast, WorkDot } from "./ui.tsx";

const LAB = ["Ruhe", "Hover", "Gedrückt", "Fokus", "Aus"];
// Artifact cards with a fixed state (no server call): a PDF, a draft, a spreadsheet, a missing file.
const ART: Artifact = { path: "/bauteile/angebot-muster-v2.pdf", kind: "document", title: "Angebot Muster Immobilien", version: "v2", draft: false, ext: "pdf" };
const ART_INFO = { size: 48 * 1024, mtime: new Date(2026, 11, 8, 20, 31).getTime(), type: "application/pdf" };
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

function Column({ dark }: { dark: boolean }) {
  const [text, setText] = useState("");
  const [sw, setSw] = useState(true);
  const [seg, setSeg] = useState<"solid" | "glass" | "clear">("solid");
  const [tab, setTab] = useState<"ding" | "person">("ding");
  const k = dark ? "d" : "l";
  return (
    <section className={"rd-btp" + (dark ? " rd-dark" : "")} aria-label={dark ? "Dunkel" : "Hell"}>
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
        <Tag color="#64748b" onClick={() => {}}>acme</Tag>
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
      <R n="Menü">
        <Menu className="still" style={{ width: 220 }} label="Bereich">
          <MenuItem>
            <Swatch color="#64748b" size={12} />
            <span className="rd-sp">acme</span>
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
      <R n="Artefakt">
        <div className="rd-col" style={{ gap: 4, width: "100%" }}>
          {LAB.map((l, i) => (
            <div className="rd-bts" key={l} style={{ alignItems: "stretch" }}>
              <ArtifactCard a={ART} state={ART_INFO} className={ST[i]} disabled={i === 4} />
              <span className="rd-btk">{l}</span>
            </div>
          ))}
          <div className="rd-bts" style={{ alignItems: "stretch" }}>
            <ArtifactCard a={{ ...ART, draft: true }} state={ART_INFO} />
            <span className="rd-btk">Entwurf</span>
          </div>
          <div className="rd-bts" style={{ alignItems: "stretch" }}>
            <ArtifactCard a={{ ...ART, path: "/bauteile/kalkulation.xlsx", kind: "spreadsheet", title: "Kalkulation Muster", version: "", ext: "xlsx" }} state={{ ...ART_INFO, size: 21 * 1024, mtime: ART_INFO.mtime - 120000 }} className="open" />
            <span className="rd-btk">Offen in der Pane</span>
          </div>
          <div className="rd-bts" style={{ alignItems: "stretch" }}>
            <ArtifactCard a={{ ...ART, path: "/bauteile/seite.html", kind: "site", title: "Landingpage Entwurf", version: "", ext: "html" }} state="missing" />
            <span className="rd-btk">Nicht erreichbar</span>
          </div>
        </div>
      </R>
      <R n="Zeile">
        <Row isStatic icon={<Logo k="gmail" />} title="Titel der Zeile" line={<AreaLine color="#b08a4f">Kunden · Client</AreaLine>} />
        <Row isStatic on icon={<Logo k="jeff" />} title="Ausgewählte Zeile" line={<AreaLine color="#64748b">acme</AreaLine>} />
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
          <span className="rd-btk">Arbeitet</span>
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
          Arbeitet
        </span>
        <span className="rd-status">
          <Dot kind="b" />
          Braucht dich
        </span>
        <span className="rd-status">
          <Dot kind="g" />
          Fertig
        </span>
      </R>
      <R n="Taste">
        <Kbd>esc</Kbd>
        <Kbd>⌘J</Kbd>
      </R>
      <R n="Link">
        <LinkButton>Ansehen</LinkButton>
        <LinkButton>In Mail öffnen ↗</LinkButton>
      </R>
      <R n="Toast">
        <Toast action="Rückgängig">Gesendet an Jana</Toast>
      </R>
    </section>
  );
}

export function Bauteile() {
  return (
    <div className="rd-pad rd-bt">
      <h1 className="rd-h1" style={{ fontSize: "var(--t-title)", paddingLeft: 10 }}>
        Bauteile
      </h1>
      <p className="rd-sub" style={{ marginTop: 12, paddingLeft: 10 }}>
        Jedes Bauteil in jedem Zustand, hell und dunkel nebeneinander.
      </p>
      <div className="rd-btg">
        <Column dark={false} />
        <Column dark />
      </div>
    </div>
  );
}

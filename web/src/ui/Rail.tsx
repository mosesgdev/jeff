// The rail: open (200px, labels) or collapsed (64px, icons). It has no panel of its own, only two pills on
// the ground: the toggle, Jeff, the Eingang and the areas share one floating pill, the modules and the user
// menu another. Top: Jeff, the Eingang, the areas. Bottom:
// the modules Jeff really has (Buzz, Mail, WhatsApp, Kalender, Browser), then the user menu. A module without a backend is
// not in the rail ("real data or nothing").
import { useRef, useState, type ReactNode } from "react";
import { post, type JeffConfig } from "../lib/api.ts";
import { useContextMenu } from "./ContextMenu.tsx";
import type { AreaLook } from "./areas.ts";
import type { View } from "./nav.ts";
import { useSideAction } from "./sideButton.ts";
import { Face, Icon, JeffAvatar, Kbd, Logo, ME_PICTURE, Menu, MenuItem, Spinner, Swatch, useDismiss, type JeffMode } from "./ui.tsx";

const RAIL_KEY = "jeff.rail";

/** A one-time code for the iPhone app (10 minutes). The phone enters it in Einstellungen with the address. */
async function pairPhone() {
  try {
    const r = await post<{ code: string; url: string }>("/api/devices/code");
    window.alert(`iPhone koppeln\n\nAuf dem iPhone in Jeff → Einstellungen:\nServer: ${r.url}\nCode: ${r.code}\n\nDer Code gilt 10 Minuten. Das iPhone muss im Tailnet sein (Tailscale an).`);
  } catch (e) {
    window.alert(`Kopplung nicht möglich: ${e instanceof Error ? e.message : e}`);
  }
}

function Item({ c, on, onClick, onMenu, icon, label, aria, right, dot, expanded }: { c: boolean; on?: boolean; onClick: () => void; onMenu?: (e: React.MouseEvent) => void; icon: ReactNode; label: string; aria?: string; right?: ReactNode; dot?: boolean; expanded?: boolean }) {
  if (c)
    return (
      <button type="button" className={"rd-ri" + (on ? " on" : "")} onClick={onClick} onContextMenu={onMenu} data-tip={label} aria-label={aria ?? label} aria-current={on ? "page" : undefined} aria-expanded={expanded}>
        {icon}
        {dot && <span className="bd" />}
      </button>
    );
  return (
    <button type="button" className={"rd-nv" + (on ? " on" : "")} onClick={onClick} onContextMenu={onMenu} aria-label={aria} aria-current={on ? "page" : undefined} aria-expanded={expanded}>
      <span className="rd-nic">{icon}</span>
      <span className="rd-tr rd-sp" style={{ textAlign: "left" }}>
        {label}
      </span>
      {right}
    </button>
  );
}

export interface RailProps {
  ws: JeffConfig;
  view: View;
  go: (v: View) => void;
  areas: AreaLook[];
  /** Area of the page on screen (an area page or a session in it). */
  curArea: string | null;
  /** Areas with a running / a waiting session. */
  running: Set<string>;
  waiting: Set<string>;
  need: number;
  jeffMode: JeffMode;
  online: boolean;
  /** Opens Aussehen; with a place, on that Bereich. */
  onLooks: (place?: string) => void;
  /** Opens a Bereich's settings (logo, name, colour). */
  onSettings: (place: string) => void;
  mailCount: number;
  /** Fokusmodus on, and its switch (index.tsx, ⌘⇧F). */
  focus?: boolean;
  onFocus?: () => void;
  /** WhatsApp chats with unread messages; null = WhatsApp is not set up here, no entry. */
  waCount: number | null;
  /** Start folded (64px) or open (200px); unset = as last time on this device (localStorage). For Elyx and previews. */
  collapsed?: boolean;
}

export function Rail(p: RailProps) {
  const [c, setC] = useState(() => {
    if (p.collapsed !== undefined) return p.collapsed;
    try {
      return (localStorage.getItem(RAIL_KEY) ?? "o") === "c";
    } catch {
      return true;
    }
  });
  const toggle = () => {
    setC(!c);
    try {
      localStorage.setItem(RAIL_KEY, !c ? "c" : "o");
    } catch {
      /* not remembered */
    }
  };
  // The one sidebar button (sideButton.ts): it brings a folded list or the hidden session back, else opens/closes the rail.
  const side = useSideAction();
  const tgl = side ? side.label : c ? "Leiste öffnen" : "Leiste schließen";
  const [umenu, setUmenu] = useState(false);
  const ctx = useContextMenu();
  const um = useRef<HTMLDivElement>(null);
  useDismiss(umenu, () => setUmenu(false), um);
  const on = (v: View) => p.view === v;
  const go = (v: View) => {
    setUmenu(false);
    p.go(v);
  };
  const userName = p.ws.user.name;
  const status = p.online ? `${p.ws.agent.name} verbunden` : `${p.ws.agent.name} offline`;

  return (
    <nav className={"rd-rail" + (c ? " c" : "")} aria-label="Navigation">
      <div className="rd-rpill rd-rnav">
      <div className="rd-rtg">
        <button type="button" className="rd-ri" onClick={side ? side.run : toggle} data-tip={tgl} aria-label={tgl}>
          <Icon name="rail" size={18} />
        </button>
      </div>
      <Item c={c} on={on("heute")} onClick={() => go("heute")} icon={<Icon name="calck" />} label="Heute" />
      <button type="button" className="rd-jhead" onClick={() => go("jeff")} aria-label={`${p.ws.agent.name}, ⌘J`} aria-current={on("jeff") ? "page" : undefined} data-tip={c ? `${p.ws.agent.name} · ⌘J` : undefined}>
        <JeffAvatar k="rail" size={c ? 44 : 76} mode={p.jeffMode} badge />
        {!c && (
          <span className="rd-jlab">
            {p.ws.agent.name}
            <Kbd>⌘J</Kbd>
          </span>
        )}
      </button>
      <Item c={c} on={on("eingang")} onClick={() => go("eingang")} icon={<Icon name="inbox" />} label="Eingang" aria={`Eingang, ${p.need} warten`} dot={p.need > 0} right={p.need ? <span className="n b">{p.need}</span> : null} />
      <div className="rd-rgrp">
        {!c && <div className="rd-rlbl" style={{ paddingTop: 18 }}>Bereiche</div>}
        {p.areas.map((a) => (
          <Item
            key={a.id}
            c={c}
            on={p.curArea === a.id}
            onClick={() => go(`bereich:${a.id}`)}
            onMenu={(e) => ctx.show(e, [{ heading: a.name }, { label: "Einstellungen …", icon: "gear", run: () => p.onSettings(a.id) }, { label: "Aussehen …", icon: "palette", run: () => p.onLooks(a.id) }])}
            label={a.name}
            icon={
              <Swatch color={a.color} logo={a.logo} logoFull={a.logoFull} size={a.logo ? (c ? 22 : 18) : 16} round={c && !!a.logo}>
                {p.waiting.has(a.id) ? <i className="rd-rdot b" data-tip="Braucht dich" /> : p.running.has(a.id) ? <i className="rd-rdot run" data-tip="Läuft"><Spinner size={8} /></i> : null}
              </Swatch>
            }
          />
        ))}
      </div>
      </div>
      <div className="rd-rpill rd-rmods">
        {!c && <div className="rd-rlbl" style={{ paddingTop: 12 }}>Module</div>}
        <Item c={c} on={on("buzz")} onClick={() => go("buzz")} icon={<Logo k="buzz" />} label="Buzz" />
        <Item c={c} on={on("mail")} onClick={() => go("mail")} icon={<Logo k="gmail" />} label="Mail" right={p.mailCount ? <span className="n">{p.mailCount}</span> : null} />
        {p.waCount !== null && <Item c={c} on={on("whatsapp")} onClick={() => go("whatsapp")} icon={<Logo k="wa" />} label="WhatsApp" right={p.waCount ? <span className="n">{p.waCount}</span> : null} />}
        <Item c={c} on={on("kalender")} onClick={() => go("kalender")} icon={<Icon name="cal" />} label="Kalender" />
        <Item c={c} on={on("browser")} onClick={() => go("browser")} icon={<Icon name="web" />} label="Browser" />
      <div ref={um} className="rd-ruser" style={{ width: c ? undefined : "100%" }}>
        {c ? (
          <button type="button" className="rd-me" onClick={() => setUmenu(!umenu)} data-tip={`${userName} · ${status}`} aria-label="Menü" aria-expanded={umenu}>
            <Face name={userName} src={ME_PICTURE} />
            <span className={"rd-dot" + (p.online ? " g" : "")} />
          </button>
        ) : (
          <button type="button" className="rd-ubtn" onClick={() => setUmenu(!umenu)} aria-expanded={umenu}>
            <span className="rd-me"><Face name={userName} src={ME_PICTURE} /></span>
            <span className="rd-col">
              <span style={{ fontSize: 12.5, color: "var(--railink)" }}>{userName}</span>
              <span className="rd-row" style={{ gap: 6, fontSize: 11.5, color: "var(--ink4)", whiteSpace: "nowrap" }}>
                <span className={"rd-dot" + (p.online ? " g" : "")} />
                {status}
              </span>
            </span>
          </button>
        )}
        {umenu && (
          <Menu className="rd-umenu" style={{ left: c ? 84 : 220 }} label="Menü">
            <p className="rd-lbl">
              {userName} · {status}
            </p>
            <MenuItem onClick={() => (setUmenu(false), p.onLooks())} data-looks-open>
              <span className="rd-sp">Aussehen …</span>
              <Kbd>⌘,</Kbd>
            </MenuItem>
            {p.onFocus && (
              <MenuItem onClick={() => (setUmenu(false), p.onFocus?.())}>
                <span className="rd-sp">{p.focus ? "Fokusmodus beenden" : "Fokusmodus"}</span>
                <Kbd>⌘⇧F</Kbd>
              </MenuItem>
            )}
            <MenuItem onClick={() => (setUmenu(false), void pairPhone())}>
              <span className="rd-sp">iPhone koppeln …</span>
            </MenuItem>
            <MenuItem onClick={() => go("bauteile")}>
              <span className="rd-sp">Bauteile</span>
              <Icon name="right" size={12} />
            </MenuItem>
          </Menu>
        )}
      </div>
      </div>
      {ctx.node}
    </nav>
  );
}

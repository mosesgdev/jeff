// The navbar (Alex, 19 Dec, after Elyx Desktop and Jeff's topbar-v2 of 18 Dec): the second navigation form beside the
// collapsed rail, switched with ⌘⇧S (lib/navMode.ts). Three islands float at the top:
//   left:   the macOS traffic lights inside the island (the Mac app places the real ones there; in a browser tab three
//           quiet dots keep the place), Jeff, Eingang with its count, the Bereich switch "… ▾"
//   middle: back, forward, "Suchen oder Jeff fragen" (the Mac launcher, ⌘Space; without it ⌘J: Jeff's page), the phone:
//           "Jeff anrufen" (lib/phone.ts), while a call runs it hangs up
//   right:  the modules as icons, the side column switch, the avatar
// The Bereich dropdown shows, per Bereich, what waits there (blue count) or runs (ring), as Version 3's list does.
// Under a Bereich stand its coordinators (Alex, 29 Dec), one quiet line each: one click to any of them.
// From 900 to 1100px (Alex, 23 Dec: at 955px the side column switch lay outside the window) the five modules fold into
// one menu button ("Module", its icon the open module's), the search keeps only its icon and words as room allows and
// the Bereich's name gives way first; the side column switch, focus and the avatar always stay. From 1101px unchanged.
import { Fragment, useRef, useState, type CSSProperties } from "react";
import { coordinated } from "../lib/coordinator.ts";
import { projectColor } from "../lib/projectColor.ts";
import type { Project } from "../lib/projects.ts";
import { inCall, stopLive, useLive } from "../lib/gptlive.ts";
import { openLauncher, useLauncher } from "../lib/launcher.ts";
import type { AreaLook } from "./areas.ts";
import type { View } from "./nav.ts";
import { Face, Icon, JeffAvatar, Kbd, Menu, MenuItem, ME_PICTURE, Spinner, Swatch, cx, useDismiss, useMedia, type IconName, type JeffMode } from "./ui.tsx";

/** A button that opens a menu does so on the press, not on the release (Alex, 29 Dec: "Bereich wählen" opened only when
 *  he hit a certain spot). A click needs both on the same element: the button shrank under the pointer, and while a
 *  session runs the counts beside it move it, so a press near its edge was released next to it and nothing happened.
 *  The click after a press is that press; one without it (keyboard, VoiceOver) opens the menu itself. */
export function menuPress(toggle: () => void, pressed: { current: boolean }) {
  return {
    onPointerDown: (e: { button: number }) => {
      if (e.button !== 0) return;
      pressed.current = true;
      toggle();
    },
    onClick: (e: { detail: number }) => {
      if (e.detail === 0 || !pressed.current) toggle();
      pressed.current = false;
    },
  };
}

/** The modules in the navbar's right island, in this order. */
const MODULES: [View, IconName, string][] = [
  ["buzz", "buzz", "Buzz"],
  ["mail", "mail", "Mail"],
  ["whatsapp", "wa", "WhatsApp"],
  ["kalender", "cal", "Kalender"],
  ["browser", "web", "Browser"],
];
/** Up to this width the modules are one menu (DESIGN.md "Navbar schmal"). */
export const TB_NARROW = 1100;

export type AreaSum = { need: number; run: number };

function Sum({ s }: { s?: AreaSum }) {
  if (s?.need) return <span className="tb-sum w" aria-label={`${s.need} brauchen dich`}>{s.need}</span>;
  if (s?.run) return <span className="tb-sum run" aria-label={`${s.run} laufen`}><Spinner size={10} /></span>;
  return null;
}

export function TopBar({ projectsOf, curProject, onProject, view, go, onAsk, onCall, areas, curArea, sums, need, jeffMode, user, agent, side, onSide, focus, onFocus, mockLights }: { /** the projects per Bereich: those with their coordinator on stand under it in the menu */ projectsOf?: (area: string) => Project[] | null; curProject?: string | null; onProject?: (area: string, project: string) => void; /** Elyx: paint the traffic lights (the Mac app has real ones). */ mockLights?: boolean; view: string; go: (v: View) => void; /** ⌘J: Jeff's page, the cursor in its text field. */ onAsk: () => void; /** "Jeff anrufen" (lib/phone.ts). */ onCall?: () => void; areas: AreaLook[]; curArea: string | null; sums: Record<string, AreaSum>; need: number; jeffMode: JeffMode; user: string; agent: string; side: boolean; onSide: () => void; focus?: boolean; onFocus?: () => void }) {
  const mac = document.body.classList.contains("shell-mac");
  const launcher = useLauncher();
  const calling = inCall(useLive());
  const keys = launcher ? launcher.shortcut : "⌘J";
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), box);
  const narrow = useMedia(`(max-width: ${TB_NARROW}px)`);
  const [modOpen, setModOpen] = useState(false);
  const modBox = useRef<HTMLDivElement>(null);
  useDismiss(modOpen, () => setModOpen(false), modBox);
  const areaPress = menuPress(() => setOpen(!open), useRef(false));
  const modPress = menuPress(() => setModOpen(!modOpen), useRef(false));
  const curMod = MODULES.find(([k]) => k === view);
  const cur = areas.find((a) => a.id === curArea);
  const coords = (a: string) => (onProject ? coordinated(projectsOf?.(a)) : []);
  // What waits elsewhere: the switch carries it, so nothing is missed while another Bereich is open.
  const elsewhere = areas.filter((a) => a.id !== curArea).reduce((n, a) => n + (sums[a.id]?.need ?? 0), 0);
  const mod = (k: View, icon: IconName, label: string) => (
    <button key={k} type="button" className={cx("tb-ib", view === k && "on")} onClick={() => go(k)} aria-label={label} data-tip={label} aria-current={view === k ? "page" : undefined}>
      <Icon name={icon} size={17} />
    </button>
  );
  return (
    <header className="tb" aria-label="Navigation">
      <div className="tb-isl tb-l">
        {/* Room for the traffic lights only where they are (Alex, 23 Dec): the Mac app places the real ones here
            (body.shell-mac, app/lights.cjs); a browser has none, so no gap; Elyx paints them for the design. */}
        {(mac || mockLights) && (
          <span className={cx("tb-lights", mac && "native")} aria-hidden>
            {!mac && (
              <>
                <i />
                <i />
                <i />
              </>
            )}
          </span>
        )}
        <button type="button" className={cx("tb-b", view === "heute" && "on")} onClick={() => go("heute")} aria-current={view === "heute" ? "page" : undefined}>
          <span>Heute</span>
        </button>
        <button type="button" className={cx("tb-b", view === "jeff" && "on")} onClick={() => go("jeff")} aria-current={view === "jeff" ? "page" : undefined}>
          <JeffAvatar k="tb" size={22} mode={jeffMode} />
          <span>{agent}</span>
        </button>
        <button type="button" className={cx("tb-b", view === "eingang" && "on")} onClick={() => go("eingang")} aria-label={`Eingang, ${need} warten`}>
          <span>Eingang</span>
          {need > 0 && <span className="tb-count">{need}</span>}
        </button>
        <div ref={box} className="tb-area">
          <button type="button" className={cx("tb-b tb-sel", open && "on")} {...areaPress} aria-haspopup="menu" aria-expanded={open}>
            {cur ? <Swatch color={cur.color} logo={cur.logo} logoFull={cur.logoFull} size={18} /> : <Icon name="grid" size={16} />}
            <span className="tb-an">{cur?.name ?? "Bereich wählen"}</span>
            {elsewhere > 0 && <span className="tb-sum w" aria-label={`${elsewhere} warten in anderen Bereichen`}>{elsewhere}</span>}
            <Icon name="down" size={12} />
          </button>
          {open && (
            <Menu className="tb-menu" label="Bereiche">
              {areas.map((a) => (
                <Fragment key={a.id}>
                <MenuItem className={cx("tb-mi", a.id === curArea && "on")} onClick={() => (setOpen(false), go(`bereich:${a.id}` as View))}>
                  <Swatch color={a.color} logo={a.logo} logoFull={a.logoFull} size={20} />
                  <span className="tb-an">{a.name}</span>
                  <Sum s={sums[a.id]} />
                  {a.id === curArea && !coords(a.id).some((p) => p.id === curProject) && <Icon name="check" size={13} />}
                </MenuItem>
                {coords(a.id).map((p) => {
                  const here = a.id === curArea && p.id === curProject;
                  return (
                    <MenuItem key={p.id} className={cx("tb-mi tb-co", here && "on")} aria-label={`Koordinator ${p.name}, ${a.name}`} aria-current={here ? "page" : undefined} onClick={() => (setOpen(false), onProject?.(a.id, p.id))}>
                      <span className="st-pi" style={{ "--p": projectColor(p.id) } as CSSProperties} aria-hidden>{p.name.trim().charAt(0).toUpperCase()}</span>
                      <span className="tb-an">{p.name}</span>
                      {here && <Icon name="check" size={13} />}
                    </MenuItem>
                  );
                })}
                </Fragment>
              ))}
            </Menu>
          )}
        </div>
      </div>
      <div className="tb-isl tb-m">
        <button type="button" className="tb-ib" onClick={() => history.back()} aria-label="Zurück (⌘[)" data-tip="Zurück · ⌘[">
          <Icon name="left" size={16} />
        </button>
        <button type="button" className="tb-ib" onClick={() => history.forward()} aria-label="Vor (⌘])" data-tip="Vor · ⌘]">
          <Icon name="right" size={16} />
        </button>
        <button type="button" className="tb-search" onClick={() => void openLauncher(onAsk)}>
          <Icon name="search" size={15} />
          <span className="tb-ph">Suchen oder {agent} fragen</span>
          {keys && <Kbd>{keys}</Kbd>}
        </button>
        {onCall && (
          <button type="button" className={cx("tb-ib", "tb-call", calling && "on")} onClick={calling ? stopLive : onCall} aria-label={calling ? "Auflegen" : `${agent} anrufen`} data-tip={calling ? "Auflegen" : `${agent} anrufen`}>
            <Icon name="phone" size={17} />
          </button>
        )}
      </div>
      <div className="tb-isl tb-r">
        {narrow ? (
          <div ref={modBox} className="tb-mods">
            <button type="button" className={cx("tb-ib", (curMod || modOpen) && "on")} {...modPress} aria-haspopup="menu" aria-expanded={modOpen} aria-label={curMod ? `Module: ${curMod[2]}` : "Module"} data-tip="Buzz, Mail, WhatsApp, Kalender, Browser">
              <Icon name={curMod ? curMod[1] : "grid"} size={17} />
            </button>
            {modOpen && (
              <Menu className="tb-menu tb-modmenu" label="Module">
                {MODULES.map(([k, icon, label]) => (
                  <MenuItem key={k} className={cx("tb-mi", view === k && "on")} onClick={() => (setModOpen(false), go(k))} aria-current={view === k ? "page" : undefined}>
                    <Icon name={icon} size={16} />
                    <span className="tb-an">{label}</span>
                    {view === k && <Icon name="check" size={13} />}
                  </MenuItem>
                ))}
              </Menu>
            )}
          </div>
        ) : (
          MODULES.map(([k, icon, label]) => mod(k, icon, label))
        )}
        <span className="tb-div" aria-hidden />
        <button type="button" className={cx("tb-ib", side && "on")} onClick={onSide} aria-label="Seitenspalte" aria-pressed={side} data-tip="Seitenspalte">
          <Icon name="side" size={17} />
        </button>
        {onFocus && (
          <button type="button" className={cx("tb-ib", focus && "on")} onClick={onFocus} aria-label="Fokusmodus (⌘⇧F)" aria-pressed={!!focus} data-tip="Fokusmodus · ⌘⇧F">
            <Icon name="focus" size={17} />
          </button>
        )}
        <span className="rd-me tb-me" aria-label={user}>
          <Face name={user} src={ME_PICTURE} />
        </span>
      </div>
    </header>
  );
}

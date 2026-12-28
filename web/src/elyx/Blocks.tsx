// Larger parts of Jeff's screens as single code components for the Elyx canvas, filled with the anonymized
// fixture data (fixture.json): the navbar, the collapsed rail, a Bereich's context column, its session list. Real components; only for design.
import type { CSSProperties, ReactNode } from "react";
import { Rail } from "../ui/Rail.tsx";
import { TopBar, type AreaSum } from "../ui/TopBar.tsx";
import { ownKind } from "../lib/homeStatus.ts";
import { Bereich } from "../ui/views/Bereich.tsx";
import { KontextSide } from "../ui/views/Side.tsx";
import { areaLooks, DARK_GROUND, GLOBAL_GROUND } from "../ui/areas.ts";
import type { JeffConfig } from "../lib/api.ts";
import type { Session } from "../lib/sessions.ts";
import fixture from "./fixture.json";
import { needItems } from "./Screens.tsx";

const ws = fixture.api["/api/config"] as unknown as JeffConfig;
const sessions = (fixture.api["/api/sessions"] as unknown as { sessions: Session[] }).sessions;
const areas = areaLooks(ws);
const jeffArea = { id: "", name: ws.agent.name, color: "#56677f", ground: GLOBAL_GROUND, groundDark: DARK_GROUND };
const nop = () => {};
const on = (f: (s: Session) => boolean) => new Set(sessions.filter((s) => f(s) && s.area).map((s) => s.area!));

function Ground({ area, dark, children, row }: { area: string; dark?: boolean; children: ReactNode; row?: boolean }) {
  const a = areas.find((x) => x.id === area);
  const ground = a ? (dark ? a.groundDark : a.ground) : dark ? DARK_GROUND : GLOBAL_GROUND;
  return (
    <div className={"rd rd-root" + (dark ? " dark" : "")} style={{ "--ground": ground, width: "100%", height: "100%", display: row ? "flex" : "block" } as CSSProperties}>
      {children}
    </div>
  );
}

/** The navbar on top (TopBar.tsx), Jeff's main navigation (Alex, 22 Dec): three islands. */
export function NavbarBlock({ area = "immo", dark = false }: { area?: string; dark?: boolean }) {
  const sums: Record<string, AreaSum> = {};
  for (const s of sessions) {
    if (s.archived || s.side || !s.area) continue;
    const k = ownKind(s).k;
    const x = (sums[s.area] ??= { need: 0, run: 0 });
    if (k === "need") x.need++;
    else if (k === "run") x.run++;
  }
  return (
    <Ground area={area} dark={dark}>
      <TopBar mockLights onCall={nop} view={area ? `bereich:${area}` : "jeff"} go={nop} onAsk={nop} areas={areas} curArea={area || null} sums={sums} need={needItems.length} jeffMode="idle" user={ws.user.name} agent={ws.agent.name} side onSide={nop} />
    </Ground>
  );
}

/** The rail (second form per device, ⌘⇧S): Jeff, Eingang and the Bereiche in the top pill, the modules and the user in the bottom one. */
export function RailBlock({ area = "immo", dark = false, collapsed = false }: { area?: string; dark?: boolean; /** folded to 64px */ collapsed?: boolean }) {
  return (
    <Ground area={area} dark={dark} row>
      <Rail ws={ws} view={area ? `bereich:${area}` : "jeff"} go={nop} areas={areas} curArea={area || null} running={on((s) => s.state === "running")} waiting={on((s) => s.state === "waiting" || s.state === "replied")} need={needItems.length} jeffMode="idle" online onLooks={nop} onSettings={nop} mailCount={0} waCount={0} collapsed={collapsed} />
    </Ground>
  );
}

/** A Bereich's context column (the side card beside the sheet): Eingang, Termine, Meetings, Dokumente, Notizen, Memory. */
export function ContextColumn({ area = "immo", dark = false, moreOpen }: { area?: string; dark?: boolean; /** "Mehr" open (Jeff's own column, area "") */ moreOpen?: boolean }) {
  const a = areas.find((x) => x.id === area) ?? jeffArea;
  return (
    <Ground area={area} dark={dark} row>
      <KontextSide area={a.id} areaName={a.name} project={null} need={needItems.filter((x) => !a.id || x.area === a.id)} onItem={nop} onEingang={nop} onMeeting={nop} onDoc={nop} moreOpen={moreOpen} eingangOpen={false} />
    </Ground>
  );
}

/** A Bereich's sheet: title, project groups with their session rows (status, T3, btw, time), composer. */
export function SessionList({ area = "immo", dark = false }: { area?: string; dark?: boolean }) {
  const a = areas.find((x) => x.id === area) ?? jeffArea;
  return (
    <Ground area={area} dark={dark}>
      <div className="rd-split" style={{ height: "100%" }}>
        <div className="rd-split-l">
          <Bereich area={a} areas={[jeffArea, ...areas]} sessions={sessions} agent={ws.agent.name} fromEingang={new Set()} onSession={nop} open={null} openMeeting={null} project={null} onProject={nop} onMeeting={nop} />
        </div>
      </div>
    </Ground>
  );
}

// Whole Jeff screens for the Elyx canvas, assembled from the app's real components (Rail, Bereich, KontextSide,
// ThreadSplit, SessionView, MeetingView) the way web/src/ui/index.tsx assembles them, with the anonymized fixture data
// (fixture.json). Only for design: the app never imports this file. Callbacks are no-ops: a canvas does not navigate.
// The states the app keeps per device (navigation form, rail folded, list width, open groups, "Mehr") are props here,
// so the inspector can switch them. Like the app, a screen shows the navbar on top unless `nav: "left"` (Alex, 22 Dec).
import type { CSSProperties, ReactNode } from "react";
import { Rail } from "../ui/Rail.tsx";
import { TopBar, type AreaSum } from "../ui/TopBar.tsx";
import { ownKind } from "../lib/homeStatus.ts";
import { Bereich } from "../ui/views/Bereich.tsx";
import { KontextSide } from "../ui/views/Side.tsx";
import { ThreadSplit } from "../ui/Split.tsx";
import { SessionView } from "../ui/views/Session.tsx";
import { MeetingView } from "../ui/views/Meeting.tsx";
import { Tooltips } from "../ui/ui.tsx";
import { areaLooks, DARK_GROUND, GLOBAL_GROUND } from "../ui/areas.ts";
import { fromSession, type Item } from "../ui/eingang/model.ts";
import type { JeffConfig } from "../lib/api.ts";
import type { Session } from "../lib/sessions.ts";
import fixture from "./fixture.json";

const ws = fixture.api["/api/config"] as unknown as JeffConfig;
const sessions = (fixture.api["/api/sessions"] as unknown as { sessions: Session[] }).sessions;
const areas = areaLooks(ws);
const jeffArea = { id: "", name: ws.agent.name, color: "#56677f", ground: GLOBAL_GROUND, groundDark: DARK_GROUND };
const nop = () => {};

// What waits for Alex in the Eingang, as index.tsx counts it (sessions only: mail, Buzz and WhatsApp are not in the
// fixture): session items without a done, later or running mark in the Eingang's state.
type Ein = { done?: unknown; later?: unknown; work?: { session?: string; need?: unknown; finished?: unknown }; lastSession?: string };
const ein = ((fixture.api as Record<string, unknown>)["/api/eingang/state"] as { items?: Record<string, Ein> } | undefined)?.items ?? {};
const linked = new Set(Object.values(ein).flatMap((x) => [x.work?.session, x.lastSession]).filter(Boolean));
export const needItems: Item[] = sessions
  .filter((s) => !linked.has(s.id))
  .map(fromSession)
  .filter((x): x is Item => !!x && !x.auto)
  .filter((x) => {
    const s = ein[x.id];
    return !s?.done && !s?.later && !(s?.work && !s.work.need && !s.work.finished);
  })
  .sort((a, b) => b.since - a.since);

/** What a screen can be set to in the inspector. */
type Look = {
  /** Dark appearance (also set @with-context(appearance=dark) on the instance). */
  dark?: boolean;
  /** The navigation form (lib/navMode.ts): the navbar on top (unset, the app's default) or the rail on the left. */
  nav?: "top" | "left";
  /** With nav "left": the rail folded to 64px (the app keeps this per device). Designs show only the folded rail. */
  railCollapsed?: boolean;
  /** The narrow list's width beside an open session or meeting, px (280–560; the app's default 340). */
  listWidth?: number;
  /** Project groups all open (true) or all folded (false); unset = open where a session is. */
  /** "Mehr" at the foot of Jeff's own context column open. */
  moreOpen?: boolean;
  /** The context column's Eingang card open; unset = folded, as the app shows it (its items arrive after the first paint). */
  eingangOpen?: boolean;
};

function Shell({ area, dark, nav, railCollapsed, children }: { area: string | null; dark: boolean; nav?: "top" | "left"; railCollapsed?: boolean; children: ReactNode }) {
  const a = areas.find((x) => x.id === area);
  const ground = a ? (dark ? a.groundDark : a.ground) : dark ? DARK_GROUND : GLOBAL_GROUND;
  const running = new Set(sessions.filter((s) => s.state === "running" && s.area).map((s) => s.area!));
  const waiting = new Set(sessions.filter((s) => (s.state === "waiting" || s.state === "replied") && !s.archived && !s.side && s.area).map((s) => s.area!));
  const top = nav !== "left";
  const sums: Record<string, AreaSum> = {};
  for (const s of sessions) {
    if (s.archived || s.side || !s.area) continue;
    const k = ownKind(s).k;
    const x = (sums[s.area] ??= { need: 0, run: 0 });
    if (k === "need") x.need++;
    else if (k === "run") x.run++;
  }
  return (
    <div className={"rd rd-root" + (top ? " with-tb" : "") + (dark ? " dark" : "")} style={{ "--ground": ground, width: "100%", height: "100%", minHeight: 900 } as CSSProperties}>
      {top && <TopBar onCall={nop} view={area ? `bereich:${area}` : "jeff"} go={nop} onAsk={nop} areas={areas} curArea={area} sums={sums} need={needItems.length} jeffMode="idle" user={ws.user.name} agent={ws.agent.name} side onSide={nop} />}
      {!top && <Rail ws={ws} view={area ? `bereich:${area}` : "jeff"} go={nop} areas={areas} curArea={area} running={running} waiting={waiting} need={needItems.length} jeffMode="idle" online onLooks={nop} onSettings={nop} mailCount={0} waCount={0} collapsed={railCollapsed} />}
      <main className="rd-stage">{children}</main>
      <Tooltips />
    </div>
  );
}

/** One place as the app lays it out (index.tsx `inArea`): the list on the sheet, and either the context column beside
 *  it or, with a session or meeting open, the pane (the list narrows to its column). */
function Place({ area, dark = false, nav, railCollapsed, listWidth, moreOpen, eingangOpen = false, open }: Look & { area: string; open?: { session?: string; meeting?: string } }) {
  const a = area ? (areas.find((x) => x.id === area) ?? areas[0]) : jeffArea;
  const base = a.id ? `bereich:${a.id}` : "jeff";
  const pane = open?.meeting ? (
    <MeetingView id={open.meeting} area={a} sessions={sessions} agent={ws.agent.name} onClose={nop} onSession={nop} onMeeting={nop} onProject={nop} />
  ) : open?.session ? (
    <SessionView all={sessions} onSession={nop} id={open.session} known={sessions.find((s) => s.id === open.session)} areas={areas} menuAreas={[jeffArea, ...areas]} onBuzz={nop} onJump={nop} agent={ws.agent.name} onArea={nop} onOrigin={nop} onClose={nop} backTo={a} />
  ) : null;
  return (
    <Shell area={a.id || null} dark={dark} nav={nav} railCollapsed={railCollapsed}>
      <div className={"rd-withside" + (pane ? "" : " side")} data-view={base}>
        <ThreadSplit
          pane={pane}
          onClose={nop}
          listWidth={listWidth}
          list={<Bereich area={a} areas={[jeffArea, ...areas]} sessions={sessions} agent={ws.agent.name} fromEingang={linked as Set<string>} onSession={nop} open={open?.session ?? null} openMeeting={open?.meeting ?? null} project={null} onProject={nop} onMeeting={nop} />}
        />
        {!pane && <KontextSide area={a.id} areaName={a.name} project={null} need={needItems.filter((x) => !a.id || x.area === a.id)} onItem={nop} onEingang={nop} onMeeting={nop} onDoc={nop} moreOpen={moreOpen} eingangOpen={eingangOpen} />}
      </div>
    </Shell>
  );
}

/** Jeff's main view (⌘J): one card per Bereich with what waits, runs and is new; the context column beside it. */
export function HomeScreen(p: Look) {
  return <Place {...p} area="" />;
}

/** A Bereich's page: its project list on the sheet, the context column (Eingang, Termine, Meetings, Dokumente, Notizen) beside it. */
export function BereichScreen({ area = "immo", ...p }: Look & { area?: string }) {
  return <Place {...p} area={area} />;
}

/** A session open beside its Bereich: the narrow list on the left, the transcript, the session's side column. */
export function SessionScreen({ area = "immo", ...p }: Look & { area?: string }) {
  return <Place {...p} area={area} open={{ session: fixture.session }} />;
}

/** A meeting open beside its Bereich: header, summary, transcript link, the series in the side column. */
export function MeetingScreen({ area = "immo", ...p }: Look & { area?: string }) {
  return <Place {...p} area={area} open={{ meeting: fixture.meeting }} />;
}

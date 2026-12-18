// Whole Jeff screens for the Elyx canvas, assembled from the app's real components (Rail, Bereich, KontextSide,
// ThreadSplit) the way web/src/ui/index.tsx assembles them, with the anonymized fixture data (fixture.json).
// Only for design: the app never imports this file. Callbacks are no-ops: a canvas does not navigate.
import type { CSSProperties } from "react";
import { Rail } from "../ui/Rail.tsx";
import { Bereich } from "../ui/views/Bereich.tsx";
import { KontextSide } from "../ui/views/Side.tsx";
import { ThreadSplit } from "../ui/Split.tsx";
import { SessionView } from "../ui/views/Session.tsx";
import { MeetingView } from "../ui/views/Meeting.tsx";
import { Tooltips } from "../ui/ui.tsx";
import { areaLooks, DARK_GROUND, GLOBAL_GROUND } from "../ui/areas.ts";
import type { JeffConfig } from "../lib/api.ts";
import type { Session } from "../lib/sessions.ts";
import fixture from "./fixture.json";

const ws = fixture.api["/api/config"] as unknown as JeffConfig;
const sessions = (fixture.api["/api/sessions"] as unknown as { sessions: Session[] }).sessions;
const areas = areaLooks(ws);
const jeffArea = { id: "", name: ws.agent.name, color: "#56677f", ground: GLOBAL_GROUND, groundDark: DARK_GROUND };
const nop = () => {};

function Shell({ area, dark, children }: { area: string | null; dark: boolean; children: React.ReactNode }) {
  const a = areas.find((x) => x.id === area);
  const ground = a ? (dark ? a.groundDark : a.ground) : dark ? DARK_GROUND : GLOBAL_GROUND;
  const running = new Set(sessions.filter((s) => s.state === "running" && s.area).map((s) => s.area!));
  const waiting = new Set(sessions.filter((s) => (s.state === "waiting" || s.state === "replied") && !s.archived && !s.side && s.area).map((s) => s.area!));
  return (
    <div className={"rd rd-root" + (dark ? " dark" : "")} style={{ "--ground": ground, width: "100%", height: "100%", minHeight: 900 } as CSSProperties}>
      <Rail ws={ws} view={area ? `bereich:${area}` : "jeff"} go={nop} areas={areas} curArea={area} running={running} waiting={waiting} need={24} jeffMode="idle" online onLooks={nop} onSettings={nop} mailCount={0} waCount={0} />
      <main className="rd-stage">{children}</main>
      <Tooltips />
    </div>
  );
}

type Place = { area: string; dark: boolean };

/** One place as the app lays it out (index.tsx `inArea`): the list on the sheet, and either the context column beside
 *  it or, with a session or meeting open, the pane (the list narrows to its column). */
function Place({ area, dark, open }: Place & { open?: { session?: string; meeting?: string } }) {
  const a = area ? (areas.find((x) => x.id === area) ?? areas[0]) : jeffArea;
  const base = a.id ? `bereich:${a.id}` : "jeff";
  const pane = open?.meeting ? (
    <MeetingView id={open.meeting} area={a} sessions={sessions} agent={ws.agent.name} onClose={nop} onSession={nop} onMeeting={nop} onProject={nop} />
  ) : open?.session ? (
    <SessionView all={sessions} onSession={nop} id={open.session} known={sessions.find((s) => s.id === open.session)} areas={areas} menuAreas={[jeffArea, ...areas]} onBuzz={nop} onJump={nop} agent={ws.agent.name} onArea={nop} onOrigin={nop} onClose={nop} backTo={a} />
  ) : null;
  return (
    <Shell area={a.id || null} dark={dark}>
      <div className={"rd-withside" + (pane ? "" : " side")} data-view={base}>
        <ThreadSplit
          pane={pane}
          onClose={nop}
          list={<Bereich area={a} areas={[jeffArea, ...areas]} sessions={sessions} agent={ws.agent.name} fromEingang={new Set()} onSession={nop} open={open?.session ?? null} openMeeting={open?.meeting ?? null} project={null} onProject={nop} onMeeting={nop} />}
        />
        {!pane && <KontextSide area={a.id} areaName={a.name} project={null} need={[]} onItem={nop} onEingang={nop} onMeeting={nop} onDoc={nop} />}
      </div>
    </Shell>
  );
}

/** Jeff's main view (⌘J): one card per Bereich with what waits, runs and is new; the context column beside it. */
export function HomeScreen({ dark = false }: { dark?: boolean }) {
  return <Place area="" dark={dark} />;
}

/** A Bereich's page: its project list on the sheet, the context column (Eingang, Termine, Meetings, Dokumente, Notizen) beside it. */
export function BereichScreen({ area = "immo", dark = false }: { area?: string; dark?: boolean }) {
  return <Place area={area} dark={dark} />;
}

/** A session open beside its Bereich: the narrow list on the left, the transcript, the session's side column. */
export function SessionScreen({ area = "immo", dark = false }: { area?: string; dark?: boolean }) {
  return <Place area={area} dark={dark} open={{ session: fixture.session }} />;
}

/** A meeting open beside its Bereich: header, summary, transcript link, the series in the side column. */
export function MeetingScreen({ area = "immo", dark = false }: { area?: string; dark?: boolean }) {
  return <Place area={area} dark={dark} open={{ meeting: fixture.meeting }} />;
}

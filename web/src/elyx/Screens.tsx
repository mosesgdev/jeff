// Whole Jeff screens for the Elyx canvas, assembled from the app's real components (Rail, Bereich, KontextSide,
// ThreadSplit) the way web/src/ui/index.tsx assembles them, with the anonymized fixture data (fixture.json).
// Only for design: the app never imports this file. Callbacks are no-ops: a canvas does not navigate.
import type { CSSProperties } from "react";
import { Rail } from "../ui/Rail.tsx";
import { Bereich } from "../ui/views/Bereich.tsx";
import { KontextSide } from "../ui/views/Side.tsx";
import { ThreadSplit } from "../ui/Split.tsx";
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
      <Rail ws={ws} view={area ? `bereich:${area}` : "jeff"} go={nop} areas={areas} curArea={area} running={running} waiting={waiting} need={18} jeffMode="idle" online onLooks={nop} onSettings={nop} mailCount={2} waCount={null} />
      <main className="rd-stage">{children}</main>
      <Tooltips />
    </div>
  );
}

/** A Bereich's page: its project list on the sheet, the context column (Eingang, Termine, Meetings, Dokumente, Notizen) beside it. */
export function BereichScreen({ area = "immo", dark = false }: { area?: string; dark?: boolean }) {
  const a = areas.find((x) => x.id === area) ?? areas[0];
  return (
    <Shell area={a.id} dark={dark}>
      <div className="rd-withside side">
        <ThreadSplit
          pane={null}
          onClose={nop}
          list={<Bereich area={a} areas={[jeffArea, ...areas]} sessions={sessions} agent={ws.agent.name} fromEingang={new Set()} onSession={nop} open={null} openMeeting={null} project={null} onProject={nop} onMeeting={nop} />}
        />
        <KontextSide area={a.id} areaName={a.name} project={null} need={[]} onItem={nop} onEingang={nop} onMeeting={nop} onDoc={nop} />
      </div>
    </Shell>
  );
}

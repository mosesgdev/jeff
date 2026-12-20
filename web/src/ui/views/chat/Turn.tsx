// One turn of Jeff's: while it works, a timeline of steps (tools, thoughts, remarks) with a timer; once
// the answer is there, the steps fold into one line ("4 Schritte · 1:20") above it and only the answer
// stays big. The predecessor's AgentTurn, in Jeff's look.
import { memo, useEffect, useState } from "react";
import type { ChatMsg, Part, Steer, ToolPart } from "../../../lib/hermes.ts";
import { Icon, type IconName } from "../../ui.tsx";
import { CopyButton, Rich, answerText } from "./Rich.tsx";
import { activityWord } from "../../../lib/working.ts";

const TOOLS: Record<string, [IconName, string]> = {
  terminal: ["term", "Terminal"],
  process_manage: ["term", "Prozess"],
  read_file: ["doc", "Lesen"],
  write_file: ["edit", "Schreiben"],
  patch: ["edit", "Bearbeiten"],
  search_files: ["search", "Dateien suchen"],
  web_search: ["web", "Websuche"],
  web_extract: ["web", "Seite lesen"],
  execute_code: ["term", "Code ausführen"],
  vision_analyze: ["search", "Bild ansehen"],
  skill_view: ["doc", "Skill"],
  skills_list: ["doc", "Skills"],
  skill_manage: ["doc", "Skill ändern"],
  delegate_task: ["branch", "Subagent"],
  session_search: ["search", "Sessions durchsuchen"],
  memory: ["pin", "Gedächtnis"],
  clarify: ["talk", "Frage"],
  todo: ["ticket", "Aufgaben"],
};

export function toolInfo(name: string): [IconName, string] {
  if (TOOLS[name]) return TOOLS[name];
  if (name.startsWith("browser")) return ["web", "Browser"];
  if (name.startsWith("mcp__")) return toolInfo(name.split("__").pop() ?? name);
  if (/buzz/i.test(name)) return ["buzz", "Buzz"];
  if (/mail|gmail/i.test(name)) return ["mail", "Mail"];
  return ["gear", name.replace(/_/g, " ")];
}

export function statusLabel(status: string | null) {
  if (!status || status === "denkt nach") return "Denkt nach";
  if (status === "schreibt") return "Schreibt";
  if (/\s/.test(status) || status.length > 30) return status;
  return toolInfo(status)[1];
}

export function useNow(on: boolean, every = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [on, every]);
  return now;
}

export function dur(s: number) {
  const n = Math.max(1, Math.round(s));
  return n < 60 ? `${n} s` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
}

function Step({ s, live }: { s: ToolPart; live: boolean }) {
  const [icon, label] = toolInfo(s.name);
  const running = live && !s.done;
  const now = useNow(running);
  const d = s.dur ?? (running && s.start ? (now - s.start) / 1000 : undefined);
  return (
    <div className={"rd-st" + (running ? " run" : s.failed ? " bad" : "")}>
      <span className="rd-st-i">
        <Icon name={icon} size={13} />
      </span>
      <span className="rd-col rd-sp">
        <span className="rd-row" style={{ gap: 8 }}>
          <span className="rd-st-l">{label}</span>
          {s.failed && <span className="rd-st-bad">Fehler</span>}
          <span className="rd-sp" />
          {running ? <span className="rd-wdot" /> : d != null && d >= 0.1 ? <span className="rd-st-d">{dur(d)}</span> : null}
        </span>
        {s.ctx && <span className="rd-st-c">{s.ctx}</span>}
      </span>
    </div>
  );
}

function Thought({ text, running }: { text: string; running: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <button type="button" className={"rd-st think" + (open ? " open" : "")} onClick={() => setOpen(!open)} aria-expanded={open}>
      <span className="rd-st-i">
        <Icon name="talk" size={13} />
      </span>
      <span className="rd-col rd-sp">
        <span className="rd-st-l">{running ? "Denkt nach" : "Gedanke"}</span>
        <span className={"rd-st-t" + (open ? "" : " clip")}>{text.trim()}</span>
      </span>
    </button>
  );
}

/** A remark between steps ("Ich schaue erst in den Thread …"): one line, all of it on click. */
function Remark({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const flat = text.replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();
  return (
    <button type="button" className={"rd-st say" + (open ? " open" : "")} onClick={() => setOpen(!open)}>
      {open ? <Rich text={text} /> : <span className="rd-st-c">{flat}</span>}
    </button>
  );
}

function Steps({ items, live, thinking }: { items: Part[]; live: boolean; thinking?: boolean }) {
  const [all, setAll] = useState(false);
  const LIMIT = 6;
  const hidden = live && !all ? Math.max(0, items.length - LIMIT) : 0;
  return (
    <div className="rd-steps">
      {hidden > 0 && (
        <button type="button" className="rd-st-more" onClick={() => setAll(true)}>
          {hidden} frühere {hidden === 1 ? "Schritt" : "Schritte"}
        </button>
      )}
      {items.slice(hidden).map((x, i, arr) => (x.t === "tool" ? <Step key={x.id} s={x} live={live} /> : x.t === "think" ? <Thought key={"t" + (hidden + i)} text={x.text} running={!!thinking && i === arr.length - 1} /> : <Remark key={"r" + (hidden + i)} text={x.text} />))}
    </div>
  );
}

/** One of Jeff's turns. Memoized: a finished turn renders again only when its message changes (status and
 *  since are passed only to the running one). */
export const AgentTurn = memo(function AgentTurn({ m, live, status, since }: { m: ChatMsg; live: boolean; status: string | null; since: number | null }) {
  const [open, setOpen] = useState(false);
  const now = useNow(live);
  const raw: Part[] = m.parts?.length ? m.parts : m.text ? [{ t: "text", text: m.text }] : [];
  const parts = raw.filter((x) => x.t === "tool" || x.text.trim());
  const tools = parts.filter((x): x is ToolPart => x.t === "tool");
  const thoughts = parts.filter((x) => x.t === "think").length;
  // The answer = the text after the last step; earlier texts were remarks on the way.
  let last = -1;
  parts.forEach((x, i) => x.t !== "text" && (last = i));
  const way = parts.slice(0, last + 1);
  let answer = parts.slice(last + 1).map((x) => (x.t === "text" ? x.text : "")).join("");
  // A turn that ended on a step (a question, an interruption) still shows its last words.
  if (!live && !answer.trim()) answer = ([...parts].reverse().find((x): x is { t: "text"; text: string } => x.t === "text")?.text ?? "");

  if (live)
    return (
      <>
        {way.length > 0 && <Steps items={way} live thinking={parts.at(-1)?.t === "think"} />}
        {answer.trim() && <Rich text={answer} />}
        {/* The working line (DESIGN.md "Working line"): what Jeff does right now, shimmering, in message size.
            The animated Jeff beside the turn is the face; time and steps stay quiet after it. */}
        <div className="rd-working" aria-live="polite">
          <span key={activityWord(status)} className="rd-shimmer">
            {activityWord(status)}
            {/* the light band: a masked copy of the word that moves (transform only, no repaint per frame) */}
            <span className="rd-shim-w" aria-hidden="true">
              <span>{activityWord(status)}</span>
            </span>
          </span>
          {since ? <span className="rd-i3">{dur((now - since) / 1000)}</span> : null}
          {tools.length > 0 && (
            <span className="rd-i3">
              · {tools.length} {tools.length === 1 ? "Schritt" : "Schritte"}
            </span>
          )}
        </div>
      </>
    );

  return (
    <>
      {way.length > 0 && (
        <div className="rd-col">
          <button type="button" className={"rd-tsum" + (open ? " open" : "")} onClick={() => setOpen(!open)} aria-expanded={open}>
            <Icon name={tools.length ? (tools.some((t) => t.failed) ? "x" : "check") : "talk"} size={13} />
            <span>
              {tools.length ? `${tools.length} ${tools.length === 1 ? "Schritt" : "Schritte"}` : thoughts === 1 ? "Gedanke" : `${thoughts} Gedanken`}
              {tools.length > 0 && thoughts > 0 ? ` · ${thoughts} ${thoughts === 1 ? "Gedanke" : "Gedanken"}` : ""}
              {m.took ? ` · ${dur(m.took)}` : ""}
            </span>
            <Icon name={open ? "down" : "right"} size={13} />
          </button>
          {open && <Steps items={way} live={false} />}
        </div>
      )}
      {answer.trim() && <Rich text={answer} />}
      {answer.trim() && (
        <div className="rd-cpybar">
          <CopyButton text={() => answerText(answer)} tip="Antwort als Markdown kopieren" />
        </div>
      )}
    </>
  );
});

const STEER: Record<Steer, [string, string]> = {
  sending: ["Wird gesendet", "Geht an die laufende Antwort"],
  steered: ["Gelenkt", "Jeff liest es nach dem aktuellen Schritt, die Antwort läuft weiter"],
  redirected: ["Umgelenkt", "Jeff hat den Schritt abgebrochen und arbeitet jetzt daran"],
  queued: ["Eingereiht", "Jeff antwortet darauf direkt nach dieser Antwort"],
  sent: ["Angekommen", "An die laufende Antwort übergeben"],
  failed: ["Nicht angekommen", "Senden fehlgeschlagen, bitte nochmal"],
};
export function SteerTag({ state }: { state: Steer }) {
  const [label, tip] = STEER[state];
  return (
    <div className={"rd-steer " + state} data-tip={tip}>
      {state === "sending" ? <span className="rd-wdot" /> : <Icon name={state === "failed" ? "x" : state === "queued" ? "cal" : "reply"} size={11} />}
      {label}
    </div>
  );
}

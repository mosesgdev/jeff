// Jeff waits for Alex: a question (clarify) or an approval for a risky command, answered in place.
// Blue, because this is the one thing that needs him (DESIGN.md: colour means "needs you").
import { useState } from "react";
import { answer, type Question } from "../../../lib/hermes.ts";
import { Button } from "../../ui.tsx";

// Hermes' technical approval reasons ("recursive delete; shell execution via heredoc") in plain words,
// most severe first: the first rule any reason hits names the card.
const RULES: [RegExp, string, string][] = [
  [/shutdown|reboot|poweroff/i, "Rechner neu starten oder ausschalten", "Alles, was darauf läuft, stoppt."],
  [/format|wipe|disk copy|block device|partition/i, "Ein Laufwerk löschen oder überschreiben", "Die Daten darauf sind danach weg."],
  [/SQL DROP|SQL DELETE|SQL TRUNCATE/i, "Daten in einer Datenbank löschen", "Gelöschte Zeilen oder Tabellen kommen nicht zurück."],
  [/git reset --hard/i, "Ungespeicherte Code-Änderungen verwerfen", "Was nie committet wurde, ist weg."],
  [/force push/i, "Die Historie auf GitHub überschreiben", "Commits anderer auf dem Branch können verloren gehen."],
  [/git clean/i, "Nicht versionierte Dateien löschen", "Was nie committet wurde, kommt nicht zurück."],
  [/hermes|gateway|launchd|self-termination/i, "Hermes neu starten oder stoppen", "Laufende Sessions werden kurz unterbrochen, vielleicht auch diese."],
  [/kill|taskkill/i, "Laufende Programme beenden", "Ungesicherte Arbeit darin geht verloren."],
  [/service/i, "Einen Hintergrunddienst stoppen oder neu starten", "Was davon abhängt, pausiert, bis er wieder läuft."],
  [/delete|rm\b|Remove-Item/i, "Dateien löschen", "Gelöschte Dateien kommen nicht zurück."],
  [/SSH|credential|shell-rc|secrets/i, "Schlüssel oder Login-Einstellungen ändern", "Ein Fehler kann Logins kaputt machen oder Schlüssel offenlegen."],
  [/env\/config|Hermes config|system (config|file)|registry|boot/i, "Einstellungen ändern", "Ein Fehler kann die App, Hermes oder den Rechner betreffen."],
  [/writable|chown|chmod.*root/i, "Zugriffsrechte ändern", "Zu offene Rechte sind ein Sicherheitsrisiko."],
  [/remote|curl|wget/i, "Ein Skript aus dem Internet ausführen", "Fremder Code läuft ungeprüft auf dem Rechner."],
  [/heredoc|script|-e\/-c|chmod \+x|encoded/i, "Ein Skript ausführen", "Die Sicherheitsprüfung kann nicht vorab lesen, was es alles tut."],
];
export function describeApproval(description?: string) {
  const reasons = (description ?? "").split(/;\s+/).map((s) => s.trim()).filter(Boolean);
  const hit = RULES.find(([re]) => reasons.some((r) => re.test(r)));
  if (hit) return { title: hit[1], why: hit[2], reasons };
  if (reasons.length === 1 && reasons[0].length > 60) return { title: "Einen Befehl ausführen", why: reasons[0], reasons: [] };
  return { title: "Einen Befehl ausführen", why: "Die Sicherheitsprüfung von Hermes hat ihn markiert, deshalb wartet er auf dein OK.", reasons };
}

function Approval({ q, go, busy, agent }: { q: Question; go: (v: string) => void; busy: boolean; agent: string }) {
  const [full, setFull] = useState(false);
  const info = describeApproval(q.description);
  const cmd = (q.command ?? "").trim();
  const long = cmd.split("\n").length > 3 || cmd.length > 220;
  return (
    <div className="rd-dec">
      <span className="rd-dec-l">{agent} wartet auf deine Freigabe</span>
      <p className="rd-dec-t">{info.title}</p>
      <p className="rd-dec-w">{info.why}</p>
      {cmd && (
        <>
          <pre className={"rd-pre rd-dec-cmd" + (long && !full ? " clip" : "")}>{cmd}</pre>
          {long && (
            <button type="button" className="rd-linkb" onClick={() => setFull(!full)}>
              {full ? "Weniger zeigen" : "Ganzen Befehl zeigen"}
            </button>
          )}
        </>
      )}
      {info.reasons.length > 0 && <p className="rd-dec-r">Markiert wegen: {info.reasons.join(" · ")}</p>}
      <div className="rd-row" style={{ gap: 8, marginTop: 14, flexWrap: "wrap" }}>
        <Button variant="primary" disabled={busy} onClick={() => go("once")}>
          Ja, ausführen
        </Button>
        {(!q.choices || q.choices.includes("session")) && (
          <Button disabled={busy} onClick={() => go("session")} tip="In dieser Session nicht mehr nach dieser Art Befehl fragen">
            Ja, in dieser Session nicht mehr fragen
          </Button>
        )}
        <Button variant="quiet" disabled={busy} onClick={() => go("deny")}>
          Nein, überspringen
        </Button>
      </div>
    </div>
  );
}

function Clarify({ q, go, busy, agent }: { q: Question; go: (v: string) => void; busy: boolean; agent: string }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [other, setOther] = useState("");
  const choices = q.choices ?? [];
  const pick = (c: string) => {
    if (!q.multi) return go(c);
    setPicked((p) => (p.includes(c) ? p.filter((x) => x !== c) : [...p, c]));
  };
  const value = other.trim() || picked.join(", ");
  return (
    <div className="rd-dec">
      <span className="rd-dec-l">{agent} hat eine Frage</span>
      <p className="rd-dec-t" style={{ whiteSpace: "pre-wrap" }}>
        {q.text}
      </p>
      {choices.length > 0 && (
        <div className="rd-row" style={{ gap: 8, marginTop: 12, flexWrap: "wrap" }}>
          {choices.map((c) => (
            <Button key={c} disabled={busy} variant={picked.includes(c) ? "primary" : undefined} onClick={() => pick(c)}>
              {c}
            </Button>
          ))}
        </div>
      )}
      {choices.length > 0 ? (
        <input className="rd-dec-o" placeholder="Andere Antwort …" value={other} onChange={(e) => setOther(e.target.value)} onKeyDown={(e) => e.key === "Enter" && value && go(value)} />
      ) : (
        <p className="rd-i2" style={{ fontSize: 12.5, marginTop: 8 }}>
          Antworte unten im Feld.
        </p>
      )}
      <div className="rd-row" style={{ gap: 8, marginTop: 12 }}>
        {(q.multi || choices.length > 0) && (
          <Button variant="primary" disabled={busy || !value} onClick={() => go(value)}>
            Antworten
          </Button>
        )}
        <Button variant="quiet" disabled={busy} onClick={() => go("")}>
          Überspringen
        </Button>
      </div>
    </div>
  );
}

export function Ask({ q, sid, agent, onErr }: { q: Question; sid: string; agent: string; onErr: (e: string) => void }) {
  const [busy, setBusy] = useState(false);
  const go = (v: string) => {
    setBusy(true);
    answer(sid, q, v)
      .catch((e: Error) => onErr(e.message))
      .finally(() => setBusy(false));
  };
  return q.kind === "approval" ? <Approval q={q} go={go} busy={busy} agent={agent} /> : <Clarify q={q} go={go} busy={busy} agent={agent} />;
}

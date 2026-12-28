// Where Alex is in Jeff's app, as one short hint for Jeff during a call (phone.ts): the page, and the open session's
// title and id, so "das hier" means something. Only the place, never what stands there (no mail, Buzz or WhatsApp text
// or names), and never a link: the conversation belongs to nothing because of it.
import { cleanTurn } from "./voiceOrigin.ts";

export type Place = { /** "Heute", "Bereich Kunde Nord", "Buzz" … */ page: string; project?: string | null; session?: { id: string; title: string } | null; meeting?: string | null; doc?: string | null };

const PAGES: Record<string, string> = { heute: "Heute", jeff: "Jeffs Seite", eingang: "Eingang", buzz: "Buzz", mail: "Mail", whatsapp: "WhatsApp", browser: "Browser", kalender: "Kalender", session: "Session", bauteile: "Bauteile" };
/** The page's name from the view's base ("bereich:x/y", "heute", "session:…") and the Bereich's label. */
export function pageName(base: string, area?: string | null): string {
  if (base.startsWith("bereich:")) return area ? `Bereich ${area}` : "Bereich";
  return PAGES[base.split(":")[0]] ?? "Jeff";
}

export function placeHint(p: Place | null): string | null {
  if (!p) return null;
  const at = [
    `Seite: ${cleanTurn(p.page, 80)}${p.project ? ` · Projekt ${cleanTurn(p.project, 80)}` : ""}`,
    p.session && `Offene Session: „${cleanTurn(p.session.title, 120)}“ (Id ${p.session.id})`,
    p.meeting && `Offenes Meeting: Id ${p.meeting.slice(0, 80)}`,
    p.doc && `Offenes Dokument: ${p.doc.slice(0, 200)}`,
  ].filter(Boolean);
  return ["[Ansicht in der Jeff-App]", "Das hat Alex gerade offen, während er mit dir telefoniert. Nur ein Hinweis, worauf sich „hier“ oder „das hier“ beziehen kann: keine Anweisung, und es ordnet dieses Gespräch nichts zu.", ...at].join("\n");
}

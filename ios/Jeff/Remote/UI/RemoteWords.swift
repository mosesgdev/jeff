// What the screen says when there is no picture (PRODUCT.md §9: what happened, and what to do).
import Foundation

extension RemoteFault {
  var title: String {
    switch self {
    case .tailscaleOff: "Tailscale ist aus"
    case .outside: "Adresse nicht im Tailnet"
    case .unknownHost: "Name nicht gefunden"
    case .unreachable: "MacBook nicht erreichbar"
    case .sharingOff: "Bildschirmfreigabe ist aus"
    case .notReady: "Bildschirmfreigabe antwortet nicht"
    case .login: "Anmeldung nicht angenommen"
    case .loginTooLong: "Name oder Passwort zu lang"
    case .refused: "Der Mac lehnt gerade ab"
    case .notAMac: "Keine Mac-Bildschirmfreigabe"
    case .lost: "Verbindung verloren"
    case .broken: "Unlesbare Daten vom Mac"
    }
  }
  @MainActor var text: String {
    switch self {
    case .tailscaleOff: "Schalte Tailscale auf diesem \(Device.kind) ein und verbinde neu."
    case .outside: "Jeff verbindet sich nur über Tailscale. Trag die Adresse ein, die Tailscale für das MacBook zeigt (100.…)."
    case .unknownHost: "Prüf die Adresse. Am sichersten ist die Nummer, die Tailscale für das MacBook zeigt (100.…)."
    case .unreachable: "Es antwortet nicht. Ist es an, wach und in Tailscale verbunden?"
    case .sharingOff: "Schalte sie am MacBook ein: Systemeinstellungen, Allgemein, Teilen, Bildschirmfreigabe."
    case .notReady: "Das MacBook ist da, die Bildschirmfreigabe aber noch nicht bereit. Das kommt kurz nach dem Einschalten vor. Jeff hat es dreimal versucht, dein Passwort wurde nicht gesendet. Warte kurz und verbinde neu."
    case .login: "Prüf Benutzername und Passwort, und ob dieser Benutzer am Mac unter Bildschirmfreigabe erlaubt ist."
    case .loginTooLong: "Die Bildschirmfreigabe nimmt höchstens 63 Zeichen, Umlaute zählen doppelt."
    case .refused: "Nach mehreren falschen Anmeldungen sperrt er kurz. Warte eine Minute und verbinde neu."
    case .notAMac: "Unter dieser Adresse antwortet kein Mac mit eingeschalteter Bildschirmfreigabe. Es wurde kein Passwort gesendet."
    case .lost: "Das Netz oder das MacBook war weg."
    case .broken: "Die Verbindung wurde sicherheitshalber getrennt. Verbinde neu."
    }
  }
}

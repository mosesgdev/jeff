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
    case .streamOff: "Jeff Bildschirm antwortet nicht"
    case .streamLocked: "Das MacBook ist gesperrt"
    case .streamNotAllowed: "Am MacBook fehlt eine Freigabe"
    case .streamUnpaired: "Nicht mehr gekoppelt"
    case .streamOtherMac: "Der Schlüssel des Mac passt nicht"
    case .streamTaken: "Auf einem anderen Gerät offen"
    case .streamStopped: "Am MacBook beendet"
    case .streamLost: "Verbindung verloren"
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
    case .streamOff: "Das Programm läuft am MacBook gerade nicht. Melde dich hier über die Bildschirmfreigabe an und starte es dort."
    case .streamLocked: "Den Sperrbildschirm zeigt nur die Bildschirmfreigabe. Melde dich hier mit Benutzername und Passwort an, dann entsperrst du ihn."
    case .streamNotAllowed: "Melde dich hier über die Bildschirmfreigabe an und schau in Jeff Bildschirm, welcher Schritt offen ist."
    case .streamUnpaired: "Das MacBook kennt dieses \(Device.kind) nicht mehr. Melde dich über die Bildschirmfreigabe an und kopple neu."
    case .streamOtherMac: "Unter dieser Adresse antwortet jemand mit einem anderen Schlüssel als beim Koppeln. Es wurde nichts gesendet. Hast du Jeff Bildschirm neu eingerichtet, kopple neu."
    case .streamTaken: "Ein anderes deiner Geräte zeigt jetzt den Bildschirm. Verbinde neu, um ihn hierher zu holen."
    case .streamStopped: "Dort wurde die Übertragung beendet."
    case .streamLost: "Das Netz oder das MacBook war weg."
    }
  }
}

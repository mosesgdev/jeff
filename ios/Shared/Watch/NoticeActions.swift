// The actions on Jeff's notices (server/notify/apns.ts names the categories): a text reply, or Freigeben /
// Ablehnen. Shared by the iPhone (Core/Push.swift runs them) and the watch, which registers the same categories so
// a notice mirrored to the watch keeps its actions there; the watch hands a chosen action to the iPhone.
import Foundation
import UserNotifications

/// The same calls as the Mac (web/src/lib/notify.ts actionRequest): the existing session endpoints.
enum PushAction {
  static let reply = "JEFF_REPLY_TEXT"
  static let allow = "JEFF_ALLOW"
  static let deny = "JEFF_DENY"
  static let all = [reply, allow, deny]

  /// Path and body for the server. `via`: the push's `reply` ("answer" for an open question, else "send").
  static func request(session: String, action: String, text: String = "", via: String? = nil) -> (path: String, body: [String: String])? {
    let id = session.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._~"))) ?? session
    let base = "/api/sessions/\(id)"
    switch action {
    case allow: return ("\(base)/answer", ["choice": "once"])
    case deny: return ("\(base)/answer", ["choice": "deny"])
    case reply:
      let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !t.isEmpty else { return nil }
      return ("\(base)/\(via == "answer" ? "answer" : "send")", ["text": t])
    default: return nil
    }
  }

  /// The categories the server's pushes name: reply with text, or Freigeben / Ablehnen. The actions run in the
  /// background (no .foreground): Alex answers without opening Jeff.
  static var categories: Set<UNNotificationCategory> {
    let text = UNTextInputNotificationAction(identifier: reply, title: "Antworten", options: [], textInputButtonTitle: "Senden", textInputPlaceholder: "Antwort an die Session")
    let ok = UNNotificationAction(identifier: allow, title: "Freigeben", options: [.authenticationRequired])
    let no = UNNotificationAction(identifier: deny, title: "Ablehnen", options: [.destructive, .authenticationRequired])
    return [
      UNNotificationCategory(identifier: "JEFF_REPLY", actions: [text], intentIdentifiers: [], options: []),
      UNNotificationCategory(identifier: "JEFF_APPROVAL", actions: [ok, no], intentIdentifiers: [], options: []),
    ]
  }
}

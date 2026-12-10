// The server's shapes (server/sessions/types.ts, server/mail, server/buzz). Only the fields the phone uses.
import Foundation

struct AppConfig: Decodable, Sendable {
  struct Person: Decodable, Sendable { let name: String }
  let user: Person
  let agent: Person
  let areas: [Area]
}

struct Area: Decodable, Identifiable, Hashable, Sendable {
  let id: String
  let label: String
  let color: String?
  /// The Bereich's logo as Jeff serves it (set in the app, /api/areas/:id/logo); nil = the colour tile.
  var logo: String? = nil
}

/// replied = Jeff answered and waits for Alex; waiting = a question or approval; done = Alex closed it.
enum SessionState: String, Decodable, Sendable {
  case idle, running, waiting, replied, done, failed
}

struct Session: Decodable, Identifiable, Hashable, Sendable {
  let id: String
  let harness: String
  let area: String?
  let title: String
  let state: SessionState
  let preview: String?
  let archived: Bool?
  let parent: String?
  let answer: String?
  let closedAt: Double?
  let ask: SessionAsk?
  let stateAt: Double?
  let updatedAt: Double

  var isT3: Bool { harness.hasPrefix("t3") }
  var harnessLabel: String { isT3 ? "T3 Code" : "Hermes" }
  /// The one "needs you" rule for sessions (web/src/ui/eingang/model.ts fromSession).
  var needsYou: Bool { archived != true && (state == .waiting || state == .replied) }
  var finished: Bool { state == .done || state == .failed }
  var isApproval: Bool { state == .waiting && (preview ?? "").hasPrefix("Freigabe:") }
  var updated: Date { Date(timeIntervalSince1970: updatedAt / 1000) }
}

struct SessionAsk: Decodable, Hashable, Sendable {
  struct Option: Decodable, Hashable, Sendable { let label: String; let description: String?; let reply: String? }
  let question: String
  let options: [Option]
  let groups: [[Option]]?
}

struct SessionList: Decodable, Sendable { let sessions: [Session] }

struct MailThread: Decodable, Identifiable, Hashable, Sendable {
  let box: String
  let id: String
  let subject: String
  let last_at: Double
  let last_from: String
  let last_addr: String?
  let snippet: String
  let unread: Int?
  let starred: Int?
  let in_inbox: Int?
  let has_attach: Int?
  let msg_count: Int?
  let area: String?

  var key: String { "mail:\(box):\(id)" }
  var date: Date { Date(timeIntervalSince1970: last_at / 1000) }
}

struct MailEingang: Decodable, Sendable { let items: [MailThread]; let quiet: Int? }

struct MailAttachment: Decodable, Hashable, Sendable {
  let part: String
  let name: String?
  let mime: String?
  let size: Int?
  let cid: String?
}

struct MailMessage: Decodable, Identifiable, Hashable, Sendable {
  let id: String
  let at: Double
  let from_name: String?
  let from_addr: String?
  let to_addrs: String?
  let body_text: String?
  let is_me: Int?
  let has_html: Int?
  let attachments: [MailAttachment]?
  var date: Date { Date(timeIntervalSince1970: at / 1000) }
  var sender: String { from_name?.isEmpty == false ? from_name! : from_addr ?? "" }
}

struct MailNote: Decodable, Sendable { let text: String; let stale: Bool? }
struct MailNotes: Decodable, Sendable { let summary: MailNote?; let draft: MailNote? }

struct MailThreadDetail: Decodable, Sendable {
  let thread: MailThread
  let messages: [MailMessage]
  let jeff: MailNotes?
}

/// What Alex did with Eingang items (server/eingang/state.ts). Only "done" and "later" matter here.
struct EingangState: Decodable, Sendable {
  struct Mark: Decodable, Sendable {
    struct Done: Decodable, Sendable {}
    let done: Done?
    let later: Double?
  }
  let items: [String: Mark]

  func hidden(_ key: String) -> Bool {
    guard let m = items[key] else { return false }
    if m.done != nil { return true }
    if let l = m.later, l > Date().timeIntervalSince1970 * 1000 { return true }
    return false
  }
}

struct BuzzCommunity: Decodable, Identifiable, Sendable {
  struct Channel: Decodable, Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let dm: Bool
    let picture: String?
    let unread: Int?
    let lastAt: Double?
    var label: String { name.replacingOccurrences(of: "!", with: "") }
  }
  let community: String
  let label: String
  let channels: [Channel]
  var id: String { community }
}

struct BuzzMessage: Decodable, Identifiable, Hashable, Sendable {
  let id: String
  let ch: String?
  let pubkey: String
  let at: Double
  let text: String
  let root: String?
  let from: String?
  let picture: String?
  let bot: Bool?
  let mine: Bool?
  let jeff: Bool?
  let replies: Int?
  let edited: Double?
  let reactions: [String: [String]]?
  /// A thread root Alex follows in Jeff.
  var followed: Bool? = nil
  var date: Date { Date(timeIntervalSince1970: at) }
}

struct BuzzChannelDetail: Decodable, Sendable { let messages: [BuzzMessage] }
struct BuzzThreadDetail: Decodable, Sendable { let messages: [BuzzMessage] }

/// Relay media (https://<relay>/media/<sha256>.<ext>) goes through Jeff's server, which fetches it signed.
func buzzMedia(_ url: String?) -> URL? {
  guard let url, !url.isEmpty else { return nil }
  if url.range(of: #"^https://[\w.-]+(:\d+)?/media/[0-9a-f]{64}\.[a-z0-9]{1,8}$"#, options: [.regularExpression, .caseInsensitive]) != nil {
    var c = URLComponents(url: API.url("/api/buzz/media"), resolvingAgainstBaseURL: false)!
    c.queryItems = [URLQueryItem(name: "u", value: url)]
    return c.url
  }
  return URL(string: url)
}

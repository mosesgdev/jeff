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
  /// The logo is an app icon (opaque, square; the server reads it from the file): drawn edge to edge in the
  /// tile's shape, not on the white plate. Optional, so an older server still decodes.
  var logoFull: Bool? = nil
  /// "Fokuszeit täglich schützen": a side project; "Heute" offers it a free hour (Core/Tag.swift).
  var focus: Bool? = nil
}

/// replied = Jeff answered and waits for Alex; waiting = a question or approval; done = Alex closed it.
enum SessionState: String, Decodable, Sendable {
  case idle, running, waiting, replied, done, failed
}

struct Session: Decodable, Identifiable, Hashable, Sendable {
  let id: String
  let harness: String
  /// The harness's own id (Hermes' stored session id): the Mac launcher follows a turn live with it (/api/gw).
  var native: String? = nil
  let area: String?
  let title: String
  let state: SessionState
  let preview: String?
  var archived: Bool?
  let parent: String?
  /// A side question (/btw, or a T3 side chat): under its parent, never "Braucht dich", never reports back.
  var side: Bool? = nil
  /// A full copy made with /branch: a session of its own; `parent` only says where it came from.
  var branch: Bool? = nil
  /// A voice call started while another session was open: that session (a link; shown under its Unter-Sessions).
  var voiceFrom: String? = nil
  /// Started as a call with Jeff; kept for good (CallMark in Design/Chrome.swift, the web's in ui.tsx).
  var call: Bool? = nil
  /// /btw: the question it started with (the sheet shows the side question from there).
  var forkQuestion: String? = nil
  /// The project inside its Bereich (the folder's name, server/projects); nil = "Ohne Projekt".
  var project: String? = nil
  /// The project came from "Automatisch" in the start composer (server/projects/auto.ts), not from Alex.
  var projectAuto: Bool? = nil
  /// Jeff sorted it after a start without a Bereich (server/projects/triage.ts): he chose the Bereich, or he asks
  /// (one tap answers, Views/AreaAsk.swift), or it was a throwaway question, put away after a day without activity.
  var areaAuto: Bool? = nil
  var areaAsk: [AreaSuggestion]? = nil
  var autoHidden: Bool? = nil
  /// A Wegwerf-Chat (Views/Ghost.swift): archived from its start, so in no list; `ghostEnded` = put away.
  var ghost: Bool? = nil
  var ghostEnded: Double? = nil
  /// The project whose coordinator this session is (server/projects/coordinator.ts): its one fixed conversation.
  var coordinator: String? = nil
  /// The Hermes profile the session runs on (nil = default).
  var profile: String? = nil
  let answer: String?
  /// An open approval's full text, line breaks kept (`preview` is cut at 200 characters): server/sessions/approval.ts.
  var approval: String? = nil
  let closedAt: Double?
  let ask: SessionAsk?
  let stateAt: Double?
  let updatedAt: Double
  /// When Alex last opened it: a replied session is "neu" until then (Core/HomeStatus.swift).
  var seenAt: Double? = nil
  /// The answer Alex has read (its stateAt): a plain answer leaves the Eingang (Core/ReadState.swift).
  var readStateAt: Double? = nil
  /// When the agent itself last did something (T3's own time).
  var activeAt: Double? = nil
  /// T3: one quiet status line (its PR and checks, else its branch).
  var note: String? = nil
  var createdAt: Double? = nil
  /// Messages Alex spoke, and "Als Gespräch speichern" (true/false; nil = by voice): server/meetings/talk.ts.
  var voice: Int? = nil
  var conversation: Bool? = nil
  /// Shown in Meetings as a conversation (Alex's switch, else spoken). The server decides on "mostly" spoken.
  var isTalk: Bool { conversation == true || (conversation == nil && (voice ?? 0) > 0) }

  /// Hermes: background workers running for it (server/sessions/workers.ts). A server (`server`) and a watcher
  /// (`wait`, Wächter: it only waits for something) never make the session "läuft"; only a batch worker holds an
  /// answered session as running (`heldByWorkers`). Web twin: web/src/lib/homeStatus.ts.
  var workers: [SessionWorker]? = nil
  var heldByWorkers: Bool? = nil
  /// The batch workers (the only ones that count as work) and the watchers it left waiting.
  var batchWorkers: [SessionWorker] { (workers ?? []).filter(\.isBatch) }
  var waiters: [SessionWorker] { (workers ?? []).filter { $0.wait == true && $0.server != true } }
  /// The state the lists go by: held as running only by servers or watchers (an older rule) counts as answered.
  var homeState: SessionState {
    state == .running && heldByWorkers == true && batchWorkers.isEmpty ? .replied : state
  }
  /// A real turn of the agent ("Denkt nach", the working line, Anhalten): not batch workers holding it afterwards.
  var agentTurn: Bool { state == .running && heldByWorkers != true }
  /// Batch workers hold it after its turn ended: "Arbeitet im Hintergrund", never "Denkt nach".
  var heldInBackground: Bool { state == .running && heldByWorkers == true && !batchWorkers.isEmpty }

  var isT3: Bool { harness.hasPrefix("t3") }
  var harnessLabel: String { isT3 ? "T3 Code" : "Hermes" }
  /// The one "needs you" rule for sessions (web/src/lib/homeStatus.ts): only what really waits for Alex
  /// (a question, an approval, a fresh failure). A plain answer (replied) is "neu", a side question never needs him.
  var needsYou: Bool { if case .need = HomeStatus.own(self) { true } else { false } }
  var isSide: Bool { side == true && parent != nil }
  var finished: Bool { state == .done || state == .failed }
  var isApproval: Bool { state == .waiting && (preview ?? "").hasPrefix("Freigabe:") }
  var updated: Date { Date(timeIntervalSince1970: updatedAt / 1000) }
}

/// One of Jeff's suggestions where a session belongs.
struct AreaSuggestion: Decodable, Hashable, Sendable {
  let area: String
  var project: String? = nil
  var projectName: String? = nil
}

struct SessionWorker: Decodable, Hashable, Sendable {
  let id: String
  let label: String
  var startedAt: Double? = nil
  var server: Bool? = nil
  var port: Int? = nil
  /// A watcher (Wächter): it only waits for something (server/sessions/workers.ts classify).
  var wait: Bool? = nil
  /// Counts as work: not a server, not a watcher.
  var isBatch: Bool { server != true && wait != true }
}

struct SessionAsk: Decodable, Hashable, Sendable {
  struct Option: Decodable, Hashable, Sendable { let label: String; let description: String?; let reply: String? }
  let question: String
  let options: [Option]
  let groups: [[Option]]?
}

struct SessionList: Decodable, Sendable { let sessions: [Session] }

/// A project inside a Bereich (server/projects): a folder with a context.md in the Bereich's vault folder.
/// `closed`: when Alex closed it (Abschließen); it then leaves the list and the pickers, its sessions stay.
struct Project: Decodable, Identifiable, Hashable, Sendable {
  let id: String
  let area: String
  let name: String
  let path: String
  let updated: Double
  var closed: Double? = nil
  /// The first line of its Ziel (context.md "## Ziel"), when there is one.
  var goal: String? = nil
  /// Its coordinator switched on ("Einstellungen", front matter `koordinator: an`) and how many of its sessions run
  /// at once (1–5, default 3). Optional, so an older server still decodes.
  var coordinator: Bool? = nil
  var parallel: Int? = nil
  /// On and the project open: its view is the coordinator's (server/projects/coordinator.ts activeProjectOf).
  var coordinated: Bool { coordinator == true && closed == nil }
  var closedDate: Date? { closed.map { Date(timeIntervalSince1970: $0 / 1000) } }
}

/// GET /api/projects/coordinator: the coordinator's conversation (nil before Alex's first message) and what waits.
struct CoordState: Decodable, Sendable {
  struct Waiting: Decodable, Identifiable, Hashable, Sendable { let id: String; let title: String; let runner: String; let createdAt: Double }
  let session: String?
  let on: Bool
  let parallel: Int
  let running: Int
  let waiting: [Waiting]
}

/// GET /api/projects/page: the project's context (server/projects/page.ts), shown in its own view.
/// A Claude artifact one of a project's sessions published (server/projects/artifacts.ts); `at` in ms.
struct ProjectArtifact: Decodable, Identifiable, Hashable, Sendable {
  let id: String
  let url: String
  let title: String
  let kind: String
  let session: String
  let sessionTitle: String
  let at: Double
}

struct ProjectPage: Decodable, Sendable {
  let path: String
  let goal: String?
  let state: String?
  let rules: String?
  let intro: String?
  /// Only the template: Ziel and Regeln are missing.
  let empty: Bool
  let facts: [Fact]
}

/// A remembered fact (the Bereich's memory folder), with its project (front matter `project:`) or nil.
struct Fact: Decodable, Identifiable, Hashable, Sendable {
  let title: String
  let path: String
  let project: String?
  let date: Double?
  var id: String { path }
}

/// GET /api/projects?area=: the projects and the Bereich's vault folder (nil = none, so no "Neues Projekt").
struct ProjectList: Decodable, Sendable {
  var projects: [Project]
  let vault: String?
  let vaultWant: String?
  /// What a picker offers: the open projects, plus a closed one that is already chosen.
  func pickable(_ current: String?) -> [Project] { projects.filter { $0.closed == nil || $0.id == current } }
}

/// A meeting of a Bereich (server/meetings MeetingRow). Only what the phone shows.
struct MeetingRow: Decodable, Identifiable, Hashable, Sendable {
  struct Summary: Decodable, Hashable, Sendable { let ready: Bool; let promises: Int; let mineOpen: Int }
  let id: String
  let title: String
  let start: String
  let end: String?
  let people: [String]
  let empty: Bool
  let area: String?
  let project: String?
  var upcoming: Bool? = nil
  /// The series it belongs to ("" or missing: none), server/meetings/parse.ts seriesOf.
  var series: String? = nil
  /// "gespraech": a conversation with Jeff (server/meetings/talk.ts); `session` is that session.
  var category: String? = nil
  var session: String? = nil
  /// How it got its Bereich or project (manuell, inhalt, titel, …).
  var by: String? = nil
  let summary: Summary
  var isTalk: Bool { category == "gespraech" }

  /// A date-only note ("2026-10-05") has no time of day: a local date, no UTC shift.
  var startDate: Date {
    if start.count == 10 {
      let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.timeZone = .current
      return f.date(from: start) ?? .distantPast
    }
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let d = f.date(from: start) { return d }
    f.formatOptions = [.withInternetDateTime]
    return f.date(from: start) ?? .distantPast
  }
  var timed: Bool { start.count > 10 }
  /// The title, or the people when the title names nothing (web/src/lib/meetings.ts titleOf).
  var label: String {
    let t = title.trimmingCharacters(in: .whitespaces)
    let generic = t.range(of: #"^(manueller meeting[- ]?call|meeting|call|austausch|besprechung|termin|test)$"#, options: [.regularExpression, .caseInsensitive]) != nil
      || t.range(of: #"^[\p{L}\d-]+\.[\p{L}\d.-]+$"#, options: .regularExpression) != nil
    return generic && !people.isEmpty ? Self.names(people) : title
  }
  static func names(_ p: [String], max: Int = 2) -> String {
    let shown = p.prefix(max).joined(separator: ", ")
    return p.count > max ? "\(shown) +\(p.count - max)" : shown
  }
  /// "Heute 14:00", "Gestern", "Mo 8.12. 09:30".
  var when: String {
    let cal = Calendar.current
    let d = startDate
    let day: String
    if cal.isDateInToday(d) { day = "Heute" } else if cal.isDateInYesterday(d) { day = "Gestern" } else if cal.isDateInTomorrow(d) { day = "Morgen" } else {
      let f = DateFormatter(); f.locale = Locale(identifier: "de_DE")
      f.dateFormat = cal.component(.year, from: d) == cal.component(.year, from: .now) ? "EE d.M." : "EE d.M.yy"
      day = f.string(from: d).replacingOccurrences(of: ".,", with: "")
    }
    guard timed else { return day }
    let h = DateFormatter(); h.dateFormat = "HH:mm"
    return "\(day) \(h.string(from: d))"
  }
}

struct MeetingPromise: Decodable, Hashable, Sendable { let wer: String; let text: String; let bis: String? }
struct MeetingSummaryFull: Decodable, Sendable {
  let kernpunkte: [String]
  let entscheidungen: [String]
  let zusagen: [MeetingPromise]
  let fragen: [Question]
  struct Question: Decodable, Hashable, Sendable { let text: String }
}
struct MeetingDetail: Decodable, Sendable {
  struct Line: Decodable, Hashable, Sendable { let who: String?; let text: String; let ts: String? }
  /// A conversation with Jeff: its session and the sessions started from it (server/meetings MeetingDetail.talk).
  struct Talk: Decodable, Sendable {
    struct Ref: Decodable, Hashable, Sendable { let id: String; let title: String; let state: SessionState; let harness: String; let area: String? }
    let session: Ref
    let children: [Ref]
    let voice: Int
    let saved: Bool?
    let stale: Bool
  }
  let meeting: MeetingRow
  let transcript: [Line]
  let summary: MeetingSummaryFull?
  var done: [Int]
  let desc: String?
  let me: [String]?
  let talk: Talk?
}

/// A file in the Bereich's (or a project's) folder that is not a note (GET /api/documents).
struct VaultDoc: Decodable, Identifiable, Hashable, Sendable {
  let path: String
  let name: String
  let updated: Double
  let size: Double
  let project: String?
  var id: String { path }
  var date: Date { Date(timeIntervalSince1970: updated / 1000) }
}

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
  /// Eingang only: Jeff's reply draft (server/eingang/replies.ts).
  var draft: String? = nil
  var reply: DraftReply? = nil

  var key: String { "mail:\(box):\(id)" }
  var date: Date { Date(timeIntervalSince1970: last_at / 1000) }
}

/// Where Jeff's reply draft for an Eingang card stands (server/eingang/replies.ts, web/src/lib/drafts.ts):
/// ready (the text is in `draft`), working, failed (with the reason) or none (none yet, none coming).
struct DraftReply: Decodable, Hashable, Sendable {
  let key: String
  let state: String
  let error: String?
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

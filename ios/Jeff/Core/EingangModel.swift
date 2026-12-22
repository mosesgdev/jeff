// The Eingang, computed exactly like the Mac (web/src/ui/index.tsx items + web/src/ui/eingang/model.ts
// adapters + Eingang.tsx "need"): the same item ids, the same sources, and Alex's marks from
// /api/eingang/state (done, later, handed to a session). Change both together.
import Foundation

/// What Alex did with an item (server/eingang/state.ts).
struct EinMark: Decodable, Sendable {
  struct Done: Decodable, Sendable {}
  struct Work: Decodable, Sendable { let session: String?; let need: Bool?; let finished: Bool? }
  struct Snap: Decodable, Sendable {
    struct Body: Decodable, Sendable {
      struct Line: Decodable, Sendable { let author: String?; let text: String? }
      let question: String?
      let text: String?
      let history: [Line]?
      let channel: String?
      let dm: Bool?
      let context: String?
    }
    struct Open: Decodable, Sendable { let to: String; let id: String?; let box: String?; let thread: String?; let c: String?; let ch: String?; let root: String? }
    let id: String
    let title: String
    let logo: String?
    let area: String?
    let since: Double?
    let session: String?
    let body: Body?
    let open: Open?
  }
  let done: Done?
  let later: Double?
  let work: Work?
  let lastSession: String?
  let snap: Snap?
  /// The edited draft as small HTML (web/src/lib/richtext.ts); present = the card has a draft.
  let text: String?
  /// The item's conversation with Jeff (Steuern here, Fokus on the Mac).
  let fx: Fx?
}

struct EinState: Decodable, Sendable { let items: [String: EinMark] }

struct BuzzInboxEntry: Decodable, Sendable {
  let kind: String
  let community: String
  let ch: String
  let channel: String
  let area: String?
  let msgs: [BuzzMessage]
  let count: Int
  /// Jeff's reply draft (server/eingang/replies.ts).
  var draft: String? = nil
  var reply: DraftReply? = nil
}

struct WaChat: Decodable, Sendable {
  struct Last: Decodable, Sendable { let body: String?; let fromMe: Bool? }
  struct Mention: Decodable, Sendable { let id: String; let at: Double; let author: String?; let body: String? }
  let id: String
  let name: String
  let group: Bool
  let archived: Bool?
  let muted: Bool?
  let unread: Int
  let markedUnread: Bool?
  let at: Double
  let last: Last?
  let mention: Mention?
  /// Jeff's reply draft (server/eingang/replies.ts).
  var draft: String? = nil
  var reply: DraftReply? = nil
}
struct WaState: Decodable, Sendable { let chats: [WaChat] }

struct Reminder: Decodable, Sendable {
  let id: String
  let source: String
  let c: String?
  let ch: String
  let root: String?
  let msg: String
  let due: Double
  let `where`: String
  let who: String
  let text: String
}

struct OpsLearned: Decodable, Sendable {
  struct Day: Decodable, Sendable { struct Fact: Decodable, Sendable { let area: String? }; let day: String; let at: Double; let facts: [Fact] }
  struct Proposal: Decodable, Sendable { let path: String; let area: String?; let title: String; let text: String?; let description: String?; let at: Double }
  let days: [Day]
  let proposals: [Proposal]
}

/// A WhatsApp message an agent prepared (server/whatsapp/outbox.ts, live as wa.outbox): only Alex' Senden sends it.
struct WaOutItem: Decodable, Sendable, Equatable {
  struct File: Decodable, Sendable, Equatable { let name: String; let size: Double; let kind: String }
  let id: String
  let chat: String
  let chatName: String
  let text: String
  let file: File?
  let agent: String
  let reason: String?
  let at: Double
  let status: String
}
struct WaOutbox: Decodable, Sendable { let items: [WaOutItem] }

/// Where tapping an item leads on the phone.
enum EinOpen: Hashable, Sendable {
  case session(String)
  case mail(box: String, thread: String)
  case buzz(community: String, channel: String, root: String?)
  case none
}

struct EinItem: Identifiable, Sendable {
  let id: String
  let title: String
  let preview: String
  /// t3, jeff, gmail, buzz, wa
  let logo: String
  let area: String?
  let since: Double
  let open: EinOpen
  /// Handed to a session that now needs Alex: "Braucht dich in der Session".
  var inSession: String?
  /// The card's body, like the Mac's CardBody: a line saying what it is, the messages (with faces), or
  /// Jeff's/T3's answer as Markdown.
  var context = ""
  var history: [EinMsg] = []
  var answer: String?
  var session: String?
  /// Who it is from (the Mac's "person"), kept in the snapshot.
  var person = ""
  /// The card waits for Alex's answer: Jeff's reply draft (plain text, once it is there) and where it stands.
  var draft: String?
  var reply: DraftReply?
  /// An agent's WhatsApp send waiting for Alex: Senden / Verwerfen instead of the usual actions.
  var waSend: WaOutItem?
}

/// One message on a card: who wrote it (with picture when the source has one), when, what.
struct EinMsg: Sendable, Identifiable {
  let id: String
  let author: String
  let text: String
  /// ms
  let at: Double
  var picture: String?
  var mine = false
  var bot = false
}

/// JS prints whole numbers without ".0"; ids must match the Mac's byte for byte.
private func n(_ x: Double) -> String { x == x.rounded() ? String(Int64(x)) : String(x) }
private func clip(_ t: String, _ max: Int) -> String { t.count > max ? String(t.prefix(max)) + " …" : t }

enum Eingang {
  static func fromSession(_ s: Session, now: Double) -> EinItem? {
    if s.archived == true { return nil }
    if s.parent != nil && s.branch != true && s.state != .waiting { return nil }
    // A side question (/btw) never needs Alex: he asked it beside a session and reads it there.
    if s.side == true { return nil }
    let logo = s.isT3 ? "t3" : "jeff"
    let who = s.isT3 ? "T3" : "Jeff"
    let at = s.stateAt ?? s.updatedAt
    let text = (s.answer?.trimmingCharacters(in: .whitespacesAndNewlines)).flatMap { $0.isEmpty ? nil : $0 } ?? s.preview ?? ""
    func card(_ x: EinItem, _ ctx: String, _ answer: String?) -> EinItem {
      var x = x
      x.context = ctx; x.answer = answer; x.session = s.id; x.person = "Du"
      return x
    }
    // The card's title is the session's own; what happened ("Antwort von Jeff", "Hängt fest", …) is its context line
    // under it, said once (it used to be in both).
    switch s.state {
    case .replied:
      let asks = s.ask?.options.isEmpty == false && s.ask?.groups == nil
      return card(EinItem(id: "ses:\(s.id):r\(n(at))", title: s.title,
                     preview: asks ? s.ask!.question : (text.isEmpty ? "\(who) hat geantwortet." : text), logo: logo, area: s.area, since: s.updatedAt, open: .session(s.id)),
                  asks ? "\(who) fragt" : "Antwort von \(who)", asks ? s.ask!.question : (text.isEmpty ? nil : text))
    case .failed:
      guard s.closedAt == nil, now - at < 2 * 86_400_000 else { return nil }
      return card(EinItem(id: "ses:\(s.id):f\(n(at))", title: s.title, preview: clip(s.preview ?? "", 320),
                     logo: logo, area: s.area, since: s.updatedAt, open: .session(s.id)), "Hängt fest", s.preview)
    case .waiting:
      return card(EinItem(id: "ses:\(s.id)" + (s.stateAt.map { ":w\(n($0))" } ?? ""), title: s.title,
                     preview: s.ask?.question ?? s.preview ?? "Die Session wartet auf dich.", logo: logo, area: s.area, since: s.updatedAt, open: .session(s.id)),
                  "Wartet auf deine Entscheidung", s.ask?.question ?? s.preview)
    default: return nil
    }
  }

  static func fromMail(_ t: MailThread) -> EinItem {
    var x = EinItem(id: "mail:\(t.box):\(t.id)", title: t.subject.isEmpty ? "(ohne Betreff)" : t.subject, preview: "\(t.last_from): \(t.snippet)",
            logo: "gmail", area: t.area, since: t.last_at, open: .mail(box: t.box, thread: t.id))
    x.context = "Mail"; x.person = t.last_from
    x.history = [EinMsg(id: t.id, author: t.last_from, text: t.snippet, at: t.last_at)]
    x.draft = t.draft; x.reply = t.reply
    return x
  }

  static func fromBuzz(_ e: BuzzInboxEntry) -> EinItem? {
    guard let last = e.msgs.last else { return nil }
    let dm = e.kind == "dm"
    let title = dm ? (e.count > 1 ? "\(e.count) Nachrichten von \(e.channel)" : "Nachricht von \(e.channel)")
      : e.kind == "thread" ? "\(last.from ?? "Jemand") antwortet im Thread in #\(e.channel)" : "\(last.from ?? "Jemand") erwähnt dich in #\(e.channel)"
    var x = EinItem(id: "buzz:\(e.ch):\(last.id)", title: title, preview: last.text, logo: "buzz", area: e.area, since: last.at * 1000,
                   open: .buzz(community: e.community, channel: e.ch, root: last.root))
    x.context = dm ? "Direktnachricht" : "#" + e.channel
    x.person = dm ? e.channel : (last.from ?? "")
    x.history = e.msgs.map { m in
      EinMsg(id: m.id, author: m.mine == true ? "Du" : (m.from ?? "Jemand"), text: m.text, at: m.at * 1000, picture: m.mine == true ? "/api/user/avatar" : m.picture,
             mine: m.mine == true, bot: m.bot == true)
    }
    x.draft = e.draft; x.reply = e.reply
    return x
  }

  static func fromWa(_ c: WaChat) -> EinItem? {
    if c.group {
      guard let m = c.mention else { return nil }
      let who = m.author ?? c.name
      var x = EinItem(id: "wa:\(c.id):m\(m.id)", title: "\(who) erwähnt dich in \(c.name)", preview: m.body ?? "", logo: "wa", area: nil, since: m.at, open: .none)
      x.context = c.name; x.person = who
      x.history = [EinMsg(id: m.id, author: who, text: m.body ?? "", at: m.at)]
      x.draft = c.draft; x.reply = c.reply
      return x
    }
    let text = c.last?.body?.trimmingCharacters(in: .whitespaces) ?? ""
    var x = EinItem(id: "wa:\(c.id):\(n(c.at))", title: c.unread > 1 ? "\(c.unread) Nachrichten von \(c.name)" : "Nachricht von \(c.name)",
                   preview: text.isEmpty && c.last != nil ? "Anhang" : text, logo: "wa", area: nil, since: c.at, open: .none)
    x.context = "Direktnachricht"; x.person = c.name
    x.history = [EinMsg(id: c.id, author: c.last?.fromMe == true ? "Du" : c.name, text: x.preview, at: c.at, picture: c.last?.fromMe == true ? "/api/user/avatar" : nil, mine: c.last?.fromMe == true)]
    x.draft = c.draft; x.reply = c.reply
    return x
  }

  /// The web's fromWaOutbox (web/src/ui/eingang/model.ts): same id, so a mark on one device holds on the other.
  static func fromWaOut(_ o: WaOutItem) -> EinItem {
    var x = EinItem(id: "wa:send:\(o.id)", title: "WhatsApp an \(o.chatName) senden?", preview: o.text, logo: "wa", area: nil, since: o.at, open: .none)
    x.context = "WhatsApp · an \(o.chatName) · vorbereitet von \(o.agent)"
    x.person = o.chatName
    x.waSend = o
    return x
  }

  static func fromReminder(_ r: Reminder) -> EinItem {
    var x = EinItem(id: "remind:\(r.id):\(n(r.due))", title: r.who == r.where || r.where.isEmpty ? "Erinnerung: Nachricht von \(r.who)" : "Erinnerung: \(r.who) in \(r.where)",
            preview: r.text, logo: r.source == "buzz" ? "buzz" : "wa", area: nil, since: r.due,
            open: r.source == "buzz" ? .buzz(community: r.c ?? "", channel: r.ch, root: r.root) : .none)
    x.context = "Erinnerung" + (r.where.isEmpty ? "" : " · \(r.where)"); x.person = r.who
    x.history = [EinMsg(id: r.msg, author: r.who, text: r.text, at: r.due)]
    return x
  }

  static func fromSnap(_ s: EinMark.Snap) -> EinItem {
    let open: EinOpen
    switch s.open?.to {
    case "session": open = s.open?.id.map { .session($0) } ?? .none
    case "mail": open = s.open.flatMap { o in o.box.flatMap { b in o.thread.map { .mail(box: b, thread: $0) } } } ?? .none
    case "buzz": open = s.open.flatMap { o in o.ch.map { .buzz(community: o.c ?? "", channel: $0, root: o.root) } } ?? .none
    default: open = .none
    }
    let preview = s.body?.question ?? s.body?.history?.last?.text ?? s.body?.text ?? ""
    var x = EinItem(id: s.id, title: s.title, preview: preview, logo: s.logo ?? "jeff", area: s.area, since: s.since ?? 0, open: open)
    x.session = s.session
    if let ch = s.body?.channel, !ch.isEmpty { x.context = s.body?.dm == true || ch.hasPrefix("#") ? ch : "#" + ch }
    else if let c = s.body?.context { x.context = c }
    if let h = s.body?.history, !h.isEmpty {
      x.history = h.enumerated().map { i, l in EinMsg(id: "\(i)", author: l.author ?? "", text: l.text ?? "", at: 0) }
    } else { x.answer = s.body?.question ?? s.body?.text }
    return x
  }

  /// The items that need Alex, newest first (the Mac's "need" rows).
  static func need(sessions: [Session], mail: [MailThread], buzz: [BuzzInboxEntry], wa: [WaChat], reminders: [Reminder], ops: OpsLearned?, waOut: [WaOutItem] = [], marks: [String: EinMark], now: Double) -> [EinItem] {
    let linked = Set(marks.values.flatMap { [$0.work?.session, $0.lastSession].compactMap { $0 } })
    var all: [EinItem] = []
    all += sessions.filter { !linked.contains($0.id) }.compactMap { fromSession($0, now: now) }
    all += mail.map(fromMail)
    all += reminders.filter { $0.due <= now }.map(fromReminder)
    all += wa.filter { ($0.unread > 0 || $0.markedUnread == true) && $0.archived != true && $0.muted != true }.compactMap(fromWa)
    all += buzz.compactMap(fromBuzz)
    if let ops {
      all += ops.days.map { d in
        var x = EinItem(id: "ops:learned:\(d.day):\(d.facts.count)", title: "Gemerkt: \(d.facts.count == 1 ? "ein Fakt" : "\(d.facts.count) Fakten")", preview: "", logo: "jeff", area: nil, since: d.at, open: .none)
        x.context = "Neu im Gedächtnis · /ops"
        return x
      }
      all += ops.proposals.map { p in
        var x = EinItem(id: "ops:proposal:\(p.path)", title: "Vorschlag für /ops: \(p.title)", preview: p.text ?? p.description ?? "", logo: "jeff", area: p.area, since: p.at, open: .none)
        x.context = "Vorschlag für /ops"; x.answer = p.text ?? p.description
        return x
      }
    }
    all += waOut.filter { $0.status == "pending" }.map(fromWaOut)
    all.sort { $0.since > $1.since }
    let ids = Set(all.map(\.id))
    // Items Alex handed to a session (or put away) whose source moved on stay, from their snapshot.
    for (id, m) in marks where !ids.contains(id) { if let s = m.snap, m.done != nil || m.work != nil { all.append(fromSnap(s)) } }

    return all.compactMap { it -> EinItem? in
      let m = marks[it.id]
      if let l = m?.later, l > now { return nil }
      if m?.done != nil { return nil }
      if let w = m?.work, w.need != true, w.finished != true { return nil } // in Arbeit
      var x = it
      if let w = m?.work, w.need == true, let s = w.session { x.inSession = s }
      return x
    }
  }
}

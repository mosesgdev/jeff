// The iPhone's side of the Apple Watch (WatchConnectivity). The watch asks, the iPhone calls Jeff's server and
// answers: the watch never reaches the server itself (no Tailscale on watchOS, no device token on the watch).
// Only the typed requests of Shared/Watch/WatchLink.swift are taken, each mapped to one fixed /api/* call;
// anything else is refused. It works with the app in the background or launched by the watch (the device cookie
// is put in place before the first call, as for a notice action).
//
// Sending is once only: a request id is run once (a second arrival gets the first's result), a decision goes
// through only while the session is still in the very state the watch showed, and an outcome that may or may not
// have reached the server (a timeout) is reported as unclear, never retried.
//
// The complication's bit (does something wait?) goes to the watch only when it changes, by the budgeted
// complication transfer, from the open app, a push that wakes the app and every watch request.
import Foundation
import UIKit
import WatchConnectivity
import os

let watchLog = Logger(subsystem: "dev.mosesgdev.jeff", category: "watch")

/// What waits for Alex, for the watch: the iPhone's own rule (HomeStatus: a session whose own state is
/// "braucht dich": Freigabe, Frage, else Braucht dich), no answered or finished ones, no failures (Blockiert is
/// nothing to decide on the wrist). Newest first.
enum WatchRules {
  static func items(_ sessions: [Session], now: Double = HomeStatus.now()) -> [WatchItem] {
    sessions.compactMap { s -> (WatchItem, Double)? in
      guard s.archived != true, case .need(let k) = HomeStatus.own(s, now: now), k != .blockiert else { return nil }
      let stamp = s.stateAt ?? s.updatedAt
      let item: WatchItem
      switch k {
      case .freigabe:
        let full = s.approval?.trimmingCharacters(in: .whitespacesAndNewlines)
        item = WatchItem(id: s.id, title: s.title, kind: .freigabe, text: (full?.isEmpty ?? true) ? nil : full, options: [], stamp: stamp)
      case .frage:
        // Grouped choices (several questions at once) are answered on the iPhone or by dictation, not by one tap.
        let opts = s.ask?.groups == nil ? (s.ask?.options ?? []).map { WatchItem.Option(label: $0.label, reply: $0.reply ?? $0.label) } : []
        item = WatchItem(id: s.id, title: s.title, kind: .frage, text: s.ask?.question ?? s.preview, options: opts, stamp: stamp)
      default:
        let said = s.answer?.trimmingCharacters(in: .whitespacesAndNewlines)
        item = WatchItem(id: s.id, title: s.title, kind: .wartet, text: (said?.isEmpty ?? true) ? s.preview : said, options: [], stamp: stamp)
      }
      return (item, HomeStatus.activeOf(s))
    }
    .sorted { $0.1 > $1.1 }
    .map(\.0)
  }

  /// The session as it must still be for a decision: present and in the state the watch showed.
  static func current(_ sessions: [Session], _ id: String, stamp: Double) -> Session? {
    guard let s = sessions.first(where: { $0.id == id }), (s.stateAt ?? s.updatedAt) == stamp else { return nil }
    guard case .need = HomeStatus.own(s) else { return nil }
    return s
  }
}

/// The server calls the watch's requests need (a protocol so the tests run them against a fake).
protocol WatchServer: Sendable {
  func sessions() async throws -> [Session]
  @discardableResult func post(_ path: String, _ body: [String: any Sendable]) async throws -> Data
  func lastAnswer(_ session: String) async throws -> String?
  func notice(session: String, action: String, text: String, via: String?) async throws
  /// Jeff's chat session on this phone (the same as the Jeff chat and GPT Live: UserDefaults "jeffChat").
  var chatSession: String? { get }
  func setChatSession(_ id: String)
}

struct LiveWatchServer: WatchServer {
  func sessions() async throws -> [Session] { try await API.get("/api/sessions", as: SessionList.self).sessions }
  func post(_ path: String, _ body: [String: any Sendable]) async throws -> Data { try await API.post(path, body) }
  func lastAnswer(_ session: String) async throws -> String? { try await Chat.messages(session)?.last(where: { $0.role == .jeff })?.text }
  func notice(session: String, action: String, text: String, via: String?) async throws {
    try await PushAction.perform(session: session, action: action, text: text, via: via)
  }
  var chatSession: String? { UserDefaults.standard.string(forKey: "jeffChat") }
  func setChatSession(_ id: String) { UserDefaults.standard.set(id, forKey: "jeffChat") }
}

/// Runs the watch's requests. One per id: a repeat waits for and gets the first's result; only a clear failure
/// lets the same id run again (it did not happen, so trying again is safe).
actor WatchActions {
  private let server: WatchServer
  private var runs: [String: (at: Date, task: Task<WatchReply, Never>)] = [:]
  private let now: @Sendable () -> Double
  /// The hand-over before this one (`delegate`).
  private var handing: Task<Void, Never>?

  init(server: WatchServer, now: @escaping @Sendable () -> Double = HomeStatus.now) {
    self.server = server
    self.now = now
  }

  func handle(_ r: WatchRequest) async -> WatchReply {
    switch r {
    case .snapshot: return await snapshot()
    case .callReport(let call, let report):
      do {
        try await server.post("/api/voice/watch/report", ["call": Int(call), "report": String(report.prefix(8000))])
        return .ok
      } catch { return .failed(error.localizedDescription) }
    case .decide(let id, _, _, _), .reply(let id, _, _, _), .notice(let id, _, _, _, _):
      return await once(id) { [self] in await self.write(r) }
    }
  }

  /// The session a call's questions go to, if there is one already.
  var chatSession: String? { server.chatSession }

  /// The complication's bit after the last snapshot (nil before the first).
  private(set) var lastNeed: Bool?

  private func once(_ id: String, _ run: @escaping @Sendable () async -> WatchReply) async -> WatchReply {
    let cutoff = Date().addingTimeInterval(-15 * 60)
    runs = runs.filter { $0.value.at > cutoff }
    if let r = runs[id] { return await r.task.value }
    let t = Task { await run() }
    runs[id] = (Date(), t)
    let out = await t.value
    if case .failed = out { runs[id] = nil }
    return out
  }

  private func snapshot() async -> WatchReply {
    do {
      let items = WatchRules.items(try await server.sessions(), now: now())
      lastNeed = !items.isEmpty
      return .snapshot(WatchSnapshot(items: items, at: now()))
    } catch {
      return .failed(error.localizedDescription)
    }
  }

  private func fail(_ e: Error) -> WatchReply {
    (e as? APIError)?.unclear == true ? .unclear("Unklar, ob es angekommen ist. Sieh auf dem iPhone nach.") : .failed(e.localizedDescription)
  }

  private func write(_ r: WatchRequest) async -> WatchReply {
    switch r {
    case .decide(_, let session, let stamp, let allow):
      let list: [Session]
      do { list = try await server.sessions() } catch { return .failed(error.localizedDescription) }
      guard let s = WatchRules.current(list, session, stamp: stamp), s.isApproval else { return .changed }
      // Never approve what the watch could not show in full.
      if allow && (s.approval ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return .failed("Den ganzen Text gibt es nur auf dem iPhone.") }
      guard let req = PushAction.request(session: s.id, action: allow ? PushAction.allow : PushAction.deny) else { return .failed("Unbekannte Entscheidung.") }
      do { try await server.post(req.path, req.body); return .ok } catch { return fail(error) }
    case .reply(_, let session, let stamp, let text):
      let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !t.isEmpty else { return .failed("Keine Antwort.") }
      let list: [Session]
      do { list = try await server.sessions() } catch { return .failed(error.localizedDescription) }
      guard let s = WatchRules.current(list, session, stamp: stamp), !s.isApproval else { return .changed }
      let req = Store.sendRequest(s, t, voice: false)
      do { try await server.post(req.path, req.body); return .ok } catch { return fail(error) }
    case .notice(_, let session, let action, let text, let via):
      guard PushAction.request(session: session, action: action, text: text, via: via) != nil else { return .failed("Unbekannte Aktion.") }
      do { try await server.notice(session: session, action: action, text: text, via: via); return .ok } catch { return fail(error) }
    case .snapshot, .callReport:
      return .failed("Unbekannte Anfrage.")
    }
  }

  /// A call's delegation (Shared/Watch/CallWire.swift): Alex's words go to Jeff's chat session (the same one as the
  /// Jeff chat and GPT Live on the iPhone; started if there is none) and his answer comes back for the voice to
  /// say: his last answer in full, his question, or what went wrong. Never thrown: the voice always gets words.
  /// `at`: hears the session as soon as it is known.
  func delegate(_ text: String, at: @Sendable (String) -> Void = { _ in }, poll: Duration = .milliseconds(1500), limit: Double = 110) async -> String {
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !t.isEmpty else { return "Ich habe nichts verstanden." }
    let t0 = now()
    let id: String
    // In the order he spoke (the actor itself lets a second one in while the first still waits for the server).
    let before = handing
    let (gate, open) = AsyncStream<Void>.makeStream()
    handing = Task { for await _ in gate {} }
    await before?.value
    defer { open.finish() }
    do {
      let list = try await server.sessions()
      if let cid = server.chatSession, let s = list.first(where: { $0.id == cid }), s.archived != true, s.closedAt == nil {
        // While Jeff works it reaches him in that turn (CallAdd), else as the next message.
        var took = false
        if CallAdd.fits(s) {
          let r: Result<Data, Error>
          do { r = .success(try await server.post("/api/voice/add", CallAdd.body(s, t, []))) } catch { r = .failure(error) }
          took = try CallAdd.took(r)
        }
        if !took {
          let req = Store.sendRequest(s, t, voice: true)
          try await server.post(req.path, req.body)
        }
        id = s.id
      } else {
        let data = try await server.post("/api/sessions/start", ["area": NSNull(), "title": "Gespräch mit Jeff", "titleSource": "derived", "prompt": t, "voice": true, "call": true])
        let s = try JSONDecoder().decode(Session.self, from: data)
        server.setChatSession(s.id)
        id = s.id
      }
    } catch {
      return "Das ging nicht an Jeff: \(error.localizedDescription)"
    }
    open.finish()
    at(id)
    let end = Date().addingTimeInterval(limit)
    while Date() < end {
      try? await Task.sleep(for: poll)
      if Task.isCancelled { break }
      guard let s = try? await server.sessions().first(where: { $0.id == id }) else { continue }
      switch Chat.turn(s, since: t0) {
      case .pending: continue
      case .failed(let m): return "Bei Jeff ist etwas schiefgegangen: \(m)"
      case .asks(let q): return q
      case .answered: return ((try? await server.lastAnswer(id)) ?? nil) ?? s.preview ?? "Jeff hat geantwortet."
      }
    }
    return "Jeff braucht dafür länger. Seine Antwort kommt als Mitteilung aufs iPhone."
  }
}

/// The WatchConnectivity session on the iPhone.
final class WatchBridge: NSObject, WCSessionDelegate, @unchecked Sendable {
  static let shared = WatchBridge()
  let actions = WatchActions(server: LiveWatchServer())
  private let sentKey = "watchFaceNeed"

  /// At launch (also a background launch by the watch).
  func activate() {
    guard WCSession.isSupported() else { return }
    let s = WCSession.default
    s.delegate = self
    s.activate()
  }

  /// Tells the watch whether something waits, only when that changed since the last word that went out.
  func face(need: Bool) {
    guard WCSession.isSupported() else { return }
    let s = WCSession.default
    guard s.activationState == .activated, s.isPaired, s.isWatchAppInstalled else { return }
    let d = UserDefaults.standard
    if d.object(forKey: sentKey) as? Bool == need { return }
    let info = WatchWire.face(need, at: HomeStatus.now())
    // The app context is always current for the watch app; the complication transfer wakes the watch to redraw
    // (a daily budget, hence only on change).
    try? s.updateApplicationContext(info)
    if s.isComplicationEnabled { s.transferCurrentComplicationUserInfo(info) } else { s.transferUserInfo(info) }
    d.set(need, forKey: sentKey)
    watchLog.notice("face need=\(need)")
  }

  /// From a push that woke the app: reads the sessions and updates the watch if the bit changed.
  func refreshFace() async {
    Device.ensureCookie()
    if case .snapshot(let snap) = await actions.handle(.snapshot) { face(need: !snap.items.isEmpty) }
  }

  // MARK: WCSessionDelegate

  func session(_: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
    watchLog.notice("activated \(state.rawValue) \(error?.localizedDescription ?? "", privacy: .public)")
  }
  func sessionDidBecomeInactive(_: WCSession) {}
  func sessionDidDeactivate(_ s: WCSession) { s.activate() }

  func session(_: WCSession, didReceiveMessageData data: Data, replyHandler: @escaping (Data) -> Void) {
    // A voice call's frames: the reply is only the receipt the watch's CallPipe waits for.
    if CallBatch.isCall(data) {
      replyHandler(Data())
      return CallBatch.frames(data).forEach(WatchCallRelay.shared.fromWatch)
    }
    guard let req = WatchWire.request(data) else {
      replyHandler(WatchWire.encode(.failed("Unbekannte Anfrage.")))
      return
    }
    Device.ensureCookie()
    let done = Box(replyHandler)
    Task { @MainActor in
      // Launched or woken in the background: finish the call before iOS suspends the app again.
      let bg = UIApplication.shared.beginBackgroundTask(withName: "watch")
      let r = await self.actions.handle(req)
      if case .snapshot(let snap) = r { self.face(need: !snap.items.isEmpty) }
      done.value(WatchWire.encode(r))
      UIApplication.shared.endBackgroundTask(bg)
    }
  }

  /// Without a reply handler: only a voice call's frames (WatchCallRelay), anything else is refused.
  func session(_: WCSession, didReceiveMessageData data: Data) {
    CallBatch.frames(data).forEach(WatchCallRelay.shared.fromWatch)
  }
}

/// Hands a non-Sendable closure across to the main actor (WatchConnectivity calls it once).
private final class Box<T>: @unchecked Sendable {
  let value: T
  init(_ v: T) { value = v }
}
